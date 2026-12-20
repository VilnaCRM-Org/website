import { ChildProcess, spawn } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';

import { test, expect, Page } from '@playwright/test';

import { userData, policyText, signUpButton } from './register-form/constants';
import { getFormFields } from './register-form/utils';
import { checkCheckbox } from './utils/checkCheckbox';
import { fillInput } from './utils/fillInput';

/**
 * One build, two runtime configurations, same journey (S19.1 T19.1.7,
 * docs/runtime-config.md). Proves the acceptance criterion directly: a single static
 * export, rendered twice by the real `scripts/render-runtime-config.mjs` with two
 * different `RUNTIME_GRAPHQL_API_URL` values into two separate served directories,
 * must send the sign-up form's GraphQL request to the matching endpoint for each —
 * never to the other environment's endpoint, and never to a baked-in build-time value.
 *
 * This spec does not depend on the Mockoon-backed prod/test compose stack the rest of
 * `src/test/e2e/**` runs against: it builds its own pair of served directories from the
 * host-built `out/` export and skips (rather than failing) when that export is not
 * present, since not every invocation of `make test-e2e` produces a host-side `out/` — a
 * bare `make test-e2e` does not, because the prod container builds its own copy inside
 * the image. `.github/workflows/e2e-testing.yml`'s sharded `test` job, and its `burn-in`
 * job, both extract one with `docker cp` once the "prod" container is up, so in CI this
 * spec runs for real — including when it is itself the changed spec a burn-in run exists
 * to catch — rather than skipping (docs/runtime-config.md, "T19.1.7 — test coverage"). The
 * `burn-in` job now runs an explicit "Start the production stack" step (`make start-prod`,
 * with a retry loop) before a separate step runs `make ci-test-e2e-burnin` — deliberately
 * `ci-test-e2e-burnin` rather than `test-e2e-burnin`, because the latter carries `start-prod`
 * as a Makefile prerequisite and that target is phony, so Make would re-run it and race the
 * container the explicit step already brought up.
 *
 * `playwright.config.ts` runs three browser projects (chromium, firefox, webkit), each a
 * separate worker that imports and runs this file independently; a fixed port or a fixed,
 * repo-relative target directory would race across those workers (EADDRINUSE, or one
 * worker's `afterAll` deleting a directory a sibling worker is still serving from). Every
 * environment therefore gets its own `os.tmpdir()`-rooted directory via `fs.mkdtempSync`
 * and an OS-assigned free port, resolved once in `beforeAll` and torn down in `afterAll`.
 * `test.describe.configure({ mode: 'serial' })` keeps this file's own two tests, which
 * share that `beforeAll` state, from being reordered or parallelized within one worker.
 */

const REPO_ROOT = path.resolve(__dirname, '..', '..', '..');
const BUILD_OUTPUT_DIR = path.join(REPO_ROOT, 'out');
const RENDER_SCRIPT = path.join(REPO_ROOT, 'scripts', 'render-runtime-config.mjs');
const SERVE_BIN = path.join(REPO_ROOT, 'node_modules', '.bin', 'serve');

interface EnvironmentSpec {
  name: string;
  graphqlApiUrl: string;
}

interface RenderedEnvironment extends EnvironmentSpec {
  targetDir: string;
  port: number;
}

const ENVIRONMENT_SPECS: EnvironmentSpec[] = [
  {
    name: 'test',
    graphqlApiUrl: 'https://graphql.test.runtime-config-e2e.invalid/graphql',
  },
  {
    name: 'production',
    graphqlApiUrl: 'https://graphql.production.runtime-config-e2e.invalid/graphql',
  },
];

function getFreePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.on('error', reject);
    server.listen(0, () => {
      const address = server.address();
      if (address === null || typeof address === 'string') {
        server.close(() => reject(new Error('could not determine a free port')));
        return;
      }
      const { port } = address;
      server.close(() => resolve(port));
    });
  });
}

async function resolveEnvironment(spec: EnvironmentSpec): Promise<RenderedEnvironment> {
  return {
    ...spec,
    targetDir: fs.mkdtempSync(path.join(os.tmpdir(), `runtime-config-e2e-${spec.name}-`)),
    port: await getFreePort(),
  };
}

function runRenderStep(environment: RenderedEnvironment): Promise<void> {
  return new Promise((resolve, reject) => {
    const child = spawn('node', [RENDER_SCRIPT, BUILD_OUTPUT_DIR, environment.targetDir], {
      env: { ...process.env, RUNTIME_GRAPHQL_API_URL: environment.graphqlApiUrl },
      stdio: 'inherit',
    });
    child.on('error', reject);
    child.on('exit', code => {
      if (code === 0) resolve();
      else reject(new Error(`render-runtime-config.mjs exited with code ${String(code)}`));
    });
  });
}

