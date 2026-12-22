import { ChildProcess } from 'node:child_process';
import fs from 'node:fs';

import { expect, Page, test } from '@playwright/test';
import i18n from 'i18next';

import launchConfig from './fixtures/launch-runtime-config.json';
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
 * Sign-up closed (docs/runtime-config.md, "Sign-up switch"): the notice replaces the form, no
 * request goes to the API, and the links that used to lead to the form lead to the notice, in both
 * languages. Checked on two servers: a rendered copy of the host-built `out/` (like
 * `runtime-config.spec.ts`, skipped without one), and the published image with the settings of the
 * launch, mounted as the chart mounts them.
 */

type FixedT = (key: string) => string;

const RENDERED_API_URL = 'https://graphql.closed.runtime-config-e2e.invalid/graphql';

/** The `web-launch` service of docker-compose.test.yml; `make start-suite-image` starts it. */
const LAUNCH_IMAGE_URL = 'http://web-launch:8080';

const LANGUAGES: { name: string; path: string; t: FixedT }[] = [
  { name: 'uk', path: '/', t: i18n.getFixedT('uk') },
  { name: 'en', path: '/en', t: i18n.getFixedT('en') },
];

/** Opens the page and collects its requests to the API, none of which leaves the browser. */
async function openClosedLanding(page: Page, url: string, apiUrl: string): Promise<string[]> {
  const apiRequests: string[] = [];
  const apiOrigin: string = new URL(apiUrl).origin;
  await page.route(
    ({ origin }) => origin === apiOrigin,
    route => {
      apiRequests.push(route.request().url());
      return route.abort();
    }
  );
  await page.goto(url);
  await page.waitForLoadState('networkidle');
  return apiRequests;
}

function describeClosedSignUp(siteUrl: () => string, apiUrl: string): void {
  for (const { name, path: route, t } of LANGUAGES) {
    test(`shows the notice and no form, and sends no API request (${name})`, async ({ page }) => {
      const apiRequests = await openClosedLanding(page, `${siteUrl()}${route}`, apiUrl);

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
      await openClosedLanding(page, `${siteUrl()}${route}`, apiUrl);
      const notice = page.getByRole('heading', { level: 2, name: t('sign_up.closed.heading') });

      await page
        .getByRole('link', { name: t('about_vilna.button_main') })
        .first()
        .click();

      await expect(page).toHaveURL(/#signUp$/);
      await expect(notice).toBeInViewport();
    });
  }
}

test.describe('sign-up closed', () => {
  let site: RenderedSite;
  let server: ChildProcess | undefined;

  test.skip(!hasBuildOutput, `No build output at ${BUILD_OUTPUT_DIR}; run make build-out first`);

  test.beforeAll(async () => {
    site = await resolveSite('closed', {
      RUNTIME_GRAPHQL_API_URL: RENDERED_API_URL,
      RUNTIME_SIGN_UP_ENABLED: 'false',
    });
    await runRenderStep(site);
    server = await startServer(site);
  });

  test.afterAll(() => {
    stopServer(server);
    fs.rmSync(site.targetDir, { recursive: true, force: true });
  });

  describeClosedSignUp(() => `http://localhost:${site.port}`, RENDERED_API_URL);
});

test.describe('sign-up closed in the published image with the settings of the launch', () => {
  test.skip(process.env.SITE_SERVER !== 'image', 'needs the published image');

  describeClosedSignUp(() => LAUNCH_IMAGE_URL, launchConfig.graphqlApiUrl);

  // Pages without any mounted settings keep sign-up closed too, so only this case proves the mount.
  for (const { name, path: route } of LANGUAGES) {
    test(`has the mounted settings and no sign-up switch (${name})`, async ({ page }) => {
      await openClosedLanding(page, `${LAUNCH_IMAGE_URL}${route}`, launchConfig.graphqlApiUrl);

      const settings: string | null = await page.locator('#runtime-config').textContent();
      expect(JSON.parse(settings ?? '')).toEqual(launchConfig);
    });
  }
});
