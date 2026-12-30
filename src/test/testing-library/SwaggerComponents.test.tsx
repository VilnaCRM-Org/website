import { fireEvent, render, screen } from '@testing-library/react';
import userEvent, { UserEvent } from '@testing-library/user-event';
import { t } from 'i18next';
import React from 'react';

import { expectNoA11yViolations } from '@/test/a11y/expect-no-a11y-violations';

import ApiDocumentation from '../../features/swagger/components/api-documentation';
import Loading from '../../features/swagger/components/loading/loading';
import Navigation from '../../features/swagger/components/navigation/navigation';
import Swagger from '../../features/swagger/components/swagger/swagger';
import useSwagger from '../../features/swagger/hooks/useSwagger';

const backToTheHome: string = t('navigation.navigate_to_home_page');
const loadingText: string = t('api_documentation.loading');
const loadedText: string = t('api_documentation.loaded');
const errorText: string = t('api_documentation.error.message');
const retryText: string = t('api_documentation.error.retry');

describe('Swagger Navigation', () => {
  it('renders the back control as a link to the landing, named by its visible text', () => {
    const { container } = render(<Navigation />);

    const link: HTMLElement = screen.getByRole('link', { name: backToTheHome });
    expect(link).toHaveAttribute('href', '/');
    expect(link).toHaveTextContent(backToTheHome);
    // A landmark inside a link is invalid, and one link is not a navigation block.
    expect(screen.queryByRole('navigation')).not.toBeInTheDocument();
    // The arrow is decorative: a named icon would prefix the link's name.
    expect(container.querySelector('img')).toHaveAttribute('alt', '');
    expect(screen.queryByRole('img')).not.toBeInTheDocument();
  });

  it('is reachable and operable from the keyboard', async () => {
    render(<Navigation />);
    const user: UserEvent = userEvent.setup();

    await user.tab();

    expect(screen.getByRole('link', { name: backToTheHome })).toHaveFocus();
  });

  it('has no accessibility violations', async () => {
    const { container } = render(<Navigation />);

    await expectNoA11yViolations(container);
  });
});

jest.mock('../../features/swagger/hooks/useSwagger');

const mockSwaggerUi: { renders: boolean; props: Record<string, unknown>[] } = {
  renders: true,
  props: [],
};

jest.mock('swagger-ui-react', () => {
  function SwaggerUI(props: Record<string, unknown>): React.ReactElement | null {
    mockSwaggerUi.props.push(props);
    return mockSwaggerUi.renders ? <div className="swagger-ui">SwaggerUI rendered</div> : null;
  }

  return { __esModule: true, default: SwaggerUI };
});

type HookState = ReturnType<typeof useSwagger>;

function hookState(overrides: Partial<HookState> = {}): HookState {
  return { error: null, swaggerContent: null, loading: true, retry: jest.fn(), ...overrides };
}

describe('Loading', () => {
  it('names the loading state through a status region, not an unnamed progressbar', async () => {
    const { container } = render(<Loading />);

    expect(screen.getByRole('status')).toHaveTextContent(loadingText);
    expect(screen.queryByRole('progressbar')).not.toBeInTheDocument();
    await expectNoA11yViolations(container);
  });
});

