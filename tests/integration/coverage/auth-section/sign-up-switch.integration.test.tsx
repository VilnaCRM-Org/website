/**
 * Integration coverage: the sign-up switch in its closed state.
 *
 * The integration setup opens sign-up, so the closed branches of the landing section and of
 * `/swagger`, which has its own switch, run here, through the real runtime-config reader.
 * `swagger-ui-react` is a light stub that renders what the hiding plugin leaves of the Authorize
 * buttons.
 */
import { render, screen } from '@testing-library/react';
import { t } from 'i18next';
import React from 'react';
import { renderToString } from 'react-dom/server';

import { RUNTIME_CONFIG_ELEMENT_ID, SIGN_UP_SWITCH_SCRIPT_SRC } from '@/config/runtime/constants';
import { readRuntimeConfig } from '@/config/runtime/source';

import authSection from '../../../../src/features/landing/components/auth-section';
import ApiDocumentation from '../../../../src/features/swagger/components/api-documentation';
import useSwagger from '../../../../src/features/swagger/hooks/useSwagger';

interface SwaggerUiProps {
  plugins: { wrapComponents?: Record<string, () => () => React.ReactNode> }[];
  supportedSubmitMethods: string[];
}

jest.mock('../../../../src/features/swagger/hooks/useSwagger');

jest.mock('swagger-ui-react', () => ({
  __esModule: true,
  default: function SwaggerUI({
    plugins,
    supportedSubmitMethods,
  }: SwaggerUiProps): React.ReactElement {
    const hide = plugins.map(plugin => plugin.wrapComponents?.authorizeBtn).find(Boolean);
    const authorize = hide ? hide()() : 'Authorize';
    return <div role="figure">{[authorize, ...supportedSubmitMethods].join(' ')}</div>;
  },
}));

const AuthSection: React.ComponentType = authSection;

function configBlock(): HTMLElement {
  return document.getElementById(RUNTIME_CONFIG_ELEMENT_ID) as HTMLElement;
}

const openConfig: string = configBlock().textContent ?? '';

function closeSignUp(): void {
  configBlock().textContent = JSON.stringify({ ...readRuntimeConfig(), signUpEnabled: false });
}

function stopSwaggerRequests(): void {
  configBlock().textContent = JSON.stringify({
    ...readRuntimeConfig(),
    swaggerRequestsEnabled: false,
  });
}

afterEach(() => {
  configBlock().textContent = openConfig;
});

describe('integration: sign-up closed', () => {
  it('shows the notice in place of the form', () => {
    closeSignUp();

    render(<AuthSection />);

    const heading = screen.getByRole('heading', { level: 2, name: t('sign_up.closed.heading') });
    expect(heading).toHaveAttribute('id', 'signUp');
    expect(screen.getByText(t('sign_up.closed.text'))).toBeVisible();
    expect(screen.queryByRole('form')).not.toBeInTheDocument();
  });

  it('exports the notice even when sign-up is open', () => {
    const html: string = renderToString(<AuthSection />);

    expect(html).toContain(t('sign_up.closed.heading'));
    expect(html).not.toContain('<form');
  });

  it.each([
    ['offers no request and no Authorize button by default', stopSwaggerRequests, /^$/],
    ['offers both when requests are on', closeSignUp, /^Authorize get put post/],
  ])('/swagger %s', (_label, arrange, expected) => {
    arrange();
    jest.mocked(useSwagger).mockReturnValue({
      error: null,
      swaggerContent: { openapi: '3.0.0' },
      loading: false,
      retry: jest.fn(),
    });

    render(<ApiDocumentation />);

    expect(screen.getByRole('figure')).toHaveTextContent(new RegExp(expected));
  });

  it('loads the marker script from the public layout directory', () => {
    expect(SIGN_UP_SWITCH_SCRIPT_SRC).toBe('/layout/sign-up-switch.js');
  });
});
