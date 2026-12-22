import { ChildProcess } from 'node:child_process';
import fs from 'node:fs';

import { expect, Page, test } from '@playwright/test';
import i18n from 'i18next';

import './utils/initializeLocalization';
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
 * The same static export rendered with sign-up closed (docs/runtime-config.md, "Sign-up
 * switch"): the notice replaces the form, no request goes to the API, and the links that used to
 * lead to the form lead to the notice, in both languages. Like `runtime-config.spec.ts`, it
 * renders and serves its own copy of the host-built `out/` and skips without one.
 */

type FixedT = (key: string) => string;

const API_HOST = 'closed.runtime-config-e2e.invalid';

const LANGUAGES: { name: string; path: string; t: FixedT }[] = [
  { name: 'uk', path: '/', t: i18n.getFixedT('uk') },
  { name: 'en', path: '/en', t: i18n.getFixedT('en') },
];

let site: RenderedSite;
let server: ChildProcess | undefined;

async function openClosedLanding(page: Page, route: string): Promise<string[]> {
  const apiRequests: string[] = [];
  page.on('request', request => {
    if (request.url().includes(API_HOST)) apiRequests.push(request.url());
  });
  await page.goto(`http://localhost:${site.port}${route}`);
  await page.waitForLoadState('networkidle');
  return apiRequests;
}

test.describe('sign-up closed', () => {
  test.skip(!hasBuildOutput, `No build output at ${BUILD_OUTPUT_DIR}; run make build-out first`);

  test.beforeAll(async () => {
    site = await resolveSite('closed', {
      RUNTIME_GRAPHQL_API_URL: `https://graphql.${API_HOST}/graphql`,
      RUNTIME_SIGN_UP_ENABLED: 'false',
    });
    await runRenderStep(site);
    server = await startServer(site);
  });

  test.afterAll(() => {
    stopServer(server);
    fs.rmSync(site.targetDir, { recursive: true, force: true });
  });

  for (const { name, path: route, t } of LANGUAGES) {
    test(`shows the notice and no form, and sends no API request (${name})`, async ({ page }) => {
      const apiRequests = await openClosedLanding(page, route);

      await expect(
        page.getByRole('heading', { level: 2, name: t('sign_up.closed.heading') })
      ).toBeVisible();
      await expect(page.getByText(t('sign_up.closed.text'))).toBeVisible();
      await expect(page.getByRole('form')).toHaveCount(0);
      await expect(page.getByRole('button', { name: t('sign_up.form.button_text') })).toHaveCount(
        0
      );
      expect(apiRequests).toEqual([]);
    });

    test(`leads the sign-up links to the notice (${name})`, async ({ page }) => {
      await openClosedLanding(page, route);
      const notice = page.getByRole('heading', { level: 2, name: t('sign_up.closed.heading') });

      await page
        .getByRole('link', { name: t('about_vilna.button_main') })
        .first()
        .click();

      await expect(page).toHaveURL(/#signUp$/);
      await expect(notice).toBeInViewport();
    });
  }
});
