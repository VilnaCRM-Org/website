import fs from 'node:fs';
import path from 'node:path';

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

function splitTargets(raw) {
  return raw
    .split(',')
    .map(value => value.trim())
    .filter(value => value.length > 0);
}

function numberOrEmpty(raw) {
  if (raw === undefined || raw.trim() === '') {
    return '';
  }
  const parsed = Number(raw);
  return Number.isNaN(parsed) ? raw : parsed;
}

export function buildRuntimeConfigFromEnv(env = process.env) {
  return {
    graphqlApiUrl: env.RUNTIME_GRAPHQL_API_URL ?? '',
    sentryDsn: env.RUNTIME_SENTRY_DSN ?? '',
    sentryTracesSampleRate: numberOrEmpty(env.RUNTIME_SENTRY_TRACES_SAMPLE_RATE),
    analyticsId: env.RUNTIME_ANALYTICS_ID ?? '',
    tracePropagationTargets: splitTargets(env.RUNTIME_TRACE_PROPAGATION_TARGETS ?? ''),
  };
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

  let config;
  try {
    config = validateRuntimeConfig(buildRuntimeConfigFromEnv(env));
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
