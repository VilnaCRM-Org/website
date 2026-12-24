import { test, expect, Locator, Page } from '@playwright/test';

import { getLocators, TEST_CONSTANTS } from '../swagger/utils';
import { t } from '../utils/initializeLocalization';

import { judgeGrowth, measureGrowth, type GrowthReport } from './cdp-leak-probe';

/**
 * Short pull-request leak check (complements the nightly memlab suite).
 *
 * Chromium only, because it drives the DevTools Protocol; `playwright.config.ts` keeps it
 * out of the Firefox and WebKit projects. The three scenarios are the UI that mounts and
 * unmounts the most, and each already has a memlab allowance (`leak-baseline.json`):
 * the Swagger operation panel (the largest subtree, 29 clusters), the services tooltip (MUI
 * popper, 1 cluster) and the mobile drawer (MUI modal, 1 cluster).
 *
 * Limits live in `./leak-limits.ts`.
 */

const openDrawerLabel: string = t('header.drawer.button_aria_labels.bars');
const closeDrawerLabel: string = t('header.drawer.button_aria_labels.exit');
const servicesTitle: string = t('unlimited_possibilities.service_text.title');
const servicesText: string = t('unlimited_possibilities.service_text.text');
const pluginsHeading: string = t('unlimited_possibilities.cards_headings.heading_ready_plugins');

const MOBILE_VIEWPORT = { width: 400, height: 812 } as const;
const SWAGGER_READY_TIMEOUT: number = 20_000;
// Eighteen open-and-close cycles follow the page load, which Playwright's 30 s default does not
// cover when the Swagger bundle loads slowly.
const LEAK_TEST_TIMEOUT: number = 90_000;

function describeReport(report: GrowthReport): string {
  return JSON.stringify(report);
}

async function expectNoGrowth(page: Page, cycle: () => Promise<void>): Promise<void> {
  const report: GrowthReport = await measureGrowth(page, cycle);
  test.info().annotations.push({ type: 'leak-growth', description: describeReport(report) });

  const verdict = judgeGrowth(report);
  expect(verdict.reasons, describeReport(report)).toEqual([]);
}

test.describe('Short leak check (Chromium, CDP)', { tag: '@deployed' }, () => {
  test.describe.configure({ timeout: LEAK_TEST_TIMEOUT });

  test('mobile drawer does not grow DOM or listeners per open/close', async ({ page }) => {
    await page.setViewportSize(MOBILE_VIEWPORT);
    await page.goto('/');
    await expect(page.getByLabel(openDrawerLabel)).toBeVisible({ timeout: 15_000 });

    await expectNoGrowth(page, async () => {
      await page.getByLabel(openDrawerLabel).click();
      await expect(page.getByRole('dialog')).toBeVisible();
      await page.getByLabel(closeDrawerLabel).click();
      await expect(page.getByRole('dialog')).toBeHidden();
    });
  });

  test('services tooltip does not grow DOM or listeners per open/close', async ({ page }) => {
    await page.goto('/');
    const trigger: Locator = page.locator('span', { hasText: servicesTitle }).nth(0);
    const tooltip: Locator = page.getByRole('tooltip', {
      name: `${servicesTitle} ${servicesText}`,
    });

    await expectNoGrowth(page, async () => {
      await trigger.click();
      await expect(tooltip).toBeVisible();
      await page.getByRole('heading', { name: pluginsHeading }).click();
      await expect(tooltip).toBeHidden();
    });
  });

  test('swagger operation panel does not grow DOM or listeners per expand/collapse', async ({
    page,
  }) => {
    await page.goto(TEST_CONSTANTS.SWAGGER_PATH, { waitUntil: 'domcontentloaded' });
    const endpoint: Locator = getLocators(page).endpoints.first();
    await endpoint.waitFor({ state: 'visible', timeout: SWAGGER_READY_TIMEOUT });
    const body: Locator = endpoint.locator('.opblock-body');

    await expectNoGrowth(page, async () => {
      await endpoint.locator('.opblock-summary-control').click();
      await expect(body).toBeVisible();
      await endpoint.locator('.opblock-summary-control').click();
      await expect(body).toBeHidden();
    });
  });

  test('self-test: a deliberate leak is detected, so the check cannot go blind', async ({
    page,
  }) => {
    await page.goto('/');
    await expect(page.getByLabel(openDrawerLabel)).toBeAttached({ timeout: 15_000 });

    // Each cycle removes a 20-node subtree from the document but keeps it reachable through a
    // listener on `window`: a detached-DOM leak with a leaked listener.
    const report: GrowthReport = await measureGrowth(page, async () => {
      await page.evaluate(() => {
        const root: HTMLElement = document.createElement('div');
        root.innerHTML = '<span>x</span>'.repeat(20);
        window.addEventListener('resize', () => root.textContent);
        document.body.append(root);
        root.remove();
      });
    });

    const verdict = judgeGrowth(report);
    expect(verdict.leaking, describeReport(report)).toBe(true);
    expect(verdict.reasons).toHaveLength(2);
  });
});
