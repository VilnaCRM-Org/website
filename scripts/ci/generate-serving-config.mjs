#!/usr/bin/env node
/**
 * Generate `config/serving/static-web-server.toml` and `config/serving/404.html`, the
 * committed server configuration of the static-web-server image (issue #552, story S19.3).
 *
 * The rules live in the importable `./serving-config.mjs` so a spec can drive them over
 * inputs this repository does not contain; this file is the thin CLI around them.
 *
 * Usage: `node scripts/ci/generate-serving-config.mjs` (idempotent; writes the two
 * artefacts), or `--check` to verify them without touching the working tree. `--root <dir>`
 * points the run at another checkout (used by the unit spec). Dependency-free on purpose,
 * like the other generators in this folder.
 */
import path from 'node:path';
import process from 'node:process';

import { runServingConfig } from './serving-config.mjs';

function main(argv) {
  const rootFlag = argv.indexOf('--root');
  const root = rootFlag === -1 ? path.resolve(import.meta.dirname, '../..') : argv[rootFlag + 1];
  const result = runServingConfig({ root, check: argv.includes('--check') });
  result.notes.forEach(line => console.log(line));
  result.errors.forEach(line => console.error(line));
  process.exit(result.ok ? 0 : 1);
}

if (process.argv[1] === import.meta.filename) {
  main(process.argv.slice(2));
}
