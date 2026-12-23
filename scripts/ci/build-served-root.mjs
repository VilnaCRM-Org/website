#!/usr/bin/env node
/**
 * Build the served root of the static-web-server image (S19.3, T19.3.5): the allow-listed
 * subset of `out/` plus the retained hashed chunks of the previous releases, a verified
 * listing and the retention manifest written beside it.
 *
 * Usage: `node scripts/ci/build-served-root.mjs <out> <dest> --manifest <file> --release <id>
 * --release-date <iso> [--predecessor <dir> --predecessor-manifest <file>
 * --predecessor-digest <sha256> [--predecessor-aborted]] [--serving-release <commit>]
 * [--now <iso>]`.
 * Exits non-zero with `::error::` lines when the listing is wrong. The rules and the full
 * option list live in the importable `./served-root.mjs`; this file only supplies the
 * process, the clock and the repository-relative defaults.
 */
import path from 'node:path';
import process from 'node:process';

import { ServedRootCli } from './served-root.mjs';

const ROOT = path.resolve(import.meta.dirname, '../..');

const { code, lines } = ServedRootCli.run(process.argv.slice(2), {
  cwd: process.cwd(),
  now: () => new Date().toISOString(),
  defaultPolicyPath: path.join(ROOT, 'config/serving-policy.json'),
  defaultRoutesPath: path.join(ROOT, 'config/routes.json'),
});
for (const line of lines) {
  console.log(line);
}
process.exit(code);
