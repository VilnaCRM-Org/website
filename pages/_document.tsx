import { Html, Head, Main, NextScript, DocumentProps } from 'next/document';
import Script from 'next/script';

import { getNodeEnv, getRuntimeEnv } from '@/config/env';
import { GOLOS_PRELOAD_HREFS } from '@/config/Fonts/preload';
import { resolveRouteLocale } from '@/config/locales';
import {
  RUNTIME_CONFIG_ELEMENT_ID,
  RUNTIME_CONFIG_SCRIPT_SRC,
  SIGN_UP_SWITCH_SCRIPT_SRC,
} from '@/config/runtime/constants';
import { resolveDocumentRuntimeConfig } from '@/config/runtime/document-runtime-config';
import { serializeRuntimeConfig } from '@/config/runtime/serialize';

export default function Document({ __NEXT_DATA__ }: DocumentProps): React.ReactElement {
  return (
    <Html lang={resolveRouteLocale(__NEXT_DATA__.page)} dir="ltr">
      <Head>
        <meta charSet="utf-8" />
        <Script type="application/json" id={RUNTIME_CONFIG_ELEMENT_ID} strategy="beforeInteractive">
          {serializeRuntimeConfig(resolveDocumentRuntimeConfig(getNodeEnv(), getRuntimeEnv()))}
        </Script>
        <Script src={RUNTIME_CONFIG_SCRIPT_SRC} strategy="beforeInteractive" />
        <Script src={SIGN_UP_SWITCH_SCRIPT_SRC} strategy="beforeInteractive" />
        {GOLOS_PRELOAD_HREFS.map(href => (
          <link
            key={href}
            rel="preload"
            href={href}
            as="font"
            type="font/woff2"
            crossOrigin="anonymous"
          />
        ))}
        <meta name="apple-mobile-web-app-title" content="VilnaCRM" />
        <meta name="application-name" content="VilnaCRM" />
        <meta name="theme-color" content="#ffffff" />
        <meta name="msapplication-config" content="/layout/favicon/browserconfig.xml" />

        <link rel="icon" type="image/svg+xml" sizes="16x16" href="/layout/favicon/16x16.svg" />
        <link rel="icon" type="image/svg+xml" sizes="32x32" href="/layout/favicon/32x32.svg" />
        <link rel="icon" type="image/svg+xml" sizes="64x64" href="/layout/favicon/64x64.svg" />
        <link rel="icon" type="image/svg+xml" sizes="96x96" href="/layout/favicon/96x96.svg" />
        <link rel="icon" type="image/svg+xml" sizes="128x128" href="/layout/favicon/128x128.svg" />
        <link rel="icon" type="image/svg+xml" sizes="256x256" href="/layout/favicon/256x256.svg" />
        <link rel="icon" type="image/svg+xml" sizes="512x512" href="/layout/favicon/512x512.svg" />
        <link
          rel="icon"
          type="image/svg+xml"
          sizes="1024x1024"
          href="/layout/favicon/1024x1024.svg"
        />

        <link rel="shortcut icon" type="image/svg+xml" href="/layout/favicon/32x32.svg" />

        <link rel="apple-touch-icon" sizes="180x180" href="/layout/favicon/apple-touch-icon.png" />
        <link rel="mask-icon" href="/layout/favicon/safari-pinned-tab.svg" color="#ffffff" />

        <link rel="icon" type="image/x-icon" sizes="any" href="/layout/favicon/favicon.ico" />
        <link rel="icon" type="image/svg+xml" href="/layout/favicon/favicon.svg" />
        <link rel="icon" type="image/png" href="/layout/favicon/favicon-96x96.png" sizes="96x96" />

        <link
          rel="manifest"
          type="application/manifest+json"
          href="/layout/favicon/site.webmanifest"
        />
      </Head>
      <body>
        <Main />
        <NextScript />
      </body>
    </Html>
  );
}
