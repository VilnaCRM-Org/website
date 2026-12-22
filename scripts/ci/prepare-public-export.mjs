#!/usr/bin/env node
// Usage: node scripts/ci/prepare-public-export.mjs <export directory> <OpenAPI contract>
// Runs in the `served-root` stage of the Dockerfile and fails the image build on an internal
// host. The rules live in ./public-export.mjs.
import process from 'node:process';

import { PublicExport } from './public-export.mjs';

try {
  const [directory, contract] = process.argv.slice(2);
  console.log(`public export: /swagger names ${PublicExport.prepare(directory, contract)}`);
} catch (error) {
  console.error(`::error::public export: ${error.message}`);
  process.exit(1);
}
