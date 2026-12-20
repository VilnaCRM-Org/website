import fs from 'node:fs';
import path from 'node:path';

import {
  buildRuntimeConfigFromEnv,
  RUNTIME_ENV_VAR_NAMES,
} from '../src/config/runtime/from-env.ts';
import { RUNTIME_CONFIG_ELEMENT_ID } from '../src/config/runtime/constants.ts';
import { validateRuntimeConfig } from '../src/config/runtime/schema.ts';
import { serializeRuntimeConfig } from '../src/config/runtime/serialize.ts';

// The container-start init step for S19.1 (docs/runtime-config.md): copies the
// built static export into an emptyDir the web server serves from, then
// rewrites the single inline `<script id="runtime-config">` data block in
// every HTML document with the real values read from RUNTIME_* at container
// start. The same built image therefore serves test and production alike —
// only the environment the container starts with differs.

export function report(message) {
  process.stdout.write(`${message}\n`);
}

export function reportError(message) {
  process.stderr.write(`${message}\n`);
}

export { buildRuntimeConfigFromEnv };

// validateRuntimeConfig's thrown message names each failing field by its SCHEMA key
// (e.g. "graphqlApiUrl"), which is meaningless to the operator who set a RUNTIME_* env
// var and never sees the schema. Rewrite every schema key the message names back to the
// env var that feeds it, from the single mapping in from-env.ts (#571 item 3).
function translateSchemaKeysToEnvVars(message) {
  return Object.entries(RUNTIME_ENV_VAR_NAMES).reduce(
    (translated, [schemaKey, envVarName]) => translated.replaceAll(schemaKey, envVarName),
    message
  );
}

// WHATWG URL canonicalises every loopback spelling (`127.1`, `2130706433`, `0x7f.1`,
// `[::1]`, `LOCALHOST`) to the same `hostname`, so parsing it is what catches every
// encoding a regex would have to enumerate by hand. `*.localhost` is a loopback
// convention browsers honour (RFC 6761), not a single literal, hence the suffix check.
// Covers, beyond the literal `127.0.0.1`/`[::1]`/`localhost`: a trailing-dot FQDN
// (`localhost.`, DNS-equivalent to `localhost`), every IPv4 address in 127.0.0.0/8 (the
// whole loopback block, not only `.1`), the unspecified address `0.0.0.0`, its IPv6
// equivalent `[::]` (WHATWG canonicalises every all-zeros spelling, including
// `[0:0:0:0:0:0:0:0]` and `[0::0]`, to this one form), and an IPv4-mapped IPv6 literal
// embedding any of those IPv4 addresses (WHATWG always canonicalises e.g.
// `[::ffff:127.0.0.1]` to the hex-group form `[::ffff:7f00:1]`).
const LOOPBACK_HOSTNAMES = new Set(['localhost', '127.0.0.1', '[::1]', '0.0.0.0', '[::]']);

const IPV4_PATTERN = /^(\d{1,3})\.\d{1,3}\.\d{1,3}\.\d{1,3}$/;
const IPV4_MAPPED_IPV6_PATTERN = /^\[::ffff:([0-9a-f]{1,4}):([0-9a-f]{1,4})\]$/i;

function isLoopbackIPv4(hostname) {
  const match = IPV4_PATTERN.exec(hostname);
  return match !== null && Number(match[1]) === 127;
}

// Extracts the embedded IPv4 address (dotted-decimal) from an IPv4-mapped IPv6
// literal's canonical two-hex-group form, or null when `hostname` is not one.
function ipv4MappedAddress(hostname) {
  const match = IPV4_MAPPED_IPV6_PATTERN.exec(hostname);
  if (!match) {
    return null;
  }
  const value = (parseInt(match[1], 16) << 16) | parseInt(match[2], 16);
  return [(value >>> 24) & 0xff, (value >>> 16) & 0xff, (value >>> 8) & 0xff, value & 0xff].join(
    '.'
  );
}

function isLoopbackHostname(hostname) {
  const normalized = hostname.endsWith('.') ? hostname.slice(0, -1) : hostname;
  if (LOOPBACK_HOSTNAMES.has(normalized) || normalized.endsWith('.localhost')) {
    return true;
  }
  if (isLoopbackIPv4(normalized)) {
    return true;
  }
  const mapped = ipv4MappedAddress(normalized);
  return mapped !== null && (isLoopbackIPv4(mapped) || mapped === '0.0.0.0');
}

function isLoopbackUrl(value) {
  let hostname;
  try {
    ({ hostname } = new URL(value));
  } catch {
    return false;
  }
  return isLoopbackHostname(hostname);
}

