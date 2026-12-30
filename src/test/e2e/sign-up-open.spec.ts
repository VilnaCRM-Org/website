import { ChildProcess } from 'node:child_process';
import fs from 'node:fs';

import { expect, Page, Request, Route, test } from '@playwright/test';
import { t } from 'i18next';

import launchConfig from './fixtures/launch-runtime-config.json';
import { signUpButton, userData } from './register-form/constants';
import { getFormFields, successResponse } from './register-form/utils';
import { checkCheckbox } from './utils/checkCheckbox';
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
 * Sign-up open with the settings of prod: the one request it sends, and what the visitor reads for
 * each answer of the API. The answers have the shapes of the gateway and of user-service
 * (docs/sign-up-hardening.md, "Error copy"). Nothing reaches the real API. Checked on a rendered
 * copy of the host-built `out/` (skipped without one) and on the published image.
 */

/** The `web-launch` service of docker-compose.test.yml; `make start-suite-image` starts it. */
const LAUNCH_IMAGE_URL = 'http://web-launch:8080';

const API_URL: string = launchConfig.graphqlApiUrl;

type Answer = (route: Route) => Promise<void>;

const answer =
  (status: number, contentType: string, body: object): Answer =>
  route =>
    route.fulfill({ status, contentType, body: JSON.stringify(body) });

const graphqlError = (extensions: object): Answer =>
  answer(200, 'application/json', {
    data: { createUser: null },
    errors: [{ message: `${userData.email} was refused`, path: ['createUser'], extensions }],
  });

const problem = (status: number, code?: string): Answer =>
  answer(status, 'application/problem+json', {
    type: 'about:blank',
    title: 'Refused',
    status,
    code,
  });

const taken: string = t('failure_responses.client_errors.email_already_registered');
const unavailable: string = t('failure_responses.server_errors.service_unavailable');

const FAILURES: { name: string; reply: Answer; text: string }[] = [
  {
    name: 'an address that is registered',
    reply: graphqlError({
      code: 'VALIDATION_FAILED',
      status: 422,
      violations: [{ path: 'email', message: 'taken', code: 'EMAIL_ALREADY_REGISTERED' }],
    }),
    text: taken,
  },
  {
    name: 'an address that was registered a moment ago',
    reply: graphqlError({ code: 'EMAIL_ALREADY_REGISTERED', status: 409 }),
    text: taken,
  },
  {
    name: 'details that the server refuses',
    reply: graphqlError({
      code: 'VALIDATION_FAILED',
      status: 422,
      violations: [{ path: 'password', message: 'refused', code: null }],
    }),
    text: t('failure_responses.client_errors.invalid_input'),
  },
  {
    name: 'too many attempts',
    reply: problem(429),
    text: t('failure_responses.client_errors.too_many_requests'),
  },
  {
    name: 'a day without sign-up mails left',
    reply: graphqlError({ code: 'SIGNUP_DAILY_LIMIT_REACHED', status: 429 }),
    text: t('failure_responses.client_errors.sign_up_daily_limit'),
  },
  {
    name: 'an address that got all mails of the day',
    reply: graphqlError({ code: 'SIGNUP_RECIPIENT_LIMIT_REACHED', status: 429 }),
    text: t('failure_responses.client_errors.sign_up_recipient_limit'),
  },
  {
    name: 'a network with too many sign-ups',
    reply: problem(429, 'SIGNUP_CLIENT_LIMIT_REACHED'),
    text: t('failure_responses.client_errors.sign_up_client_limit'),
  },
  { name: 'a busy user-service', reply: graphqlError({ status: 503 }), text: unavailable },
  { name: 'a gateway without user-service', reply: problem(504), text: unavailable },
  {
    name: 'an API that cannot be reached',
    reply: route => route.abort('connectionrefused'),
    text: t('failure_responses.network_errors.network_error'),
  },
];

/** Everything the page writes to the console, and the address of everything it asks for. */
function recordTraces(page: Page): string[] {
  const traces: string[] = [];
  page.on('console', message => traces.push(message.text()));
  page.on('pageerror', error => traces.push(error.message));
  page.on('request', request => traces.push(decodeURIComponent(request.url())));
  return traces;
}

