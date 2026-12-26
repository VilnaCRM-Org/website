import * as Sentry from '@sentry/react';
import { fireEvent, screen, waitFor } from '@testing-library/react';
import { t } from 'i18next';

import { RUNTIME_CONFIG_ELEMENT_ID } from '@/config/runtime/constants';
import { NEUTRAL_RUNTIME_CONFIG } from '@/config/runtime/defaults';
import { FLAGS } from '@/lib/flags/flag-names';
import { isFlagOn } from '@/lib/flags/flags';

import { testEmail, testInitials, testPassword } from './constants';
import { fulfilledMockResponse, renderAuthLayout } from './fixtures/auth-test-helpers';
import { fillForm } from './utils';

jest.mock('@sentry/react', () => ({ captureException: jest.fn(), setMeasurement: jest.fn() }));
jest.mock('../../lib/flags/flags', () => ({ isFlagOn: jest.fn() }));

const FLAGS_URL = 'https://flags.example.com';
const errorTitle: string = t('notifications.error.title');
const successTitle: string = t('notifications.success.title');
const unavailable: string = t('failure_responses.client_errors.something_went_wrong');

const flagOn = jest.mocked(isFlagOn);

function setFlagsUrl(flagsUrl: string): void {
  const block = document.createElement('script');
  block.type = 'application/json';
  block.id = RUNTIME_CONFIG_ELEMENT_ID;
  block.textContent = JSON.stringify({ ...NEUTRAL_RUNTIME_CONFIG, flagsUrl });
  document.head.append(block);
}

/** Renders the form with one answer of the API, which counts how often it is asked. */
function renderForm(): jest.Mock {
  const api = jest.fn(fulfilledMockResponse.result as (variables: unknown) => object);
  renderAuthLayout([{ ...fulfilledMockResponse, result: api as never }]);
  return api;
}

function submitForm(): void {
  fillForm(testInitials, testEmail, testPassword, true);
}

beforeEach(() => {
  flagOn.mockReset();
});

afterEach(() => {
  // Only the block: the head also holds the styles of the page.
  document.getElementById(RUNTIME_CONFIG_ELEMENT_ID)?.remove();
});

describe('sign-up form and the flag of the user service', () => {
  it('sends the request without asking for a flag when flags are off (positive)', async () => {
    setFlagsUrl('');
    const api = renderForm();

    submitForm();

    await waitFor(() => expect(screen.getByText(successTitle)).toBeVisible());
    expect(api).toHaveBeenCalledTimes(1);
    expect(flagOn).not.toHaveBeenCalled();
  });

  it('sends the request when the flag is on (positive)', async () => {
    setFlagsUrl(FLAGS_URL);
    flagOn.mockResolvedValue(true);
    const api = renderForm();

    submitForm();

    await waitFor(() => expect(screen.getByText(successTitle)).toBeVisible());
    expect(flagOn).toHaveBeenCalledWith(FLAGS_URL, FLAGS.signUpBackend);
    expect(api).toHaveBeenCalledTimes(1);
  });

  it('sends nothing and shows the error notice when the flag is off (negative)', async () => {
    setFlagsUrl(FLAGS_URL);
    flagOn.mockResolvedValue(false);
    const api = renderForm();

    submitForm();

    expect(await screen.findByText(errorTitle)).toBeInTheDocument();
    expect(screen.getByLabelText('error')).toHaveAttribute('aria-live', 'polite');
    expect(screen.getByText(unavailable)).toBeInTheDocument();
    expect(api).not.toHaveBeenCalled();
    expect(Sentry.captureException).not.toHaveBeenCalled();
    expect(screen.getByPlaceholderText(t('sign_up.form.email_input.placeholder'))).toHaveValue(
      testEmail
    );
  });

  it('asks for the flag again on a retry (positive)', async () => {
    setFlagsUrl(FLAGS_URL);
    flagOn.mockResolvedValueOnce(false).mockResolvedValueOnce(true);
    const api = renderForm();
    submitForm();

    fireEvent.click(
      await screen.findByRole('button', { name: t('notifications.error.retry_button') })
    );

    await waitFor(() => expect(screen.getByText(successTitle)).toBeVisible());
    expect(flagOn).toHaveBeenCalledTimes(2);
    expect(api).toHaveBeenCalledTimes(1);
  });

  it('shows the loader while it waits for the flag, and asks once for two clicks (boundary)', async () => {
    setFlagsUrl(FLAGS_URL);
    let answer: (isOn: boolean) => void = () => undefined;
    flagOn.mockReturnValue(
      new Promise(resolve => {
        answer = resolve;
      })
    );
    renderForm();

    submitForm();
    expect(await screen.findByLabelText('Loading')).toBeInTheDocument();
    fireEvent.submit(screen.getByRole('form'));
    answer(false);

    expect(await screen.findByText(errorTitle)).toBeInTheDocument();
    expect(screen.queryByLabelText('Loading')).not.toBeInTheDocument();
    expect(flagOn).toHaveBeenCalledTimes(1);
  });

  it('answers a filled honeypot as before, without asking for a flag (abuse)', async () => {
    setFlagsUrl(FLAGS_URL);
    const api = jest.fn();
    const { container } = renderAuthLayout([{ ...fulfilledMockResponse, result: api }]);
    fireEvent.change(container.querySelector('input[name="Referral"]') as HTMLInputElement, {
      target: { value: 'https://spam.example' },
    });

    submitForm();

    await waitFor(() => expect(screen.getByText(successTitle)).toBeVisible());
    expect(flagOn).not.toHaveBeenCalled();
    expect(api).not.toHaveBeenCalled();
  });
});
