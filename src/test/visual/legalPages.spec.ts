import { test, expect } from '@playwright/test';

import { screenSizes } from './constants';

const PAGES = ['/privacy', '/en/privacy', '/terms', '/en/terms'] as const;
const SCREENS = screenSizes.filter(({ width }) => [1440, 375].includes(width));

test.describe('Visual tests of the legal pages', () => {
  PAGES.forEach(path => {
    SCREENS.forEach(screen => {
      test(`${path} ${screen.name}`, async ({ page }) => {
        await page.setViewportSize({ width: screen.width, height: screen.height });
        await page.goto(path);
        await page.waitForLoadState('networkidle');
        await expect(page.locator('footer')).toBeAttached();
        await page.evaluate(() => document.fonts.ready);
        await expect(page).toHaveScreenshot(
          `legal${path.replaceAll('/', '_')}_${screen.width}.png`,
          { fullPage: true }
        );
      });
    });
  });
});
