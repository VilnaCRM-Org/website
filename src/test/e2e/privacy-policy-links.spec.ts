import { test, expect, Page } from '@playwright/test';

import { LEGAL_VERSIONS } from '@/config/legal';

import en from '../../features/legal/i18n/en.json';
import uk from '../../features/legal/i18n/uk.json';

const LANGUAGES = [
  { lang: 'uk', home: '/', prefix: '', copy: uk.legal, other: '/en' },
  { lang: 'en', home: '/en', prefix: '/en', copy: en.legal, other: '' },
] as const;

const DOCUMENTS = ['privacy', 'terms'] as const;

async function expectDocument(page: Page, path: string, lang: string): Promise<void> {
  await expect(page).toHaveURL(url => url.pathname === path);
  await expect(page.locator('html')).toHaveAttribute('lang', lang);
  await expect(page.getByRole('heading', { level: 1 })).toHaveCount(1);
}

LANGUAGES.forEach(({ lang, home, prefix, copy, other }) => {
  test.describe(`Privacy policy and terms of use (${lang})`, () => {
    DOCUMENTS.forEach(document => {
      const path = `${prefix}/${document}`;

      test(`the footer links to ${path}`, async ({ page }) => {
        await page.goto(home);
        await page.locator(`footer a[href="${path}"]`).filter({ visible: true }).click();
        await expectDocument(page, path, lang);
      });

      test(`${path} leads to the other language and back`, async ({ page }) => {
        await page.goto(path);
        await expect(page).toHaveTitle(copy[document].title);
        await page.getByRole('link', { name: copy.other_language }).click();
        await expectDocument(page, `${other}/${document}`, lang === 'uk' ? 'en' : 'uk');
        await page.goBack();
        await expectDocument(page, path, lang);
      });
    });
  });
});

test.describe('without scripts', () => {
  test.use({ javaScriptEnabled: false });

  LANGUAGES.forEach(({ lang, prefix, copy }) =>
    DOCUMENTS.forEach(document => {
      test(`${prefix}/${document} is readable`, async ({ page }) => {
        await page.goto(`${prefix}/${document}`);
        await expectDocument(page, `${prefix}/${document}`, lang);
        await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
        await expect(page.getByText(LEGAL_VERSIONS[document])).toBeVisible();
        await expect(page.getByRole('heading', { level: 2 }).last()).toBeVisible();
        await expect(page.getByRole('link', { name: copy.home_link })).toBeVisible();
      });
    })
  );
});