// Rejects a loopback `graphqlApiUrl` or `tracePropagationTargets` entry once the
// container reports it is actually running in production: a loopback endpoint is only
// ever reachable from inside that single container, so sending browsers there in
// production silently breaks sign-up (and trace propagation) instead of failing loudly.
// Dev, the e2e harness and the test environment never set `RUNTIME_ENVIRONMENT=production`,
// so a loopback `RUNTIME_GRAPHQL_API_URL` against the Apollo mock keeps working for them.
export function assertNoProductionLoopback(config, env) {
  if (env.RUNTIME_ENVIRONMENT !== 'production') {
    return;
  }
  if (isLoopbackUrl(config.graphqlApiUrl)) {
    throw new Error(
      `RUNTIME_GRAPHQL_API_URL (graphqlApiUrl="${config.graphqlApiUrl}") resolves to a loopback ` +
        'host; RUNTIME_ENVIRONMENT=production refuses to render a loopback endpoint'
    );
  }
  config.tracePropagationTargets.forEach((target, index) => {
    if (isLoopbackUrl(target)) {
      throw new Error(
        `RUNTIME_TRACE_PROPAGATION_TARGETS (tracePropagationTargets[${index}]="${target}") ` +
          'resolves to a loopback host; RUNTIME_ENVIRONMENT=production refuses to render a ' +
          'loopback endpoint'
      );
    }
  });
}

function resolveAbs(dir) {
  return path.resolve(dir);
}

// A literal child named "..rendered" relative-paths to "..rendered", which starts with
// ".." as a STRING without being a parent-traversal segment — only an exact ".." or a
// ".." followed by the path separator is really "go up a directory". Treating the former
// as traversal would let a same-named child of `sourceDir` pass as a safe sibling.
function isParentTraversal(relative) {
  return relative === '..' || relative.startsWith(`..${path.sep}`);
}

// Callers only ever compare two already-confirmed-distinct real paths (the equality
// case is checked separately), so `path.relative` here never actually returns ''.
function isSameOrAncestor(ancestorDir, descendantDir) {
  const relative = path.relative(ancestorDir, descendantDir);
  return !path.isAbsolute(relative) && !isParentTraversal(relative);
}

// Resolves symlinks with fs.realpathSync, like the real path safety checks below need,
// even when `dir` itself (or a trailing segment of it) does not exist yet — the emptyDir
// mount this renders into may not have been created on the very first container start.
// Only the nearest EXISTING ancestor can be realpath'd; any segments below it cannot
// have been symlinked into anything yet, so they are appended back literally.
function resolveRealPath(dir) {
  const resolved = resolveAbs(dir);
  const pendingSegments = [];
  let existingAncestor = resolved;
  while (!fs.existsSync(existingAncestor)) {
    const parent = path.dirname(existingAncestor);
    if (parent === existingAncestor) {
      break;
    }
    pendingSegments.unshift(path.basename(existingAncestor));
    existingAncestor = parent;
  }
  const realAncestor = fs.realpathSync(existingAncestor);
  return pendingSegments.length > 0 ? path.join(realAncestor, ...pendingSegments) : realAncestor;
}

// Refuses an unsafe `targetDir` before anything is emptied: emptying a directory that
// equals, contains, or sits inside `sourceDir` would destroy the source tree the render
// step is about to copy from (or copy a tree into itself). `'.'` and the empty string are
// refused outright, since "the current directory" is never the intended emptyDir mount.
// The containment checks run against `fs.realpathSync`-resolved paths so a symlink
// aliasing `targetDir` to (or into) `sourceDir` is caught here, before any deletion.
//
// The literal `'.'` check above only catches a `targetDir` that is LEXICALLY the current
// directory; it says nothing about a symlink that merely RESOLVES to it (e.g. a `targetDir`
// pointing at a relative/differently-spelled path whose realpath happens to be the
// process's cwd). Emptying the cwd is catastrophic on its own — it can delete the
// entire checkout/container filesystem the script itself is running from — regardless of
// whether `sourceDir` happens to sit inside, outside, or unrelated to it, so this is
// checked independently of (and before) the source/target containment checks below.
export function assertSafeTargetDir(sourceDir, targetDir) {
  if (!targetDir || targetDir.trim() === '') {
    throw new Error('RUNTIME_CONFIG_TARGET_DIR must not be empty');
  }
  const resolvedTarget = resolveAbs(targetDir);
  if (resolvedTarget === resolveAbs('.')) {
    throw new Error(
      `RUNTIME_CONFIG_TARGET_DIR must not be the current directory (got "${targetDir}")`
    );
  }
  const realTarget = resolveRealPath(targetDir);
  const realCwd = resolveRealPath('.');
  if (realTarget === realCwd) {
    throw new Error(
      `RUNTIME_CONFIG_TARGET_DIR ("${targetDir}") resolves to the current directory ` +
        `("${realCwd}"); refusing to empty it`
    );
  }
  if (isSameOrAncestor(realTarget, realCwd)) {
    throw new Error(
      `RUNTIME_CONFIG_TARGET_DIR ("${realTarget}") is an ancestor of the current directory ` +
        `("${realCwd}"); emptying it would delete the current directory itself`
    );
  }
  const realSource = resolveRealPath(sourceDir);
  if (realSource === realTarget) {
    throw new Error(
      `RUNTIME_CONFIG_TARGET_DIR must not equal the source directory (both resolve to "${realTarget}")`
    );
  }
  if (isSameOrAncestor(realTarget, realSource)) {
    throw new Error(
      `RUNTIME_CONFIG_TARGET_DIR ("${realTarget}") must not contain the source directory ("${realSource}")`
    );
  }
  if (isSameOrAncestor(realSource, realTarget)) {
    throw new Error(
      `RUNTIME_CONFIG_TARGET_DIR ("${realTarget}") must not be inside the source directory ("${realSource}")`
    );
  }
}

