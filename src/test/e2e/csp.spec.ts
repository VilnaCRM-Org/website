import { ChildProcess } from 'node:child_process';
import fs from 'node:fs';

import { expect, Page, test } from '@playwright/test';
import { t } from 'i18next';

import { signUpButton, userData } from './register-form/constants';
import { getFormFields, successResponse } from './register-form/utils';
import { checkCheckbox } from './utils/checkCheckbox';
import { ANALYTICS, apiSource, cspCandidate, inlineScriptSource } from './utils/csp';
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
 * The stricter Content-Security-Policy (S19.12, docs/security-headers.md). Test sends it as report
 * only. Here the browser ENFORCES it, on a rendered copy of the host-built `out/` (like
 * `runtime-config.spec.ts`, skipped without one). The counter-examples prove that a policy that
 * would break the sign-up or the analytics script turns this suite red.
 */
const API_URL = 'https://graphql.csp-e2e.invalid/graphql';
const ANALYTICS_ID = 'G-CSPE2E0000';
const ANALYTICS_SCRIPT = 'https://www.googletagmanager.com/gtag/js';
const PAGES = ['/', '/en', '/swagger', '/a-page-that-does-not-exist'];

const successTitle: string = t('notifications.success.title');

type SiteName = 'plain' | 'analytics';

const sites = new Map<SiteName, RenderedSite>();
const servers: ChildProcess[] = [];

/** Opens a page of a site with `policy` enforced, and collects what the browser blocks. */
async function openWith(
  page: Page,
  { site, path = '/', policy }: { site: SiteName; path?: string; policy: string }
): Promise<string[]> {
  const blocked: string[] = [];
  const origin = `http://localhost:${sites.get(site)?.port}`;
  await page.exposeFunction('recordViolation', (violation: string) => blocked.push(violation));
  await page.addInitScript(() => {
    document.addEventListener('securitypolicyviolation', event => {
      const { recordViolation } = window as unknown as {
        recordViolation: (violation: string) => void;
      };
      recordViolation(`${event.effectiveDirective} ${event.blockedURI}`);
    });
  });
  await page.route(
    url => url.origin === origin,
    async route => {
      if (route.request().resourceType() !== 'document') {
        await route.fallback();
        return;
      }
      const response = await route.fetch();
      const headers = { ...response.headers(), 'content-security-policy': policy };
      await route.fulfill({ response, headers });
    }
  );
  await page.goto(`${origin}${path}`);
  return blocked;
}

async function signUp(page: Page): Promise<void> {
  const fields = getFormFields(page);
  await fillInput(fields.initialsInput, userData.fullName);
  await fillInput(fields.emailInput, userData.email);
  await fillInput(fields.passwordInput, userData.password);
  await fillInput(fields.confirmPasswordInput, userData.password);
  await checkCheckbox(fields.policyTextCheckbox);
  await page.getByRole('button', { name: signUpButton }).click();
}

/** Serves an empty analytics script and says how often the page asked for it. */
async function serveAnalytics(page: Page): Promise<string[]> {
  const loaded: string[] = [];
  await page.route(`${ANALYTICS_SCRIPT}*`, async route => {
    loaded.push(route.request().url());
    await route.fulfill({ contentType: 'text/javascript', body: 'window.analyticsLoaded = true;' });
  });
  return loaded;
}

const analyticsRan = (page: Page): Promise<boolean> =>
  page.evaluate(() => 'analyticsLoaded' in window);

test.describe('the stricter content security policy', () => {
  test.describe.configure({ mode: 'serial' });

  // In WebKit the requests of a page with a service worker go past the routes of Playwright.
  test.use({ serviceWorkers: 'block' });

  test.skip(!hasBuildOutput, `No build output at ${BUILD_OUTPUT_DIR}; run make build-out first`);

  test.beforeAll(async () => {
    for (const name of ['plain', 'analytics'] as const) {
      const site = await resolveSite(`csp-${name}`, {
        RUNTIME_GRAPHQL_API_URL: API_URL,
        RUNTIME_SIGN_UP_ENABLED: 'true',
        ...(name === 'analytics' ? { RUNTIME_ANALYTICS_ID: ANALYTICS_ID } : {}),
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

  test.describe('with the service worker of the site', () => {
    test.use({ serviceWorkers: 'allow' });

    for (const path of PAGES) {
      test(`blocks nothing on ${path}`, async ({ page }) => {
        const policy = cspCandidate(apiSource(API_URL));
        const blocked = await openWith(page, { site: 'plain', path, policy });

        await expect(page.getByRole('heading').first()).toBeVisible();
        if (path === '/swagger') await expect(page.locator('.opblock').first()).toBeVisible();
        await page.evaluate(async () => {
          await navigator.serviceWorker.ready;
        });
        expect(blocked).toEqual([]);
      });
    }
  });

  test('lets a visitor sign up', async ({ page }) => {
    await page.route(API_URL, successResponse);
    const policy = cspCandidate(apiSource(API_URL));
    const blocked = await openWith(page, { site: 'plain', policy });

    await signUp(page);

    await expect(page.getByText(successTitle)).toBeVisible();
    expect(blocked).toEqual([]);
  });

  test('without the API host the sign-up is blocked, and this suite sees it', async ({ page }) => {
    await page.route(API_URL, successResponse);
    const blocked = await openWith(page, { site: 'plain', policy: cspCandidate() });

    await signUp(page);

    await expect(page.getByText(t('notifications.error.title'))).toBeVisible();
    expect(blocked.join()).toContain('connect-src https://graphql.csp-e2e.invalid');
  });

  test('without the sources of analytics both of its scripts are blocked', async ({ page }) => {
    const loaded = await serveAnalytics(page);
    const policy = cspCandidate(apiSource(API_URL));
    const blocked = await openWith(page, { site: 'analytics', policy });

    await expect.poll(() => new Set(blocked).size).toBe(2);
    expect(blocked.join()).toContain('script-src-elem inline');
    expect(blocked.join()).toContain(`script-src-elem ${ANALYTICS_SCRIPT}`);
    expect(loaded).toEqual([]);
    expect(await analyticsRan(page)).toBe(false);
  });

  test('with its sources and the hash of its inline script analytics runs', async ({ page }) => {
    const loaded = await serveAnalytics(page);
    // The text comes from @next/third-parties and holds the id, so read it from the page once.
    await page.goto(`http://localhost:${sites.get('analytics')?.port}/`);
    const inline = page.locator('script#_next-ga-init');
    await inline.waitFor({ state: 'attached' });
    const text = (await inline.textContent()) ?? '';
    expect(text).toContain(ANALYTICS_ID);
    const policy = cspCandidate(apiSource(API_URL), ANALYTICS, inlineScriptSource(text));

    loaded.length = 0;
    const blocked = await openWith(page, { site: 'analytics', policy });

    await expect.poll(() => analyticsRan(page)).toBe(true);
    expect(loaded).toHaveLength(1);
    expect(blocked).toEqual([]);
  });
});
