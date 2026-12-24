import { defineConfig, devices } from '@playwright/test';
import dotenv, { DotenvConfigOutput } from 'dotenv';
import dotenvExpand from 'dotenv-expand';

const env: DotenvConfigOutput = dotenv.config();

dotenvExpand.expand(env);

const BASE_URL: string = process.env.NEXT_PUBLIC_API_BASE_URL || 'http://prod:3001';

// Required for cross-container communication in Docker test environment (for CORS).
// Shared by both Chromium-based projects so the two can never drift apart and
// leave one of them failing every cross-origin request.
// A deployed site (`SITE_CHECK_NAME`, make test-deployed-e2e) needs none of it: it is tested as a
// visitor's browser sees it, with a valid certificate, and the user agent also names our check.
const SITE_CHECK_NAME: string | undefined = process.env.SITE_CHECK_NAME;
const CHROMIUM_CROSS_CONTAINER_ARGS: string[] = SITE_CHECK_NAME
  ? []
  : [
      '--disable-web-security',
      '--disable-features=IsolateOrigins',
      '--disable-site-isolation-trials',
    ];

function named(userAgent: string): string {
  return SITE_CHECK_NAME ? `${userAgent} ${SITE_CHECK_NAME}` : userAgent;
}

// The touch specs get their own directory, and the split is declared once here so
// `testDir` and `testIgnore` cannot drift: Playwright interpolates the project
// name into the `toHaveScreenshot()` path template, so a mobile project that also
// collected the desktop specs would demand a second, mobile-named set of visual
// baselines for screenshots that already have one.
const MOBILE_TEST_DIR: string = './src/test/e2e/mobile';
const MOBILE_TEST_IGNORE: string = '**/src/test/e2e/mobile/**';

// The serving spec (S19.3) is request-only: it talks to the static server and its edge
// (`docker-compose.serving.yml`), never to the app under test, so it belongs to its own
// browserless project. Every browser project ignores it for the same reason the mobile
// directory is ignored above: running it once per browser would only repeat identical
// HTTP requests.
const SERVING_TEST_DIR: string = './src/test/serving';
const SERVING_TEST_IGNORE: string = '**/src/test/serving/**';
// The short leak check drives the DevTools Protocol (`newCDPSession`), which only Chromium has.
const LEAK_TEST_IGNORE: string = '**/src/test/e2e/leak/**';
const BROWSER_TEST_IGNORE: string[] = [MOBILE_TEST_IGNORE, SERVING_TEST_IGNORE];
const NON_CHROMIUM_TEST_IGNORE: string[] = [...BROWSER_TEST_IGNORE, LEAK_TEST_IGNORE];

export default defineConfig({
  testMatch: ['**/*.spec.ts'],
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  // Retry twice in CI so a transient cross-container/network blip self-heals
  // instead of failing the run; this also activates `trace: 'on-first-retry'`
  // below (dead config while retries were 0). Locally retries stay at 0.
  retries: process.env.CI ? 2 : 0,
  // Omit `workers` off-CI (Playwright's own default) rather than passing an
  // explicit `undefined`, which `exactOptionalPropertyTypes` rejects.
  ...(process.env.CI ? { workers: 1 } : {}),
  // The HTML report is for humans; the JSON one is what the flake gate (#359) reads. Without
  // it a retry-pass (`status: 'flaky'`) is indistinguishable from a clean pass, which is how
  // the WebKit swagger flake in #290 reached the production pipeline. The path is
  // overridable so the burn-in leg can keep its report separate from the shard run's.
  reporter: [
    ['html', { open: 'never' }],
    ['json', { outputFile: process.env.PLAYWRIGHT_JSON_REPORT ?? 'test-results/results.json' }],
  ],
  use: {
    trace: 'on-first-retry',
    ignoreHTTPSErrors: !SITE_CHECK_NAME,
    baseURL: BASE_URL,
  },
  projects: [
    {
      // Run with `playwright test --project=serving`. One worker keeps the observed-answer
      // file (`test-results/serving-observed.json`) written by a single process.
      name: 'serving',
      testDir: SERVING_TEST_DIR,
      fullyParallel: false,
      // A request test that fails once must not pass on a retry: nothing here is flaky by
      // design, and the workflow has no flake gate for this project.
      retries: 0,
    },

    {
      name: 'chromium',
      testIgnore: BROWSER_TEST_IGNORE,
      use: {
        ...devices['Desktop Chrome'],
        userAgent: named(devices['Desktop Chrome'].userAgent),
        launchOptions: { args: CHROMIUM_CROSS_CONTAINER_ARGS },
      },
    },

    {
      name: 'firefox',
      testIgnore: NON_CHROMIUM_TEST_IGNORE,
      use: { ...devices['Desktop Firefox'] },
    },

    {
      name: 'webkit',
      testIgnore: NON_CHROMIUM_TEST_IGNORE,
      use: { ...devices['Desktop Safari'] },
    },

    {
      name: 'mobile-chrome',
      // Scoped by `testDir`, not just by a name: re-running the desktop specs at
      // 412px buys no signal. The header nav list and the auth buttons are
      // `display: none` below `lg` by design, so those specs cannot pass here,
      // and the ones that would pass would be asserting the mobile layout under a
      // "Desktop ..." name. Only specs that genuinely need a touch device belong.
      testDir: MOBILE_TEST_DIR,
      use: {
        // Pixel 7 is what makes this project different in kind rather than in
        // width: it sets `isMobile` (the only mode that honours the exported
        // `<meta name="viewport">`) and `hasTouch` (`locator.tap()` throws
        // without it). Playwright rejects `isMobile` on Firefox, so a touch
        // project has to be Chromium-based.
        ...devices['Pixel 7'],
        userAgent: named(devices['Pixel 7'].userAgent),
        launchOptions: { args: CHROMIUM_CROSS_CONTAINER_ARGS },
      },
    },
  ],
});