function expectNoPersonalData(page: Page, traces: string[]): void {
  const text = [...traces, decodeURIComponent(page.url())].join('\n').toLowerCase();
  for (const value of [userData.email, userData.password, userData.fullName]) {
    expect(text).not.toContain(value.toLowerCase());
  }
}

async function signUp(page: Page, url: string, reply: Answer): Promise<Request[]> {
  const requests: Request[] = [];
  await page.route(
    ({ origin }) => origin === new URL(API_URL).origin,
    route => {
      requests.push(route.request());
      return reply(route);
    }
  );
  await page.goto(url);
  const fields = getFormFields(page);
  await fillInput(fields.initialsInput, userData.fullName);
  await fillInput(fields.emailInput, userData.email);
  await fillInput(fields.passwordInput, userData.password);
  await fillInput(fields.confirmPasswordInput, userData.password);
  await checkCheckbox(fields.policyTextCheckbox);
  await page.getByRole('button', { name: signUpButton }).click();
  return requests;
}

function describeOpenSignUp(siteUrl: () => string): void {
  test('sends one request to the public gateway, without credentials', async ({ page }) => {
    const traces = recordTraces(page);

    const requests = await signUp(page, siteUrl(), successResponse);

    await expect(page.getByText(t('notifications.success.title'))).toBeVisible();
    expect(requests.map(request => `${request.method()} ${request.url()}`)).toEqual([
      `POST ${API_URL}`,
    ]);
    const headers = requests[0]?.headers() ?? {};
    expect(headers['content-type']).toBe('application/json');
    expect(headers['accept-language']).toBe('uk');
    expect(headers).not.toHaveProperty('authorization');
    expect(headers).not.toHaveProperty('cookie');
    expectNoPersonalData(page, traces);
  });

  for (const { name, reply, text } of FAILURES) {
    test(`explains ${name} and keeps the entries`, async ({ page }) => {
      const traces = recordTraces(page);

      const requests = await signUp(page, siteUrl(), reply);

      await expect(page.getByText(text)).toBeVisible();
      await page.getByRole('button', { name: t('notifications.error.button') }).click();
      await expect(getFormFields(page).emailInput).toHaveValue(userData.email);
      expect(requests).toHaveLength(1);
      expectNoPersonalData(page, traces);
    });
  }

  test('offers no request to send on /swagger', async ({ page }) => {
    await page.goto(`${siteUrl()}/swagger`);
    const operation = page.locator('.opblock-summary-control').first();
    await operation.click();

    await expect(page.locator('.opblock-body').first()).toBeVisible();
    await expect(page.getByRole('button', { name: /try it out/i })).toHaveCount(0);
    await expect(page.locator('.auth-wrapper .authorize, .authorization__btn')).toHaveCount(0);
  });
}

// In WebKit the requests of a page with a service worker go past the routes of Playwright.
test.use({ serviceWorkers: 'block' });

test.describe('sign-up open with the settings of prod', () => {
  let site: RenderedSite;
  let server: ChildProcess | undefined;

  test.skip(!hasBuildOutput, `No build output at ${BUILD_OUTPUT_DIR}; run make build-out first`);

  test.beforeAll(async () => {
    site = await resolveSite('open', {
      RUNTIME_GRAPHQL_API_URL: API_URL,
      RUNTIME_SIGN_UP_ENABLED: String(launchConfig.signUpEnabled),
      RUNTIME_SWAGGER_REQUESTS_ENABLED: 'false',
    });
    await runRenderStep(site);
    server = await startServer(site);
  });

  test.afterAll(() => {
    stopServer(server);
    fs.rmSync(site.targetDir, { recursive: true, force: true });
  });

  describeOpenSignUp(() => `http://localhost:${site.port}`);
});

test.describe('sign-up open in the published image with the settings of prod', () => {
  test.skip(process.env.SITE_SERVER !== 'image', 'needs the published image');

  describeOpenSignUp(() => LAUNCH_IMAGE_URL);

  // Without this case, a mount that the page never read would look like any other closed page.
  test('replaces the placeholder of the HTML with the mounted settings', async ({ page }) => {
    const html = await (await page.goto(`${LAUNCH_IMAGE_URL}/`))?.text();
    expect(html).toContain('runtime-config-not-rendered.invalid');

    const settings: string | null = await page.locator('#runtime-config').textContent();
    expect(JSON.parse(settings ?? '')).toEqual(launchConfig);
  });
});
