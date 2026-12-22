import { MockedProvider } from '@apollo/client/testing/react';
import { render, screen } from '@testing-library/react';
import i18n, { t, TFunction } from 'i18next';
import { renderToString } from 'react-dom/server';
import { I18nextProvider } from 'react-i18next';

import { RUNTIME_CONFIG_ELEMENT_ID } from '../../config/runtime/constants';
import SIGNUP_MUTATION from '../../features/landing/api/service/userService';
import AuthSection from '../../features/landing/components/auth-section/auth-section';
import { socialLinks } from '../../features/landing/components/auth-section/constants';
import { SocialLink } from '../../features/landing/types/authentication/social';

import { renderWithProviders } from './utils';

const authSectionSelector: string = 'section';

const signupHeading: string = t('sign_up.vilna_text');
const successTitleText: string = t('notifications.success.title');

const closedHeading: string = t('sign_up.closed.heading');
const closedText: string = t('sign_up.closed.text');

function installRuntimeConfig(content: string): void {
  document.getElementById(RUNTIME_CONFIG_ELEMENT_ID)?.remove();
  const block: HTMLScriptElement = document.createElement('script');
  block.type = 'application/json';
  block.id = RUNTIME_CONFIG_ELEMENT_ID;
  block.textContent = content;
  document.head.append(block);
}

function runtimeConfigJson(signUpEnabled: unknown): string {
  return JSON.stringify({
    graphqlApiUrl: 'https://api.example.com/graphql',
    sentryDsn: '',
    sentryTracesSampleRate: '',
    analyticsId: '',
    tracePropagationTargets: [],
    ...(signUpEnabled === undefined ? {} : { signUpEnabled }),
  });
}

afterEach(() => {
  document.getElementById(RUNTIME_CONFIG_ELEMENT_ID)?.remove();
});

describe('AuthSection with sign-up closed', () => {
  const fetchMock: jest.Mock = jest.fn();
  const mutationResult: jest.Mock = jest.fn(() => ({ data: {} }));

  beforeEach(() => {
    fetchMock.mockClear();
    mutationResult.mockClear();
    global.fetch = fetchMock;
  });

  function renderClosed(): void {
    renderWithProviders(<AuthSection />, {
      apolloMocks: [{ request: { query: SIGNUP_MUTATION }, result: mutationResult }],
    });
  }

  function expectClosedNotice(): void {
    expect(screen.getByRole('heading', { level: 2, name: closedHeading })).toHaveAttribute(
      'id',
      'signUp'
    );
    expect(screen.getByText(closedText)).toBeVisible();
    expect(screen.queryByRole('form')).not.toBeInTheDocument();
    expect(screen.queryByRole('textbox')).not.toBeInTheDocument();
    expect(screen.queryByRole('button')).not.toBeInTheDocument();
    expect(screen.getByText(signupHeading)).not.toBeVisible();
    expect(screen.queryByRole('link')).not.toBeInTheDocument();
    expect(fetchMock).not.toHaveBeenCalled();
    expect(mutationResult).not.toHaveBeenCalled();
  }

  it.each([
    ['the switch is false', runtimeConfigJson(false)],
    ['the switch is missing', runtimeConfigJson(undefined)],
    ['the switch is the string "true"', runtimeConfigJson('true')],
    ['the switch is the number 1', runtimeConfigJson(1)],
    ['the block is not JSON', '{not json'],
  ])('shows the notice and no form when %s', (_label, content) => {
    installRuntimeConfig(content);

    renderClosed();

    expectClosedNotice();
  });

  it('shows the notice when there is no runtime config at all', () => {
    renderClosed();

    expectClosedNotice();
  });

  it('reserves exactly the height of the form it is replaced by', () => {
    installRuntimeConfig(runtimeConfigJson(true));
    const open = renderWithProviders(<AuthSection />);
    const formHeight: string = getComputedStyle(
      screen.getByRole('form').parentElement as HTMLElement
    ).minHeight;
    open.unmount();
    installRuntimeConfig(runtimeConfigJson(false));
    renderClosed();
    const preview = (document.getElementById('signUp-pending') as HTMLElement).closest('section')
      ?.lastElementChild?.lastElementChild?.lastElementChild?.lastElementChild
      ?.lastElementChild as HTMLElement;

    expect(formHeight).not.toBe('');
    expect(getComputedStyle(preview).minHeight).toBe(formHeight);
  });

  it('is what the static export ships even when the setting is open', () => {
    installRuntimeConfig(runtimeConfigJson(true));

    const html: string = renderToString(
      <I18nextProvider i18n={i18n}>
        <AuthSection />
      </I18nextProvider>
    );

    expect(html).toContain(closedHeading);
    expect(html).not.toContain('<form');
  });
});

describe('AuthSection with sign-up open', () => {
  beforeEach(() => {
    installRuntimeConfig(runtimeConfigJson(true));
  });

  it('renders without crashing', () => {
    const { container } = renderWithProviders(<AuthSection />);

    const authSection: HTMLElement | null = container.querySelector(authSectionSelector);
    expect(authSection).toBeInTheDocument();
  });

  test('renders SignUpText component and AuthForm components', () => {
    const { getByText } = renderWithProviders(<AuthSection />);

    const signUpText: HTMLElement = getByText(signupHeading);

    expect(signUpText).toBeInTheDocument();
    expect(screen.getByRole('form')).toBeInTheDocument();
  });
  test('renders AuthForm, and don`t render Notification component', () => {
    renderWithProviders(<AuthSection />);

    expect(screen.getByText(signupHeading)).toBeVisible();
    expect(screen.getByText(successTitleText)).not.toBeVisible();
  });

  test('renders all social links', () => {
    renderWithProviders(<AuthSection />);

    socialLinks.forEach(({ title }: SocialLink) => {
      expect(screen.getByText(i18n.t(title))).toBeInTheDocument();
    });
  });
  test('renders all social links with fallback text if translation is missing', () => {
    const mockT: jest.SpyInstance<string, Parameters<TFunction>> = jest
      .spyOn(i18n, 't')
      .mockImplementation((key =>
        typeof key === 'string' ? key : key[0] || 'Fallback Text') as typeof i18n.t);

    render(
      <I18nextProvider i18n={i18n}>
        <MockedProvider mocks={[]}>
          <AuthSection />
        </MockedProvider>
      </I18nextProvider>
    );

    socialLinks.forEach(({ title }: SocialLink) => {
      expect(screen.getByText(title)).toBeInTheDocument();
    });

    mockT.mockRestore();
  });
});
