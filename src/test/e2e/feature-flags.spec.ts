import { ChildProcess } from 'node:child_process';
import fs from 'node:fs';

import { expect, Page, Route, test } from '@playwright/test';
import { t } from 'i18next';

import { INTERACTION_STATES } from '../a11y/interaction-states';
import { scanInteractionState } from '../a11y/scan-interaction-state';

import { signUpButton, userData } from './register-form/constants';
import { getFormFields, successResponse } from './register-form/utils';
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
 * Feature flags (docs/feature-flags.md): one build, rendered three times like
 * `runtime-config.spec.ts`: with two flag services and with none. Playwright routes stand for the
 * flag service and for the API, so nothing leaves the browser. Skipped without a host-built `out/`.
 */
const FLAG = 'user-service.k8s-exposure';
const API_URL = 'https://graphql.flags-e2e.invalid/graphql';
const FLAGS_PATH = '/ofrep/v1/evaluate/flags';
const FLAG_SERVICES = {
  test: 'https://flags.test.flags-e2e.invalid',
  production: 'https://flags.production.flags-e2e.invalid',
  none: '',
} as const;

type SiteName = keyof typeof FLAG_SERVICES;
type FlagService = (route: Route) => Promise<void>;

interface Traffic {
  readonly flags: string[];
  readonly api: string[];
}

const errorTitle: string = t('notifications.error.title');
const successTitle: string = t('notifications.success.title');
const retryButton: string = t('notifications.error.retry_button');

const CORS = {
  'access-control-allow-origin': '*',
  'access-control-allow-headers': '*',
  'access-control-allow-methods': 'POST, OPTIONS',
};

const answerWith =
  (value: boolean): FlagService =>
  route =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      headers: CORS,
      body: JSON.stringify({
        flags: [{ key: FLAG, value, reason: 'STATIC', variant: value ? 'on' : 'off' }],
      }),
    });

const isDown: FlagService = route => route.abort('connectionrefused');

const sites = new Map<SiteName, RenderedSite>();
const servers: ChildProcess[] = [];

/** Opens the landing page and records every request to a flag service and to the API. */
async function openLanding(page: Page, name: SiteName, service: FlagService): Promise<Traffic> {
  const traffic: Traffic = { flags: [], api: [] };
  await page.route(
    url => url.pathname.includes('/ofrep/'),
    async route => {
      if (route.request().method() === 'OPTIONS') {
        await route.fulfill({ status: 204, headers: CORS });
        return;
      }
      traffic.flags.push(route.request().url());
      await service(route);
    }
  );
  await page.route(API_URL, async route => {
    traffic.api.push(route.request().url());
    await successResponse(route);
  });
  await page.goto(`http://localhost:${sites.get(name)?.port}/`);
  return traffic;
}

async function submitForm(page: Page): Promise<void> {
  const fields = getFormFields(page);
  await fillInput(fields.initialsInput, userData.fullName);
  await fillInput(fields.emailInput, userData.email);
  await fillInput(fields.passwordInput, userData.password);
  await fillInput(fields.confirmPasswordInput, userData.password);
  await checkCheckbox(fields.policyTextCheckbox);
  await page.getByRole('button', { name: signUpButton }).click();
}

test.describe('feature flags', () => {
  test.describe.configure({ mode: 'serial' });

  // In WebKit the requests of a page with a service worker go past the routes of Playwright.
  test.use({ serviceWorkers: 'block' });

  test.skip(!hasBuildOutput, `No build output at ${BUILD_OUTPUT_DIR}; run make build-out first`);

  test.beforeAll(async () => {
    for (const name of Object.keys(FLAG_SERVICES) as SiteName[]) {
      const site = await resolveSite(`flags-${name}`, {
        RUNTIME_GRAPHQL_API_URL: API_URL,
        RUNTIME_SIGN_UP_ENABLED: 'true',
        RUNTIME_FLAGS_URL: FLAG_SERVICES[name],
      });
      sites.set(name, site);
      await runRenderStep(site);
      servers.push(await startServer(site));
    }
  });

  test.afterAll(() => {
    servers.forEach(stopServer);
    sites.forEach(({ targetDir }) => fs.rmSync(targetDir, { recursive: true, force: true }));
  });

  for (const name of ['test', 'production'] as const) {
    test(`asks the flag service of ${name} and signs up when the flag is on`, async ({ page }) => {
      const traffic = await openLanding(page, name, answerWith(true));

      await submitForm(page);

      await expect(page.getByText(successTitle)).toBeVisible();
      expect(new Set(traffic.flags)).toEqual(new Set([`${FLAG_SERVICES[name]}${FLAGS_PATH}`]));
      expect(traffic.api).toEqual([API_URL]);
    });
  }

  test('sends no sign-up and shows the error notice when the flag is off', async ({ page }) => {
    const traffic = await openLanding(page, 'test', answerWith(false));

    await submitForm(page);

    await expect(page.getByText(errorTitle)).toBeVisible();
    await scanInteractionState(page, INTERACTION_STATES.registrationSubmitError);
    expect(traffic.api).toEqual([]);
  });

  test('signs up on a retry after the flag was switched on', async ({ page }) => {
    let isOn = false;
    const traffic = await openLanding(page, 'test', route => answerWith(isOn)(route));
    await submitForm(page);
    await expect(page.getByText(errorTitle)).toBeVisible();

    isOn = true;
    await page.getByRole('button', { name: retryButton }).click();

    await expect(page.getByText(successTitle)).toBeVisible();
    expect(traffic.api).toEqual([API_URL]);
  });

  test('loads the page and keeps sign-up off when the flag service is down', async ({ page }) => {
    const pageErrors: Error[] = [];
    page.on('pageerror', error => pageErrors.push(error));
    const traffic = await openLanding(page, 'test', isDown);
    await expect(page.getByRole('button', { name: signUpButton })).toBeVisible();

    await submitForm(page);

    await expect(page.getByText(errorTitle)).toBeVisible();
    expect(traffic.flags.length).toBeGreaterThan(0);
    expect(traffic.api).toEqual([]);
    expect(pageErrors).toEqual([]);
  });

  test('asks no flag service, stores no key and signs up without an address', async ({ page }) => {
    const traffic = await openLanding(page, 'none', isDown);

    await submitForm(page);

    await expect(page.getByText(successTitle)).toBeVisible();
    expect(traffic.flags).toEqual([]);
    expect(traffic.api).toEqual([API_URL]);
    expect(
      await page.evaluate(() =>
        [...Object.keys(sessionStorage), ...Object.keys(localStorage)].filter(key =>
          /flag|openfeature|ofrep/i.test(key)
        )
      )
    ).toEqual([]);
  });
});
