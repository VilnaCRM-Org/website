import { ApolloProvider } from '@apollo/client/react';
import { ThemeProvider } from '@mui/material/styles';
import { GoogleAnalytics } from '@next/third-parties/google';
import * as Sentry from '@sentry/react';
import type { NextWebVitalsMetric } from 'next/app';
import dynamic from 'next/dynamic';
import React, { ComponentType, useEffect } from 'react';
import { I18nextProvider } from 'react-i18next';

import { theme } from '@/components/app-theme';
import ErrorFallback from '@/components/error-fallback';
import HeaderPlaceholder from '@/components/header-placeholder';
import Layout from '@/components/layout';
import { APP_ENVIRONMENT, APP_VERSION } from '@/config/app-version';
import { readRuntimeConfig } from '@/config/runtime/source';
import type { RuntimeConfig } from '@/config/runtime/types';
import { RouteI18n, useRouteI18n } from '@/hooks/use-route-i18n';
import { startFlags } from '@/lib/flags/flags';
import { initServiceWorker } from '@/lib/pwa/register-service-worker';
import { scrubBreadcrumb } from '@/lib/telemetry/scrub-breadcrumb';
import { scrubEvent } from '@/lib/telemetry/scrub-event';
import {
  configForVisit,
  isSyntheticVisit,
  sentryTagsForVisit,
} from '@/lib/telemetry/synthetic-visit';
import { resolveTracesSampleRate } from '@/lib/telemetry/traces-sample-rate';
import { handleWebVitalsMetric } from '@/lib/web-vitals/report-web-vitals';

import 'swagger-ui-react/swagger-ui.css';

import '../styles/global.css';

import '../src/features/swagger/components/api-documentation/styles.scss';

import '../i18n';
import client from '../src/features/landing/api/graphql/apollo';

const DynamicHeader: ComponentType = dynamic(() => import('@/features/landing/components/header'), {
  ssr: false,
  loading: () => <HeaderPlaceholder />,
});

const renderErrorFallback: Sentry.FallbackRender = ({ resetError }) => (
  <ErrorFallback onRetry={resetError} />
);

const SKIP_TARGET_ID: string = 'skip-target';
const ERROR_FALLBACK_ID: string = 'app-error-fallback';

const focusRecoveredOrRetryTarget = (): void => {
  const fallback = document.getElementById(ERROR_FALLBACK_ID);
  const retryButton = fallback?.querySelector('button') ?? null;
  (retryButton ?? document.getElementById(SKIP_TARGET_ID))?.focus();
};

const focusPageStart: NonNullable<Sentry.ErrorBoundaryProps['onReset']> = () => {
  queueMicrotask(focusRecoveredOrRetryTarget);
};

const tagRenderCrash: NonNullable<Sentry.ErrorBoundaryProps['beforeCapture']> = scope => {
  scope.setTags({ feature: 'app', action: 'render-crash' });
};

const syntheticVisit: boolean = isSyntheticVisit();
const runtimeConfig: RuntimeConfig = configForVisit(readRuntimeConfig(), syntheticVisit);

Sentry.init({
  dsn: runtimeConfig.sentryDsn,
  enabled: Boolean(runtimeConfig.sentryDsn),
  sendDefaultPii: false,
  integrations: [
    Sentry.browserTracingIntegration(),
    Sentry.replayIntegration({ maskAllInputs: true, maskAllText: true, blockAllMedia: true }),
  ],
  tracePropagationTargets: [...runtimeConfig.tracePropagationTargets],
  tracesSampleRate: resolveTracesSampleRate(runtimeConfig.sentryTracesSampleRate, APP_ENVIRONMENT),
  replaysSessionSampleRate: 0.1,
  replaysOnErrorSampleRate: 1.0,
  release: APP_VERSION,
  environment: APP_ENVIRONMENT,
  initialScope: { tags: sentryTagsForVisit(syntheticVisit) },
  beforeSend: scrubEvent,
  beforeBreadcrumb: scrubBreadcrumb,
});

function MyApp({ Component }: { Component: React.ComponentType }): React.ReactElement {
  const { locale, instance }: RouteI18n = useRouteI18n();

  useEffect(() => {
    initServiceWorker();
  }, []);

  useEffect(() => {
    startFlags(runtimeConfig.flagsUrl);
  }, []);

  return (
    <I18nextProvider key={locale} i18n={instance}>
      <ThemeProvider theme={theme}>
        <ApolloProvider client={client}>
          <main className="app-typeface">
            <Layout header={<DynamicHeader />}>
              <Sentry.ErrorBoundary
                fallback={renderErrorFallback}
                beforeCapture={tagRenderCrash}
                onReset={focusPageStart}
              >
                <Component />
              </Sentry.ErrorBoundary>
            </Layout>
            {runtimeConfig.analyticsId ? (
              <GoogleAnalytics gaId={runtimeConfig.analyticsId} />
            ) : null}
          </main>
        </ApolloProvider>
      </ThemeProvider>
    </I18nextProvider>
  );
}

export function reportWebVitals(metric: NextWebVitalsMetric): void {
  handleWebVitalsMetric(metric);
}

export default MyApp;
