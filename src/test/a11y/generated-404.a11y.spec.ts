import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import { expect, test } from '@playwright/test';
import type { AxeResults } from 'axe-core';

import { describeViolations } from './axe-config';
import { runAxe } from './run-axe';

/**
 * Accessibility gate for the generated 404 document (S19.3 T19.3.8, WEB-NFR-13).
 *
 * `config/serving/404.html` is what the static server answers for every rejected
 * path. It lives outside the served root, so no route reaches it and the route
 * scans never see it: the document is loaded into a blank page instead.
 *
 * Unlike the route gate there is NO exception list here. The page is generated
 * from one small template with a fixed palette, so a contrast failure is a
 * regression of the generator, never accepted debt, and the contrast rule is
 * required to have actually evaluated (a result axe cannot decide would
 * otherwise pass silently as `incomplete`).
 */

const GENERATED_404: string = resolve(process.cwd(), 'config/serving/404.html');

test.describe('generated 404 document', () => {
  test('has no WCAG 2.1 AA violations, contrast included', async ({ page }) => {
    await page.setContent(readFileSync(GENERATED_404, 'utf8'), { waitUntil: 'load' });

    const results: AxeResults = await runAxe(page, 'generated 404');

    expect(
      results.violations.map(violation => violation.id),
      describeViolations(results.violations)
    ).toEqual([]);

    expect(
      results.passes.map(rule => rule.id),
      'color-contrast was not evaluated on the generated 404'
    ).toContain('color-contrast');
  });

  test('keeps the robots noindex meta, both languages, a title and one h1', async ({ page }) => {
    await page.setContent(readFileSync(GENERATED_404, 'utf8'), { waitUntil: 'load' });

    await expect(page.locator('meta[name="robots"]')).toHaveAttribute('content', /noindex/);
    await expect(page.locator('html')).toHaveAttribute('lang', 'uk');
    await expect(page).toHaveTitle('Сторінку не знайдено | Page not found - VilnaCRM');
    await expect(page.getByRole('heading', { level: 1 })).toHaveCount(1);
    await expect(page.getByRole('link', { name: 'Повернутися на головну' })).toHaveAttribute(
      'href',
      '/'
    );
    await expect(
      page.locator('section[lang="en"]').getByRole('link', { name: 'Back to the home page' })
    ).toHaveAttribute('href', '/en');
  });
});
