import type { Config } from 'jest';
import nextJest from 'next/jest.js';

const createJestConfig = nextJest({ dir: './' });

/**
 * Test layers are selected through the `TEST_ENV` environment variable so a
 * single Jest config can drive every Jest-based suite:
 *
 * - `client`      (default) — component tests (jsdom) + pure unit tests.
 * - `server`               — Apollo server tests (Node) + pure unit tests.
 * - `integration`          — the cross-module / API-boundary layer that lives
 *                            in `tests/integration/**`.
 * - `contract`             — the mock-vs-contract parity layer in
 *                            `tests/contract/**` (#350).
 *
 * The integration layer is intentionally isolated from the unit globs: it is
 * the "missing middle" between unit and e2e and must not silently absorb unit
 * tests dropped into a new folder.
 */
const TEST_ENV = process.env.TEST_ENV ?? 'client';

const UNIT_GLOB = '<rootDir>/src/test/unit/**/*.test.ts';
const INTEGRATION_GLOB = '<rootDir>/tests/integration/**/*.integration.test.{ts,tsx}';

const EDGE_GLOB = '<rootDir>/src/test/edge/**/*.test.ts';

const CONTRACT_GLOB = '<rootDir>/tests/contract/**/*.contract.test.ts';

const testMatchByEnv: Record<string, string[]> = {
  server: ['<rootDir>/src/test/apollo-server**/*.test.ts', UNIT_GLOB],
  integration: [INTEGRATION_GLOB],
  client: ['<rootDir>/src/test/testing-library**/*.test.tsx', UNIT_GLOB],
  edge: [EDGE_GLOB],
  contract: [CONTRACT_GLOB],
};

// Fail fast on an unrecognised TEST_ENV (e.g. a typo in a CI job) instead of
// silently falling back to the client layer and running the wrong suite. Guard
// on an own key so inherited names like `constructor`/`toString` don't resolve
// to Object.prototype members; the value-based check also narrows the lookup to
// a definite `string[]` under `noUncheckedIndexedAccess`.
const resolvedTestMatch: string[] | undefined = Object.hasOwn(testMatchByEnv, TEST_ENV)
  ? testMatchByEnv[TEST_ENV]
  : undefined;
if (resolvedTestMatch === undefined) {
  const supported = Object.keys(testMatchByEnv).join(', ');
  throw new Error(`Unsupported TEST_ENV: "${TEST_ENV}". Expected one of: ${supported}.`);
}

const isIntegration = TEST_ENV === 'integration';
const isServer = TEST_ENV === 'server';
const isEdge = TEST_ENV === 'edge';
const isClient = TEST_ENV === 'client';
const isContract = TEST_ENV === 'contract';

// jsdom lacks the Fetch API; the integration layer drives the real Apollo
// HttpLink, so it runs in a jsdom variant that injects Node's fetch globals.
// Node-environment integration files opt out via an `@jest-environment node`
// docblock.
const INTEGRATION_ENVIRONMENT = '<rootDir>/tests/integration/jsdom-fetch.environment.js';

// The integration layer mirrors CRM: it collects coverage across the whole
// product source and enforces a global 100% threshold, so the integration
// suite alone must exercise every shipped module. Client/server runs keep their
// existing (default-scope) coverage behaviour untouched.
const INTEGRATION_COVERAGE_FROM = [
  '<rootDir>/src/**/*.{ts,tsx}',
  '!<rootDir>/src/**/types/**',
  '!<rootDir>/src/**/types.ts',
  '!<rootDir>/src/**/theme.ts',
  '!<rootDir>/src/**/styles/**',
  '!<rootDir>/src/**/*.d.ts',
  '!<rootDir>/src/**/*.stories.{ts,tsx}',
  '!<rootDir>/src/**/*.test.{ts,tsx}',
  '!<rootDir>/src/**/__mocks__/**',
  '!<rootDir>/src/**/__fixtures__/**',
  '!<rootDir>/src/test/**',
];

const INTEGRATION_COVERAGE_THRESHOLD = {
  global: { branches: 100, functions: 100, lines: 100, statements: 100 },
};

// The `edge` layer covers the deployed runtime scripts that ship outside the Next.js
// bundle and are therefore invisible to every other coverage scope:
//
// - `scripts/cloudfront_routing.js` — the CloudFront Functions viewer-request handler
//   fronting every production request; the repo's most-fixed file (7 fix commits / 4
//   production incidents) yet historically at zero coverage (issue #349).
// - `scripts/cloudfront_security_headers.js` — the CloudFront Functions viewer-response
//   handler that attaches the security-header policy to every production response
//   (issue #377).
// - `public/sw.js` — the offline-shell service worker (issue #338). It is copied verbatim
//   into the export, so it is neither imported by `src/` nor collected by the integration
//   scope, and would otherwise ship with exactly the zero coverage #349 closed.
//
// Every spec loads the byte-identical shipped file via `node:vm` with its real path as the
// vm `filename`, so the v8 provider attributes the executed code back to the source file.
// This layer is isolated from client/server/integration so it enforces 100% on exactly
// these scripts without touching their coverage reports.
const EDGE_COVERAGE_FROM = [
  '<rootDir>/scripts/cloudfront_routing.js',
  '<rootDir>/scripts/cloudfront_security_headers.js',
  '<rootDir>/public/sw.js',
];

