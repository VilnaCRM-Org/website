import { ChildProcess } from 'node:child_process';
import fs from 'node:fs';

import { test, expect, Page } from '@playwright/test';

import { userData, policyText, signUpButton } from './register-form/constants';
import { getFormFields } from './register-form/utils';
import { checkCheckbox } from './utils/checkCheckbox';
import { fillInput } from './utils/fillInput';
import {
  BUILD_OUTPUT_DIR,
  hasBuildOutput,
  RenderedSite,
  resolveSite,
  runRenderStep,
  startServer,
  stopServer,
} from './utils/rendered-site';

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
 * the image. `.github/workflows/browser-suites.yml`'s sharded `e2e` job, and its `burn-in`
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

interface EnvironmentSpec {
  name: string;
  graphqlApiUrl: string;
}

interface RenderedEnvironment extends EnvironmentSpec, RenderedSite {}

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

async function resolveEnvironment(spec: EnvironmentSpec): Promise<RenderedEnvironment> {
  const site = await resolveSite(spec.name, {
    RUNTIME_GRAPHQL_API_URL: spec.graphqlApiUrl,
    RUNTIME_SIGN_UP_ENABLED: 'true',
  });
  return { ...spec, ...site };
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