function pollUntilAnswering(port: number, deadline: number): Promise<void> {
  return fetch(`http://localhost:${port}/`)
    .then(() => undefined)
    .catch(error => {
      if (Date.now() > deadline) throw error;
      return new Promise<void>(resolve => {
        setTimeout(() => resolve(pollUntilAnswering(port, deadline)), 250);
      });
    });
}

// A successful fetch against `port` only proves SOMETHING answers there — not that it is
// the `serve` process this test just spawned on the port `getFreePort` confirmed free a
// moment earlier. Racing the poll against the child's own `exit` event means a `serve`
// that dies immediately (its port stolen in that window, the binary missing, ...) fails
// fast with a clear cause instead of silently polling for the full timeout and throwing a
// generic "could not connect" once it expires.
//
// A missing or non-executable `serve` binary never reaches `exit` at all: Node reports
// that as an `error` event on the child instead (ENOENT/EACCES), so without a listener
// here the process would hang until the 15s poll timeout and fail with an unrelated
// "could not connect" message rather than naming the real cause (#550 pass 7 item 4).
function waitForExit(child: ChildProcess): Promise<never> {
  return new Promise((_resolve, reject) => {
    child.once('error', error => {
      reject(new Error(`serve failed to start: ${error.message}`));
    });
    child.once('exit', (code, signal) => {
      reject(
        new Error(
          `serve exited before it started answering requests (code=${String(code)}, signal=${String(signal)})`
        )
      );
    });
  });
}

async function startServer(environment: RenderedEnvironment): Promise<ChildProcess> {
  const server = spawn(SERVE_BIN, ['-l', String(environment.port), environment.targetDir], {
    stdio: 'inherit',
  });
  const exited = waitForExit(server);
  // Marks the rejection handled unconditionally: when the poll wins the race below (the
  // common case), `exited` stays pending until `stopServer` kills the process in
  // `afterAll`, long after nothing is still awaiting this specific promise — without this,
  // that later, expected exit would surface as an unhandled rejection.
  exited.catch(() => undefined);
  try {
    await Promise.race([pollUntilAnswering(environment.port, Date.now() + 15000), exited]);
  } catch (error) {
    // `exited` winning the race already means there is nothing left to kill; a `serve`
    // that is merely slow to answer is still running, though, and without this the
    // caller never receives the handle it would need to stop it (#571 pass 19 item 5).
    server.kill();
    throw error;
  }
  return server;
}

function stopServer(server: ChildProcess | undefined): void {
  server?.kill();
}

async function runSignUpJourney(page: Page, baseUrl: string): Promise<string> {
  const { initialsInput, emailInput, passwordInput, confirmPasswordInput, policyTextCheckbox } =
    getFormFields(page);

  await page.goto(baseUrl);

  await fillInput(initialsInput, userData.fullName);
  await fillInput(emailInput, userData.email);
  await fillInput(passwordInput, userData.password);
  await fillInput(confirmPasswordInput, userData.password);
  await checkCheckbox(policyTextCheckbox);

  const graphqlRequest = page.waitForRequest(request => request.url().includes('/graphql'));
  await page.getByRole('button', { name: signUpButton }).click();

  const request = await graphqlRequest;
  return request.url();
}

const hasBuildOutput: boolean = fs.existsSync(BUILD_OUTPUT_DIR);

const servers = new Map<string, ChildProcess>();
let environments: RenderedEnvironment[] = [];

test.describe('runtime config: one build, two environments', () => {
  test.describe.configure({ mode: 'serial' });

  test.skip(!hasBuildOutput, `No build output at ${BUILD_OUTPUT_DIR}; run make build-out first`);

  test.beforeAll(async () => {
    environments = await Promise.all(ENVIRONMENT_SPECS.map(resolveEnvironment));

    for (const environment of environments) {
      await runRenderStep(environment);
      servers.set(environment.name, await startServer(environment));
    }
  });

  test.afterAll(() => {
    for (const environment of environments) {
      stopServer(servers.get(environment.name));
      fs.rmSync(environment.targetDir, { recursive: true, force: true });
    }
  });

  test('the sign-up form posts to the GraphQL endpoint rendered into its own environment', async ({
    page,
  }) => {
    const requestUrls: Record<string, string> = {};

    for (const environment of environments) {
      requestUrls[environment.name] = await runSignUpJourney(
        page,
        `http://localhost:${environment.port}/`
      );
    }

    expect(requestUrls.test).toBe(environments[0]!.graphqlApiUrl);
    expect(requestUrls.production).toBe(environments[1]!.graphqlApiUrl);
    expect(requestUrls.test).not.toBe(requestUrls.production);
  });

  test('policy link copy renders correctly in both rendered environments', async ({ page }) => {
    for (const environment of environments) {
      await page.goto(`http://localhost:${environment.port}/`);
      await expect(page.getByLabel(policyText)).toBeVisible();
    }
  });
});