const EDGE_COVERAGE_THRESHOLD = {
  global: { branches: 100, functions: 100, lines: 100, statements: 100 },
};

// Bind the client (jsdom) and server (node) suites to a coverage floor (#351). Before
// this, only the integration and edge layers had a threshold, so the bulk of the test
// estate could lose tests or gain untested code indefinitely with no CI signal — coverage
// could only ratchet down invisibly. These floors sit below the measured baseline
// (client ~99% lines / ~94% branches, server ~93% lines / 60% branches over the small
// apollo-server surface) with headroom for line-attribution variance; they are a ratchet
// against erosion, not an aspirational target. Never lower them; raise them as coverage
// improves.
const CLIENT_COVERAGE_THRESHOLD = {
  global: { branches: 92, functions: 95, lines: 97, statements: 97 },
  // `scripts/verifyUiToolkit.mjs` is the dependency's only integrity signal, and
  // the global floor above could not fail on it: one uncovered module barely
  // moves a repo-wide percentage. A path-keyed group holds it to 100% on its
  // own. Jest resolves a threshold key with `path.resolve()` and does NOT
  // interpolate `<rootDir>`, so this stays a plain relative path; an unmatched
  // key is itself an error ("Coverage data for … was not found"), which is what
  // makes the criterion fail in both directions — an uncovered branch AND a run
  // that never loads the module at all.
  './scripts/verifyUiToolkit.mjs': { branches: 100, functions: 100, lines: 100, statements: 100 },
  // The static-server configuration generator and the served-root builder (S19.3) decide
  // what the production origin serves and what it keeps for rollback, so each is held to
  // 100% on its own by the same path-keyed mechanism. Both are loaded by their unit specs
  // under src/test/unit/serving, which run in this client suite (UNIT_GLOB), so the v8
  // provider collects them without any `collectCoverageFrom`. The B2 assertion of
  // scripts/ci/lint-prod-guardrails.mjs fails when either key is dropped or lowered.
  './scripts/ci/serving-config.mjs': { branches: 100, functions: 100, lines: 100, statements: 100 },
  './scripts/ci/served-root.mjs': { branches: 100, functions: 100, lines: 100, statements: 100 },
};

const SERVER_COVERAGE_THRESHOLD = {
  global: { branches: 55, functions: 70, lines: 90, statements: 90 },
};

// The `contract` layer (#350) boots the Mockoon mock the e2e suite runs against
// and holds every response against the committed user-service OpenAPI document.
// Its subject is an HTTP mock's runtime behaviour, not repo source: it imports
// nothing from `src/` except the swagger e2e fixtures it validates, so it is
// isolated from the other layers exactly as `edge` is — a coverage threshold
// here would measure the wrong thing, and folding it into `integration` would
// dilute that layer's "exercise every shipped module" charter. The harness
// itself is proven live by `parity-detects-drift.contract.test.ts`, which seeds
// real defects into the mock data and asserts the gate turns red.