// Empties `dir` WITHOUT removing the directory entry itself: `dir` may be a volume's
// emptyDir mountpoint, and `rmSync` + `mkdirSync` would delete and recreate that
// mountpoint rather than clearing its contents, which orphans the mount.
function emptyDirSync(dir) {
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true });
    return;
  }
  for (const entry of fs.readdirSync(dir)) {
    fs.rmSync(path.join(dir, entry), { recursive: true, force: true });
  }
}

export function copyBuildOutput(sourceDir, targetDir) {
  if (!fs.existsSync(sourceDir)) {
    reportError(`❌ Source directory not found: ${sourceDir}`);
    process.exit(1);
    throw new Error(`Source directory not found: ${sourceDir}`);
  }
  // Resolved the same way assertSafeTargetDir validated them, so a symlink segment
  // cannot point cleanup/copy anywhere the safety check did not actually examine.
  const realSource = resolveRealPath(sourceDir);
  const realTarget = resolveRealPath(targetDir);
  emptyDirSync(realTarget);
  fs.cpSync(realSource, realTarget, { recursive: true });
}

export function listHtmlFiles(dir) {
  const entries = fs.readdirSync(dir, { withFileTypes: true });
  return entries.flatMap(entry => {
    const fullPath = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      return listHtmlFiles(fullPath);
    }
    return entry.isFile() && entry.name.endsWith('.html') ? [fullPath] : [];
  });
}

function blockPattern() {
  return new RegExp(
    `(<script[^>]*\\bid=["']${RUNTIME_CONFIG_ELEMENT_ID}["'][^>]*>)([\\s\\S]*?)(</script>)`,
    'g'
  );
}

export function countRuntimeConfigBlocks(html) {
  const matches = html.match(blockPattern());
  return matches ? matches.length : 0;
}

export function renderDocument(html, config, filePath) {
  const before = countRuntimeConfigBlocks(html);
  if (before !== 1) {
    throw new Error(`${filePath}: expected exactly one runtime-config data block, found ${before}`);
  }
  const serialized = serializeRuntimeConfig(config);
  const rendered = html.replace(
    blockPattern(),
    (_match, open, _content, close) => `${open}${serialized}${close}`
  );
  const after = countRuntimeConfigBlocks(rendered);
  if (after !== 1) {
    throw new Error(
      `${filePath}: expected exactly one runtime-config data block after render, found ${after}`
    );
  }
  return rendered;
}

export function renderAll(targetDir, config) {
  const htmlFiles = listHtmlFiles(targetDir);
  if (htmlFiles.length === 0) {
    throw new Error(`No HTML documents found under ${targetDir}`);
  }
  for (const filePath of htmlFiles) {
    const html = fs.readFileSync(filePath, 'utf8');
    const rendered = renderDocument(html, config, filePath);
    fs.writeFileSync(filePath, rendered);
  }
  return htmlFiles.length;
}

export function run({
  sourceDir = process.env.RUNTIME_CONFIG_SOURCE_DIR ?? 'out',
  targetDir = process.env.RUNTIME_CONFIG_TARGET_DIR,
  env = process.env,
} = {}) {
  if (!targetDir) {
    reportError('❌ RUNTIME_CONFIG_TARGET_DIR is required (the emptyDir mount to render into)');
    process.exit(1);
    throw new Error('RUNTIME_CONFIG_TARGET_DIR is required');
  }

  try {
    assertSafeTargetDir(sourceDir, targetDir);
  } catch (error) {
    reportError(`❌ ${error.message}`);
    process.exit(1);
    throw error;
  }

  let config;
  try {
    config = validateRuntimeConfig(buildRuntimeConfigFromEnv(env));
  } catch (error) {
    reportError(`❌ ${translateSchemaKeysToEnvVars(error.message)}`);
    process.exit(1);
    throw error;
  }

  try {
    assertNoProductionLoopback(config, env);
  } catch (error) {
    reportError(`❌ ${error.message}`);
    process.exit(1);
    throw error;
  }

  copyBuildOutput(sourceDir, targetDir);

  let renderedCount;
  try {
    renderedCount = renderAll(targetDir, config);
  } catch (error) {
    reportError(`❌ ${error.message}`);
    process.exit(1);
    throw error;
  }

  report(`✅ Rendered runtime config into ${renderedCount} document(s) under ${targetDir}`);
}

if (process.argv[1]?.endsWith('render-runtime-config.mjs')) {
  run({ sourceDir: process.argv[2], targetDir: process.argv[3] });
}
