#!/usr/bin/env node
/**
 * Generate `config/serving/static-web-server.toml`, `config/serving/404.html` and
 * `config/serving/edge-dynamic.yml`, the committed configuration of the static-web-server
 * image and of its local Traefik edge (issue #552, story S19.3).
 *
 * The rules live in the importable `./serving-config.mjs` so a spec can drive them over
 * inputs this repository does not contain; this file is the thin CLI around them.
 *
 * Usage: `node scripts/ci/generate-serving-config.mjs` (idempotent; writes the three
 * artefacts), or `--check` to verify them without touching the working tree. `--root <dir>`
 * points the run at another checkout (used by the unit spec). The generator itself is
 * dependency-free (`served-root.mjs` shares it before any install); only the `docker-compose`
 * check lazily loads js-yaml, so `--check` needs node_modules.
 */
import fs from 'node:fs';
import path from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';

import { runServingConfig } from './serving-config.mjs';

const USAGE = 'usage: generate-serving-config.mjs [--check] [--root <dir>]';

/** Parses the whole command line; an unknown flag, `--root=<dir>` included, is an error. */
function parseArguments(argv) {
  const options = { root: path.resolve(import.meta.dirname, '../..'), check: false };

  for (let index = 0; index < argv.length; index += 1) {
    const argument = argv[index];

    if (argument === '--check') {
      options.check = true;
    } else if (argument === '--root') {
      index += 1;
      if (argv[index] === undefined || argv[index].startsWith('--')) {
        throw new Error(`--root needs a directory\n${USAGE}`);
      }
      options.root = argv[index];
    } else {
      throw new Error(`unknown argument ${argument}\n${USAGE}`);
    }
  }

  return options;
}

function main(argv) {
  let options;
  try {
    options = parseArguments(argv);
  } catch (error) {
    console.error(`::error::${error.message.replaceAll('\n', '%0A')}`);
    process.exit(2);
  }
  const result = runServingConfig(options);
  result.notes.forEach(line => console.log(line));
  result.errors.forEach(line => console.error(line));
  process.exit(result.ok ? 0 : 1);
}

/** True when this file is the entry point, also when it is reached through a symlinked path. */
function isMainModule() {
  const entry = process.argv[1];
  return (
    entry !== undefined &&
    fs.realpathSync(entry) === fs.realpathSync(fileURLToPath(import.meta.url))
  );
}

if (isMainModule()) {
  main(process.argv.slice(2));
}
