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
        // The footer mounts late and its logo loads only near the viewport.
        await page.locator('footer').scrollIntoViewIfNeeded();
        await expect
          .poll(() =>
            page
              .locator('footer img')
              .evaluateAll(images =>
                images
                  .filter(image => image.checkVisibility())
                  .every(image => (image as HTMLImageElement).naturalWidth > 0)
              )
          )
          .toBe(true);
        await page.evaluate(() => window.scrollTo(0, 0));
        await page.evaluate(() => document.fonts.ready);
        await expect(page).toHaveScreenshot(
          `legal${path.replaceAll('/', '_')}_${screen.width}.png`,
          { fullPage: true }
        );
      });
    });
  });
});