describe('ApiDocumentation', () => {
  const mockUseSwagger: jest.MockedFunction<typeof useSwagger> = jest.mocked(useSwagger);

  beforeEach(() => {
    mockUseSwagger.mockReset();
  });

  it('shows the loading status while the schema is fetched', async () => {
    mockUseSwagger.mockReturnValue(hookState());

    const { container } = render(<ApiDocumentation />);

    expect(screen.getByText(loadingText)).toBeInTheDocument();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(screen.queryByText(/SwaggerUI rendered/i)).not.toBeInTheDocument();
    await expectNoA11yViolations(container);
  });

  it('renders a localized alert and a retry button when the fetch fails', async () => {
    const retry: jest.Mock = jest.fn();
    mockUseSwagger.mockReturnValue(
      hookState({ error: new Error('Failed to fetch'), loading: false, retry })
    );

    const { container } = render(<ApiDocumentation />);

    expect(screen.getByRole('alert')).toHaveTextContent(errorText);
    // The raw error is not user copy and must never be echoed (#339).
    expect(screen.queryByText(/Failed to fetch/)).not.toBeInTheDocument();
    expect(screen.queryByText(/Error loading API documentation/)).not.toBeInTheDocument();
    const retryButton: HTMLElement = screen.getByRole('button', { name: retryText });
    expect(retryButton).toHaveAccessibleDescription(errorText);
    expect(retryButton).not.toHaveFocus();

    fireEvent.click(retryButton);

    expect(retry).toHaveBeenCalledTimes(1);
    await expectNoA11yViolations(container);
  });

  it('focuses the retry button when a retry fails again, never on the first failure', () => {
    const failed: HookState = hookState({ error: new Error('Failed to fetch'), loading: false });
    mockUseSwagger.mockReturnValue(failed);
    const { rerender } = render(<ApiDocumentation />);
    expect(screen.getByRole('button', { name: retryText })).not.toHaveFocus();

    fireEvent.click(screen.getByRole('button', { name: retryText }));
    mockUseSwagger.mockReturnValue(hookState());
    rerender(<ApiDocumentation />);
    expect(screen.queryByRole('button', { name: retryText })).not.toBeInTheDocument();

    mockUseSwagger.mockReturnValue(failed);
    rerender(<ApiDocumentation />);

    expect(screen.getByRole('button', { name: retryText })).toHaveFocus();
  });

  describe('Try it out', () => {
    const content: HookState['swaggerContent'] = {
      openapi: '3.0.0',
      info: { title: 'Test API', version: '1.0.0' },
    };

    function setSwitches(switches: Record<string, unknown>): void {
      const block: HTMLScriptElement = document.createElement('script');
      block.type = 'application/json';
      block.id = 'runtime-config';
      block.textContent = JSON.stringify({
        graphqlApiUrl: 'https://api.example.com/graphql',
        sentryDsn: '',
        sentryTracesSampleRate: '',
        analyticsId: '',
        tracePropagationTargets: [],
        ...switches,
      });
      document.head.append(block);
    }

    type HidingPlugin = {
      wrapComponents: { authorizeBtn: () => () => null; authorizeOperationBtn: () => () => null };
    };

    function hidingPlugin(): HidingPlugin | undefined {
      const lastProps = mockSwaggerUi.props[mockSwaggerUi.props.length - 1];
      const plugins = (lastProps?.plugins ?? []) as HidingPlugin[];
      return plugins.find(plugin => plugin.wrapComponents?.authorizeBtn);
    }

    it('hides the Authorize buttons by default', () => {
      mockUseSwagger.mockReturnValue(hookState({ swaggerContent: content, loading: false }));

      render(<ApiDocumentation />);

      const plugin = hidingPlugin();
      expect(plugin?.wrapComponents.authorizeBtn()()).toBeNull();
      expect(plugin?.wrapComponents.authorizeOperationBtn()()).toBeNull();
    });

    it('keeps the Authorize buttons when requests are switched on', () => {
      setSwitches({ swaggerRequestsEnabled: true });
      mockUseSwagger.mockReturnValue(hookState({ swaggerContent: content, loading: false }));

      render(<ApiDocumentation />);

      expect(hidingPlugin()).toBeUndefined();
    });

    function lastSubmitMethods(): unknown {
      return mockSwaggerUi.props[mockSwaggerUi.props.length - 1]?.supportedSubmitMethods;
    }

    afterEach(() => {
      document.getElementById('runtime-config')?.remove();
    });

    it.each([
      ['no switch', {}],
      ['only sign-up open', { signUpEnabled: true }],
      ['the string "true"', { swaggerRequestsEnabled: 'true' }],
    ])('offers no request and no Authorize button with %s', (_label, switches) => {
      setSwitches(switches);
      mockUseSwagger.mockReturnValue(hookState({ swaggerContent: content, loading: false }));

      render(<ApiDocumentation />);

      expect(lastSubmitMethods()).toEqual([]);
      expect(hidingPlugin()).toBeDefined();
    });

    it('offers requests when they are switched on', () => {
      setSwitches({ swaggerRequestsEnabled: true });
      mockUseSwagger.mockReturnValue(hookState({ swaggerContent: content, loading: false }));

      render(<ApiDocumentation />);

      expect(lastSubmitMethods()).toEqual(expect.arrayContaining(['get', 'post']));
    });
  });

  it('renders SwaggerUI and announces completion when swaggerContent is available', async () => {
    mockUseSwagger.mockReturnValue(
      hookState({
        swaggerContent: { openapi: '3.0.0', info: { title: 'Test API', version: '1.0.0' } },
        loading: false,
      })
    );

    const { container } = render(<ApiDocumentation />);

    expect(screen.getByText(/SwaggerUI rendered/i)).toBeInTheDocument();
    expect(screen.getByRole('status')).toHaveTextContent(loadedText);
    expect(screen.queryByText(loadingText)).not.toBeInTheDocument();
    await expectNoA11yViolations(container);
  });

  it('asks Swagger UI not to render the Schemas section', () => {
    mockUseSwagger.mockReturnValue(
      hookState({ swaggerContent: { openapi: '3.1.0' }, loading: false })
    );

    render(<ApiDocumentation />);

    expect(mockSwaggerUi.props.at(-1)).toMatchObject({ defaultModelsExpandDepth: -1 });
  });
});

