import fs from 'node:fs';
import path from 'node:path';

import { buildRuntimeConfigFromEnv } from '../src/config/runtime/from-env.ts';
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

const LOOPBACK_URL_PATTERN = /^[a-z][a-z0-9+.-]*:\/\/(localhost|127\.0\.0\.1|\[::1\])(:\d+)?([/?#]|$)/i;

function isLoopbackUrl(value) {
  return LOOPBACK_URL_PATTERN.test(value);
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

function isSameOrAncestor(ancestorDir, descendantDir) {
  const relative = path.relative(ancestorDir, descendantDir);
  return relative === '' || (!relative.startsWith('..') && !path.isAbsolute(relative));
}

// Refuses an unsafe `targetDir` before anything is emptied: emptying a directory that
// equals, contains, or sits inside `sourceDir` would destroy the source tree the render
// step is about to copy from (or copy a tree into itself). `'.'` and the empty string are
// refused outright, since "the current directory" is never the intended emptyDir mount.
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
  const resolvedSource = resolveAbs(sourceDir);
  if (resolvedSource === resolvedTarget) {
    throw new Error(
      `RUNTIME_CONFIG_TARGET_DIR must not equal the source directory (both resolve to "${resolvedTarget}")`
    );
  }
  if (isSameOrAncestor(resolvedTarget, resolvedSource)) {
    throw new Error(
      `RUNTIME_CONFIG_TARGET_DIR ("${resolvedTarget}") must not contain the source directory ("${resolvedSource}")`
    );
  }
  if (isSameOrAncestor(resolvedSource, resolvedTarget)) {
    throw new Error(
      `RUNTIME_CONFIG_TARGET_DIR ("${resolvedTarget}") must not be inside the source directory ("${resolvedSource}")`
    );
  }
}

function emptyDirSync(dir) {
  fs.rmSync(dir, { recursive: true, force: true });
  fs.mkdirSync(dir, { recursive: true });
}

export function copyBuildOutput(sourceDir, targetDir) {
  if (!fs.existsSync(sourceDir)) {
    reportError(`❌ Source directory not found: ${sourceDir}`);
    process.exit(1);
    throw new Error(`Source directory not found: ${sourceDir}`);
  }
  emptyDirSync(targetDir);
  fs.cpSync(sourceDir, targetDir, { recursive: true });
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
    throw new Error(
      `${filePath}: expected exactly one runtime-config data block, found ${before}`
    );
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
