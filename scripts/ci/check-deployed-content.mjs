#!/usr/bin/env node
// Checks that every page of a deployed site is the page of its route, in its language, and that the
// site has the settings of its environment (S19.10; docs/serving.md, "The content check").
//
// Read-only and standalone: GET requests under the name of our checks, no package of node_modules.
//
// Usage: check-deployed-content.mjs <base-url>
// Environment: ROUTES_FILE (config/routes.json), CONTENT_ATTEMPTS (3), CONTENT_DELAY in seconds (5).
import fs from 'node:fs';
import { setTimeout as sleep } from 'node:timers/promises';

import {
  expectedPages,
  markerProblems,
  MAX_BODY_BYTES,
  printable,
  readBody,
  SETTINGS_PATH,
  settingsProblems,
} from './deployed-content.mjs';

const REQUEST_TIMEOUT_MS = 20_000;
const TOO_LARGE = `the answer is larger than ${MAX_BODY_BYTES / 1_000_000} MB`;

const base = (process.argv[2] ?? '').replace(/\/$/, '');
if (process.argv.length !== 3 || !/^https?:\/\/[^/]/.test(base)) {
  console.error('::error::usage: check-deployed-content.mjs <base-url>');
  process.exit(2);
}
const attempts = Number(process.env.CONTENT_ATTEMPTS ?? 3);
const delaySeconds = Number(process.env.CONTENT_DELAY ?? 5);
if (!Number.isInteger(attempts) || attempts < 1 || !(delaySeconds >= 0)) {
  console.error('::error::CONTENT_ATTEMPTS must be at least 1 and CONTENT_DELAY at least 0');
  process.exit(2);
}

// The name of our checks has one home.
const name = /^SITE_PROBE_USER_AGENT='([^']+)'$/m.exec(
  fs.readFileSync(new URL('site-probe.sh', import.meta.url), 'utf8')
)?.[1];
if (name === undefined) {
  throw new Error('site-probe.sh does not name our checks');
}

/**
 * One GET; `body` is undefined when the answer is too large. A redirect is not followed: a page must
 * answer at its own address.
 */
async function get(path) {
  try {
    const response = await fetch(base + path, {
      headers: { 'user-agent': name },
      redirect: 'manual',
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
    const answeredBy = ['cf-mitigated', 'server', 'cf-ray']
      .map(header => `${header}: ${printable(response.headers.get(header))}`)
      .join(', ');
    return { status: response.status, body: await readBody(response.body ?? []), answeredBy };
  } catch (error) {
    return { status: 0, body: '', answeredBy: printable(error.cause?.code ?? error.name) };
  }
}

/** Asks again while the status is not one of `accepted`, so one dropped connection is no failure. */
async function getAccepted(path, accepted) {
  let answer = await get(path);
  for (let attempt = 1; attempt < attempts && !accepted.includes(answer.status); attempt += 1) {
    await sleep(delaySeconds * 1000);
    answer = await get(path);
  }
  return answer;
}

let failures = 0;
function fail(message) {
  failures += 1;
  console.log(`::error::${message}`);
}

const pages = expectedPages(
  JSON.parse(fs.readFileSync(process.env.ROUTES_FILE ?? 'config/routes.json', 'utf8'))
);
if (pages.length === 0) {
  throw new Error('the route manifest names no page');
}

// 404: nothing is mounted, and the block of the page itself must hold the settings.
const settings = await getAccepted(SETTINGS_PATH, [200, 404]);
const script = settings.status === 404 ? '' : settings.body;
const settingsKnown = [200, 404].includes(settings.status) && script !== undefined;
if (settings.status !== 200 && settings.status !== 404) {
  fail(`${SETTINGS_PATH}: expected 200 or 404, got ${settings.status} (${settings.answeredBy})`);
} else if (!settingsKnown) {
  fail(`${SETTINGS_PATH}: ${TOO_LARGE}`);
}

for (const expected of pages) {
  const { status, body, answeredBy } = await getAccepted(expected.path, [200]);
  if (status !== 200) {
    fail(`page ${expected.path}: expected 200, got ${status} (${answeredBy})`);
    continue;
  }
  if (body === undefined) {
    fail(`page ${expected.path}: ${TOO_LARGE}`);
    continue;
  }
  const problems = [
    ...markerProblems(expected, body),
    ...(settingsKnown ? settingsProblems(body, script) : []),
  ];
  problems.forEach(problem => fail(`page ${expected.path}: ${problem}`));
}

if (failures > 0) {
  console.log(`${failures} problem(s) at ${base}`);
  process.exit(1);
}
console.log(`✓ ${base}: ${pages.length} pages have their language, their route and settings`);