describe('Swagger layout stability (#493, #446)', () => {
  const mockUseSwagger: jest.MockedFunction<typeof useSwagger> = jest.mocked(useSwagger);
  const loaded: HookState = hookState({
    swaggerContent: { openapi: '3.0.0', info: { title: 'Test API', version: '1.0.0' } },
    loading: false,
  });

  beforeEach(() => {
    mockUseSwagger.mockReset();
    mockSwaggerUi.renders = true;
  });

  it('reserves a viewport in the loading status region and anchors the spinner to it', () => {
    render(<Loading />);

    expect(screen.getByRole('status')).toHaveStyle({ minHeight: '100vh', position: 'relative' });
  });

  it.each([
    ['loading', hookState()],
    ['failed', hookState({ error: new Error('Failed to fetch'), loading: false })],
  ])('keeps the viewport reserved while the documentation is %s', (_, state: HookState) => {
    mockUseSwagger.mockReturnValue(state);

    const { container } = render(<ApiDocumentation />);

    expect(container.firstElementChild).toHaveStyle({ minHeight: '100vh' });
  });

  it('keeps the viewport reserved while swagger-ui-react has mounted but renders nothing', () => {
    mockSwaggerUi.renders = false;
    mockUseSwagger.mockReturnValue(loaded);

    const { container } = render(<ApiDocumentation />);

    expect(screen.queryByText(loadingText)).not.toBeInTheDocument();
    expect(screen.queryByText(/SwaggerUI rendered/i)).not.toBeInTheDocument();
    expect(container.firstElementChild).toHaveStyle({ minHeight: '100vh' });
  });

  it('releases the reservation once Swagger UI has rendered, so the page keeps its height', () => {
    mockUseSwagger.mockReturnValue(loaded);

    const { container } = render(<ApiDocumentation />);

    expect(screen.getByText(/SwaggerUI rendered/i)).toBeInTheDocument();
    expect(container.firstElementChild).not.toHaveStyle({ minHeight: '100vh' });
  });

  it('keeps the same completion status element from the loading state to the loaded one', () => {
    mockUseSwagger.mockReturnValue(hookState());
    const { rerender } = render(<ApiDocumentation />);
    const [completion] = screen.getAllByRole('status');
    expect(completion).toBeEmptyDOMElement();

    mockUseSwagger.mockReturnValue(loaded);
    rerender(<ApiDocumentation />);

    expect(screen.getByRole('status')).toBe(completion);
    expect(completion).toHaveTextContent(loadedText);
  });

  it('renders the back link and loading status before the chunk resolves', async () => {
    mockUseSwagger.mockReturnValue(loaded);

    const { container } = render(<Swagger />);

    expect(screen.getByRole('link', { name: backToTheHome })).toBeInTheDocument();
    expect(screen.getByRole('status')).toHaveTextContent(loadingText);
    expect(screen.queryByText(/SwaggerUI rendered/i)).not.toBeInTheDocument();
    expect(container.firstElementChild).not.toHaveStyle({ minHeight: '100vh' });

    expect(await screen.findByText(/SwaggerUI rendered/i)).toBeInTheDocument();
    expect(screen.queryByText(loadingText)).not.toBeInTheDocument();
    expect(
      screen
        .getByRole('link', { name: backToTheHome })
        .compareDocumentPosition(screen.getByText(/SwaggerUI rendered/i))
    ).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
    await expectNoA11yViolations(container);
  });
});