const config: Config = {
  clearMocks: true,
  // Generate the gitignored pages/i18n/localization.json (#328) before
  // jest.setup.ts imports the i18n stack that requires it.
  globalSetup: '<rootDir>/jest.global-setup.js',
  collectCoverage: true,
  // Every layer writes to its own directory, named for the layer (#335). Before that,
  // only `edge` and `contract` were separated and client, server and integration all
  // wrote to `coverage/`: `make test-unit-all` runs client -> server -> edge in sequence,
  // so the server run overwrote the client run's `lcov.info` and the report Codecov
  // received was the small apollo-server surface presented as the whole project. Naming
  // the directory after the layer keeps the narrowly-scoped `edge` and `contract` reports
  // where they already were (`coverage/edge`, `coverage/contract`) and gives every other
  // layer the same isolation, so Codecov can carry each layer as its own flag.
  coverageDirectory: `coverage/${TEST_ENV}`,
  // The integration layer uses the `babel` coverage provider so coverage is
  // instrumented on the same babel-jest-transformed output the tests run
  // against; this keeps the strict 100% threshold measured against the exact
  // executed code. `v8` instruments native output and remaps via source maps,
  // which can shift branch/line attribution and destabilise the 100% gate.
  coverageProvider: isIntegration ? 'babel' : 'v8',
  ...(isIntegration
    ? {
        collectCoverageFrom: INTEGRATION_COVERAGE_FROM,
        coverageThreshold: INTEGRATION_COVERAGE_THRESHOLD,
      }
    : {}),
  ...(isEdge
    ? {
        collectCoverageFrom: EDGE_COVERAGE_FROM,
        coverageThreshold: EDGE_COVERAGE_THRESHOLD,
      }
    : {}),
  // Client/server keep their default (imported-file) coverage scope; only the enforcement
  // floor is added here (#351). Coverage is already collected globally, so this is zero
  // added CI cost.
  ...(isClient ? { coverageThreshold: CLIENT_COVERAGE_THRESHOLD } : {}),
  ...(isServer ? { coverageThreshold: SERVER_COVERAGE_THRESHOLD } : {}),
  testMatch: resolvedTestMatch,
  // The Apollo mock under `docker/apollo-server` is compiled by
  // `tsconfig.server.json` with `moduleResolution: NodeNext`, where a relative
  // import MUST carry the emitted `.js` extension. Jest's resolver does not
  // perform that `.js` -> `.ts` substitution, so map it here; without this the
  // server suite cannot import the real modules and would be reduced to testing
  // hand-written doubles again (#381). Requests that genuinely point at a `.js`
  // file still resolve to it — `.js` leads `moduleFileExtensions`.
  moduleNameMapper: {
    '^(\\.{1,2}/.*)\\.js$': '$1',
    // `@vilnacrm/ui-toolkit` is ESM-only: its `exports` map declares an `import`
    // condition and no `require` one, so Jest's CJS resolver cannot find it at
    // all. Point the specifiers straight at the built files and let
    // `transformIgnorePatterns` below hand the ESM to babel-jest.
    //
    // The order matters: `moduleNameMapper` takes the first pattern that
    // matches, so the stylesheet has to be listed before the component-subpath
    // rule that would otherwise claim it and resolve it to a non-existent
    // `styles.css.mjs`.
    '^@vilnacrm/ui-toolkit/styles\\.css$':
      '<rootDir>/node_modules/@vilnacrm/ui-toolkit/build/index.css',
    '^@vilnacrm/ui-toolkit/([^.]+)$': '<rootDir>/node_modules/@vilnacrm/ui-toolkit/build/$1.mjs',
    '^@vilnacrm/ui-toolkit$': '<rootDir>/node_modules/@vilnacrm/ui-toolkit/build/index.mjs',
  },
  testPathIgnorePatterns: [
    '/node_modules/',
    '/.next/',
    '<rootDir>/src/test/testing-library/.*\\/utils\\.tsx$',
  ],
  preset: 'ts-jest',
  testEnvironment:
    isServer || isEdge || isContract ? 'node' : isIntegration ? INTEGRATION_ENVIRONMENT : 'jsdom',
  transform: {
    '^.+\\.(js|jsx|mjs|cjs|ts|tsx)$': [
      'babel-jest',
      { configFile: '<rootDir>/babel-jest.config.js' },
    ],
    // `next/jest` mocks images and stylesheets but not fonts, so a `.woff2`
    // imported for its URL arrives as binary and fails to parse. See the
    // transform for why it echoes the filename instead of one shared stub.
    '^.+\\.woff2$': '<rootDir>/config/jest/fontAssetTransform.js',
  },
  // For the integration layer, the graphql-endpoint override in
  // tests/integration/setup.ts must run BEFORE jest.setup.ts: the latter boots
  // i18n, which loads src/config/env.ts, which validates and freezes
  // NEXT_PUBLIC_GRAPHQL_API_URL once. Setting it first makes the real Apollo
  // transport use the deterministic INTEGRATION_GRAPHQL_URL (#328).
  setupFilesAfterEnv: isIntegration
    ? ['<rootDir>/tests/integration/setup.ts', '<rootDir>/jest.setup.ts']
    : ['<rootDir>/jest.setup.ts'],
  modulePathIgnorePatterns: ['<rootDir>/.stryker-tmp/'],
};

// Use async config to properly merge transformIgnorePatterns
export default async () => {
  const nextJestConfig = await createJestConfig(config)();
  return {
    ...nextJestConfig,
    transformIgnorePatterns: [
      // Allow transforming these ESM-only packages from the hoisted node_modules.
      // `lowlight` 3 and its `devlop` dependency back the /swagger highlighter
      // shim (src/features/swagger/helpers/lowlight-compat.ts, issue #379).
      '/node_modules/(?!(uuid|@faker-js/faker|@vilnacrm/ui-toolkit|lowlight|devlop)/)',
    ],
  };
};
