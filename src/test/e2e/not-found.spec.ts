import { readFileSync } from 'node:fs';

import { expect, Locator, Page, Response, test } from '@playwright/test';
import i18n from 'i18next';

import { DEFAULT_LOCALE } from '@/config/locales';

import './utils/initializeLocalization';

type FixedT = (key: string) => string;

// Paths stay outside `/en`: the 404 document is exported once, from the `/404` pathname, so it
// always renders in the main language.
const UNKNOWN_PATH: string = '/this-page-does-not-exist';
const UNKNOWN_NESTED_PATH: string = '/no/such/nested/page';

// The published image answers an unknown path with the generated document, and serves the
// exported page only under its own name (docs/serving.md, Q5). The host stack is `serve`, which
// answers an unknown path with the exported page. Both answer with a real 404 status.
const SERVED_BY_IMAGE: boolean = process.env.SITE_SERVER === 'image';
const EXPORTED_PAGE_STATUS: number = SERVED_BY_IMAGE ? 200 : 404;
const EXPORTED_PAGE_PATH: string = SERVED_BY_IMAGE ? '/404.html' : UNKNOWN_PATH;

const t: FixedT = i18n.getFixedT(DEFAULT_LOCALE);
const inEnglish: FixedT = i18n.getFixedT('en');

async function openPath(page: Page, path: string, status: number): Promise<Response | null> {
  const response: Response | null = await page.goto(path);

  expect(response?.status()).toBe(status);
  await expect(page).toHaveURL(new RegExp(`${path}$`));
  return response;
}

async function expectBrandedNotFound(page: Page): Promise<void> {
  await expect(page.locator('html')).toHaveAttribute('lang', DEFAULT_LOCALE);
  await expect(page).toHaveTitle(t('not_found.title'));

  const main: Locator = page.getByRole('main');
  await expect(main.getByRole('heading', { level: 1, name: t('not_found.heading') })).toBeVisible();
  await expect(main.getByText(t('not_found.hint'))).toBeVisible();
  await expect(main.getByRole('link', { name: t('not_found.home_link') })).toHaveAttribute(
    'href',
    '/'
  );
}

async function followHomeLink(page: Page, name: string): Promise<void> {
  await page.getByRole('main').getByRole('link', { name }).click();

  await expect(page).toHaveURL(url => url.pathname === '/');
  await expect(page.locator('html')).toHaveAttribute('lang', DEFAULT_LOCALE);
  await expect(page).toHaveTitle(t('seo.landing.title'));
}

test.describe('Not-found page', { tag: ['@deployed', '@prod-safe'] }, () => {
  test('is the localized, branded 404 document', async ({ page }) => {
    await openPath(page, EXPORTED_PAGE_PATH, EXPORTED_PAGE_STATUS);

    await expectBrandedNotFound(page);
  });

  test('takes the visitor back to the home page from the 404 link', async ({ page }) => {
    await openPath(page, EXPORTED_PAGE_PATH, EXPORTED_PAGE_STATUS);

    await followHomeLink(page, t('not_found.home_link'));
  });

  test('is what a `serve` stack answers for an unknown nested path', async ({ page }) => {
    test.skip(SERVED_BY_IMAGE, 'the published image answers with the generated document');
    await openPath(page, UNKNOWN_NESTED_PATH, 404);

    await expectBrandedNotFound(page);
  });
});

test.describe(
  'Not-found answer of the published image',
  { tag: ['@deployed', '@prod-safe'] },
  () => {
    test.skip(!SERVED_BY_IMAGE, 'only the published image serves the generated document');

    [UNKNOWN_PATH, UNKNOWN_NESTED_PATH].forEach(path => {
      test(`is the generated document for ${path}, and its link leads home`, async ({ page }) => {
        const response: Response | null = await openPath(page, path, 404);

        // The server drops the final newline of the file.
        const document: string = readFileSync('config/serving/404.html', 'utf8').trimEnd();
        expect((await response?.text())?.trimEnd()).toBe(document);
        await followHomeLink(page, t('not_found.home_link'));
      });
    });

    test('offers the English home page in English', async ({ page }) => {
      await openPath(page, UNKNOWN_PATH, 404);

      const english: Locator = page.locator('section[lang="en"]');
      await expect(
        english.getByRole('heading', { name: inEnglish('not_found.heading') })
      ).toBeVisible();
      await english.getByRole('link', { name: inEnglish('not_found.home_link') }).click();

      await expect(page).toHaveURL(url => url.pathname === '/en');
      await expect(page.locator('html')).toHaveAttribute('lang', 'en');
    });
  }
);
