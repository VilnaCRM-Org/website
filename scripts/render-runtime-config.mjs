import fs from 'node:fs';
import path from 'node:path';

import {
  buildRuntimeConfigFromEnv,
  RUNTIME_ENV_VAR_NAMES,
} from '../src/config/runtime/from-env.ts';
import { RUNTIME_CONFIG_ELEMENT_ID } from '../src/config/runtime/constants.ts';
import { validateRuntimeConfig } from '../src/config/runtime/schema.ts';
import { serializeRuntimeConfig } from '../src/config/runtime/serialize.ts';

// The container-start init step for S19.1 (docs/runtime-config.md): renders the
// built static export into an emptyDir the web server serves from, rewriting the
// single inline `<script id="runtime-config">` data block in every HTML document
// with the real values read at container start — from RUNTIME_* env vars, or from
// a mounted JSON file (`--config-file`, the Kubernetes init-container contract,
// #580). The same built image therefore serves test and production alike — only
// the config the container starts with differs.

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

// Rejects a loopback `graphqlApiUrl`, `flagsUrl` or `tracePropagationTargets` entry once the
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
  if (isLoopbackUrl(config.flagsUrl)) {
    throw new Error(
      `RUNTIME_FLAGS_URL (flagsUrl="${config.flagsUrl}") resolves to a loopback host; ` +
        'RUNTIME_ENVIRONMENT=production refuses to render a loopback endpoint'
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

// The keys a runtime-config FILE may carry: the schema fields (same names the rendered
// block uses) plus `environment`, which only feeds the production-loopback guard and is
// never rendered. Anything else is a typo or a stale key, so the file fails closed.
const CONFIG_FILE_KEYS = new Set([...Object.keys(RUNTIME_ENV_VAR_NAMES), 'environment']);

const CONFIG_FILE_DEFAULTS = {
  sentryDsn: '',
  sentryTracesSampleRate: '',
  analyticsId: '',
  tracePropagationTargets: [],
  signUpEnabled: false,
  swaggerRequestsEnabled: false,
  flagsUrl: '',
};

// Reads a runtime-config JSON file (the init container's mounted ConfigMap, #580). Only
// `graphqlApiUrl` is required; the optional fields default exactly as the env path does.
// Values are NOT coerced: a wrong type is a schema error, not something to guess at.
// Returns `{ candidate, environment }`; `candidate` still goes through
// validateRuntimeConfig, so the file is held to the very same schema as env input.
export function readConfigFile(filePath) {
  let parsed;
  try {
    parsed = JSON.parse(fs.readFileSync(filePath, 'utf8'));
  } catch (error) {
    throw new Error(`Cannot read runtime config file "${filePath}": ${error.message}`);
  }
  if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Error(`Runtime config file "${filePath}" must contain a JSON object`);
  }
  const unknownKeys = Object.keys(parsed).filter(key => !CONFIG_FILE_KEYS.has(key));
  if (unknownKeys.length > 0) {
    throw new Error(
      `Runtime config file "${filePath}" has unknown key(s): ${unknownKeys.join(', ')}; ` +
        `allowed keys: ${[...CONFIG_FILE_KEYS].join(', ')}`
    );
  }
  const { environment, ...fields } = parsed;
  if (environment !== undefined && typeof environment !== 'string') {
    throw new Error(`Runtime config file "${filePath}": "environment" must be a string`);
  }
  return { candidate: { ...CONFIG_FILE_DEFAULTS, ...fields }, environment };
}

const CLI_FLAGS = new Map([
  ['--source', 'sourceDir'],
  ['--dest', 'targetDir'],
  ['--config-file', 'configFile'],
]);

// Parses `[--source <dir>] [--dest <dir>] [--config-file <path>]` (also `--flag=value`),
// keeping the legacy positional `<source> <dest>` form working. A flag beats a
// positional. Unknown flags and flags without a value throw rather than being ignored.
export function parseCliArgs(argv) {
  const options = {};
  const positionals = [];
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (!arg.startsWith('--')) {
      positionals.push(arg);
      continue;
    }
    const [flag, ...inline] = arg.split('=');
    const optionName = CLI_FLAGS.get(flag);
    if (optionName === undefined) {
      throw new Error(`Unknown option "${flag}"; expected ${[...CLI_FLAGS.keys()].join(', ')}`);
    }
    const value = inline.length > 0 ? inline.join('=') : argv[index + 1];
    if (value === undefined || value === '' || (inline.length === 0 && value.startsWith('--'))) {
      throw new Error(`Option "${flag}" requires a value`);
    }
    options[optionName] = value;
    index += inline.length > 0 ? 0 : 1;
  }
  const [sourcePositional, targetPositional, ...extra] = positionals;
  if (extra.length > 0) {
    throw new Error(`Unexpected extra argument(s): ${extra.join(' ')}`);
  }
  return {
    sourceDir: options.sourceDir ?? sourcePositional,
    targetDir: options.targetDir ?? targetPositional,
    configFile: options.configFile,
  };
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

// Staging lives INSIDE the destination: an emptyDir mountpoint cannot be renamed over,
// but entries can be renamed within it, and a same-filesystem rename is atomic per entry.
const STAGING_DIR_NAME = '.runtime-config-staging';

// Renders `sourceDir` into `targetDir` without ever modifying `sourceDir` and without a
// half-written destination: the copy is rendered completely inside a staging directory
// first, and only after every document rendered are the stale destination entries
// cleared and the staged entries renamed in. A failure while copying or rendering
// therefore leaves the destination exactly as it was.
export function renderToTarget(sourceDir, targetDir, config) {
  if (!fs.existsSync(sourceDir)) {
    reportError(`❌ Source directory not found: ${sourceDir}`);
    process.exit(1);
    throw new Error(`Source directory not found: ${sourceDir}`);
  }
  assertSafeTargetDir(sourceDir, targetDir);
  const realSource = resolveRealPath(sourceDir);
  const realTarget = resolveRealPath(targetDir);
  fs.mkdirSync(realTarget, { recursive: true });
  const stagingDir = path.join(realTarget, STAGING_DIR_NAME);
  fs.rmSync(stagingDir, { recursive: true, force: true });
  try {
    fs.cpSync(realSource, stagingDir, { recursive: true });
    const renderedCount = renderAll(stagingDir, config);
    for (const entry of fs.readdirSync(realTarget)) {
      if (entry !== STAGING_DIR_NAME) {
        fs.rmSync(path.join(realTarget, entry), { recursive: true, force: true });
      }
    }
    for (const entry of fs.readdirSync(stagingDir)) {
      fs.renameSync(path.join(stagingDir, entry), path.join(realTarget, entry));
    }
    return renderedCount;
  } finally {
    fs.rmSync(stagingDir, { recursive: true, force: true });
  }
}

function exitWith(error, translate = message => message) {
  reportError(`❌ ${translate(error.message)}`);
  process.exit(1);
  throw error;
}

// File input wins over env: when a config file is given it is the COMPLETE source of the
// runtime fields (env RUNTIME_* values are not merged in), so what is mounted is exactly
// what is rendered. `RUNTIME_ENVIRONMENT` still feeds the production-loopback guard
// unless the file sets `environment`.
function resolveConfig(configFile, env) {
  if (configFile) {
    try {
      const { candidate, environment } = readConfigFile(configFile);
      return {
        config: validateRuntimeConfig(candidate),
        guardEnv: { RUNTIME_ENVIRONMENT: environment ?? env.RUNTIME_ENVIRONMENT },
      };
    } catch (error) {
      return exitWith(error);
    }
  }
  try {
    return {
      config: validateRuntimeConfig(buildRuntimeConfigFromEnv(env)),
      guardEnv: env,
    };
  } catch (error) {
    return exitWith(error, translateSchemaKeysToEnvVars);
  }
}

export function run({
  env = process.env,
  sourceDir = env.RUNTIME_CONFIG_SOURCE_DIR ?? 'out',
  targetDir = env.RUNTIME_CONFIG_TARGET_DIR,
  configFile,
} = {}) {
  if (!targetDir) {
    reportError(
      '❌ RUNTIME_CONFIG_TARGET_DIR is required (the emptyDir mount to render into; --dest)'
    );
    process.exit(1);
    throw new Error('RUNTIME_CONFIG_TARGET_DIR is required');
  }

  try {
    assertSafeTargetDir(sourceDir, targetDir);
  } catch (error) {
    return exitWith(error);
  }

  const { config, guardEnv } = resolveConfig(configFile ?? env.RUNTIME_CONFIG_FILE, env);

  try {
    assertNoProductionLoopback(config, guardEnv);
  } catch (error) {
    return exitWith(error);
  }

  let renderedCount;
  try {
    renderedCount = renderToTarget(sourceDir, targetDir, config);
  } catch (error) {
    return exitWith(error);
  }

  report(`✅ Rendered runtime config into ${renderedCount} document(s) under ${targetDir}`);
}

export function main(argv, env = process.env) {
  let options;
  try {
    options = parseCliArgs(argv);
  } catch (error) {
    return exitWith(error);
  }
  return run({ ...options, env });
}

if (process.argv[1]?.endsWith('render-runtime-config.mjs')) {
  main(process.argv.slice(2));
}
