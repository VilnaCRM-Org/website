/**
 * Holds the values of `deploy/chart` to the sources they repeat, without Helm or the library
 * chart (docs/helm-chart.md): the settings pass the site's own schema, the script that
 * `runtime_config_test.yaml` expects from the template gives them to the page, and the route
 * headers equal `config/security-headers.json`.
 */
import fs from 'node:fs';
import path from 'node:path';

import { load } from 'js-yaml';

import { RUNTIME_CONFIG_ELEMENT_ID, RUNTIME_CONFIG_SCRIPT_SRC } from '@/config/runtime/constants';
import { NEUTRAL_RUNTIME_CONFIG } from '@/config/runtime/defaults';
import { validateRuntimeConfig } from '@/config/runtime/schema';
import { serializeRuntimeConfig } from '@/config/runtime/serialize';
import { readRuntimeConfig } from '@/config/runtime/source';
import type { RuntimeConfig } from '@/config/runtime/types';

import launchConfig from '../../e2e/fixtures/launch-runtime-config.json';
import { apiSource, cspCandidate } from '../../e2e/utils/csp';

/**
 * The requests of `/swagger` are no chart value: the gateway accepts none of them from this site,
 * and a page whose config has no such key offers none (docs/runtime-config.md, "Swagger requests").
 */
const NOT_IN_CHART = { swaggerRequestsEnabled: false };

/** The chart offers the flags address, but no environment sets it, so flags are off. */
const UNSET_IN_CHART = { flagsUrl: '' };

/** A page whose config has none of these keys keeps sign-up closed and flags off. */
const OPTIONAL_IN_CHART = ['flagsUrl', 'signUpEnabled'];

const REPO_ROOT: string = path.resolve(__dirname, '..', '..', '..', '..');

interface Header {
  name: string;
  value: string;
}

interface CanaryStep {
  setWeight?: number;
  pause?: { duration?: string };
  analysis?: { templates: { templateName: string }[] };
}

interface ServiceValues {
  analysis?: { enabled: boolean; minRequestRate: number; latencyFloorSeconds: number };
  syntheticLoad?: { enabled?: boolean; continuous?: boolean; paths?: string[] };
  canary: { trafficRouting: { enabled: boolean }; steps: CanaryStep[] };
  configFiles: { mountPath: string }[];
  probes: { readiness: { path: string } };
  httpRoute: { hostnames: string[]; rules: { responseHeaders: { set: Header[] } }[] };
}

function readText(file: string): string {
  return fs.readFileSync(path.join(REPO_ROOT, file), 'utf-8');
}

interface ChartValues {
  runtimeConfig: Omit<RuntimeConfig, keyof typeof NOT_IN_CHART | keyof typeof UNSET_IN_CHART>;
  'vilna-service': ServiceValues;
}

interface ScriptSuite {
  tests: { values?: string[]; asserts: { equal?: { value: { RUNTIME_CONFIG_JS: string } } }[] }[];
}

const readChart = (file: string): ChartValues =>
  load(readText(`deploy/chart/${file}`)) as ChartValues;

const readValues = (file: string): ServiceValues => readChart(file)['vilna-service'];

function expectedScript(environment: string): string {
  const suite = load(readText('deploy/chart/tests/runtime_config_test.yaml')) as ScriptSuite;
  const scripts = suite.tests
    .filter(({ values }) => values?.includes(`../values-${environment}.yaml`))
    .flatMap(({ asserts }) => asserts.flatMap(({ equal }) => (equal ? [equal.value] : [])));
  expect(scripts).toHaveLength(1);
  return scripts[0]?.RUNTIME_CONFIG_JS ?? '';
}

const headerSet = (values: ServiceValues): Record<string, string> =>
  Object.fromEntries(
    values.httpRoute.rules.flatMap(rule =>
      rule.responseHeaders.set.map(({ name, value }) => [name.toLowerCase(), value])
    )
  );

const securityHeaders: Record<string, string> = (
  JSON.parse(readText('config/security-headers.json')) as { headers: Record<string, string> }
).headers;

function installNeutralBlock(): void {
  const block = document.createElement('script');
  block.type = 'application/json';
  block.id = RUNTIME_CONFIG_ELEMENT_ID;
  block.textContent = serializeRuntimeConfig(NEUTRAL_RUNTIME_CONFIG);
  document.head.append(block);
}

function runInPage(source: string): void {
  const script = document.createElement('script');
  script.textContent = source;
  document.head.append(script);
}

afterEach(() => {
  document.head.innerHTML = '';
});

describe('the runtime config of the chart', () => {
  it.each([
    ['prod', 'vilnacrm.com'],
    ['test', 'vilnacrmtest.com'],
  ])('gives the %s pages a valid config for their own zone', (environment, zone) => {
    const { runtimeConfig, 'vilna-service': service } = readChart(`values-${environment}.yaml`);
    installNeutralBlock();
    expect(readRuntimeConfig()).toEqual(NEUTRAL_RUNTIME_CONFIG);

    runInPage(expectedScript(environment));

    expect(runtimeConfig).not.toHaveProperty('flagsUrl');
    const settings: RuntimeConfig = { ...runtimeConfig, ...NOT_IN_CHART, ...UNSET_IN_CHART };
    expect(readRuntimeConfig()).toEqual(settings);
    expect(validateRuntimeConfig(settings)).toEqual(settings);
    expect(runtimeConfig.graphqlApiUrl).toBe(`https://api.${zone}/api/graphql`);
    expect(service.httpRoute.hostnames).toEqual([zone, `www.${zone}`]);
  });

  // The public API gateway accepts GraphQL on this path only, so every default must name it.
  it('gives the image and the static export the GraphQL address of prod', () => {
    const { graphqlApiUrl } = readChart('values-prod.yaml').runtimeConfig;
    const defaults = [
      /^RUNTIME_GRAPHQL_API_URL=(\S*)$/m.exec(readText('.env.production')),
      /\$\{RUNTIME_GRAPHQL_API_URL:-([^}]*)\}/.exec(readText('Dockerfile')),
      /rendering the production default ([^']*)'/.exec(readText('Dockerfile')),
    ].map(match => match?.[1]);

    expect(defaults).toEqual([graphqlApiUrl, graphqlApiUrl, graphqlApiUrl]);
  });

  it('offers exactly the settings that the site reads, without the Swagger switch, and requires all but the optional ones', () => {
    const schema = JSON.parse(readText('deploy/chart/values.schema.json')) as {
      properties: { runtimeConfig: { required: string[]; properties: Record<string, unknown> } };
    };
    const fields = Object.keys(NEUTRAL_RUNTIME_CONFIG)
      .filter(field => !(field in NOT_IN_CHART))
      .sort();

    expect(Object.keys(schema.properties.runtimeConfig.properties).sort()).toEqual(fields);
    expect([...schema.properties.runtimeConfig.required].sort()).toEqual(
      fields.filter(field => !OPTIONAL_IN_CHART.includes(field))
    );
  });

  it('leaves the data block alone when the placeholder of the test stacks is served', () => {
    installNeutralBlock();

    runInPage(readText(`public${RUNTIME_CONFIG_SCRIPT_SRC}`));

    expect(readRuntimeConfig()).toEqual(NEUTRAL_RUNTIME_CONFIG);
  });

  it('is mounted, and probed, at the path the pages load it from', () => {
    const { root } = (
      JSON.parse(readText('config/serving-policy.json')) as { server: { root: string } }
    ).server;
    const { configFiles, probes } = readValues('values.yaml');

    expect(configFiles.map(({ mountPath }) => mountPath)).toEqual([
      `${root}${RUNTIME_CONFIG_SCRIPT_SRC}`,
    ]);
    expect(probes.readiness.path).toBe(RUNTIME_CONFIG_SCRIPT_SRC);
  });

  it('loads through a Script that follows the data block', () => {
    const source = readText('pages/_document.tsx');
    const block = source.indexOf('id={RUNTIME_CONFIG_ELEMENT_ID}');
    const script = source.indexOf(
      '<Script src={RUNTIME_CONFIG_SCRIPT_SRC} strategy="beforeInteractive" />'
    );

    expect(block).toBeGreaterThan(-1);
    expect(script).toBeGreaterThan(block);
  });
});

describe('sign-up in the chart', () => {
  it.each(['prod', 'test'])('is open in %s', environment => {
    expect(readChart(`values-${environment}.yaml`).runtimeConfig.signUpEnabled).toBe(true);
    installNeutralBlock();
    expect(readRuntimeConfig().signUpEnabled).toBe(false);

    runInPage(expectedScript(environment));

    expect(readRuntimeConfig().signUpEnabled).toBe(true);
    expect(readRuntimeConfig().swaggerRequestsEnabled).toBe(false);
  });
});

describe('the settings of the launch image', () => {
  it('are the ones that the chart gives to prod', () => {
    expect(launchConfig).toEqual(readChart('values-prod.yaml').runtimeConfig);
  });
});

/** What `promote.yml` of bootstrap-infrastructure asks of a chart before it may go to prod. */
describe('the rollout of the chart', () => {
  const ANALYSIS_MINUTES = 10;
  const MINUTES: Record<string, number> = { s: 1 / 60, m: 1, h: 60 };

  const minutesOf = ({ analysis, pause }: CanaryStep): number => {
    if (analysis) {
      return ANALYSIS_MINUTES;
    }
    if (!pause) {
      return 0;
    }
    // A pause without a duration waits for a person.
    const [, count, unit] = /^(\d+)([smh])$/.exec(pause.duration ?? '') ?? [];
    return unit === undefined ? Infinity : Number(count) * (MINUTES[unit] ?? Infinity);
  };

  it('is measured per version in both environments', () => {
    const { analysis, canary } = readValues('values.yaml');

    expect(analysis?.enabled).toBe(true);
    expect(canary.trafficRouting.enabled).toBe(true);
    for (const environment of ['prod', 'test']) {
      expect(readValues(`values-${environment}.yaml`).canary).not.toHaveProperty('trafficRouting');
    }
  });

  it('brings its own requests, because the site has too few visitors', () => {
    const { analysis, syntheticLoad } = readValues('values.yaml');

    expect(analysis?.minRequestRate).toBe(0.5);
    expect(syntheticLoad).toEqual({ enabled: true, paths: ['/'] });
    expect(readValues('values-prod.yaml')).not.toHaveProperty('syntheticLoad');
    expect(readValues('values-test.yaml').syntheticLoad).toEqual({ continuous: true });
    for (const environment of ['prod', 'test']) {
      expect(readValues(`values-${environment}.yaml`)).not.toHaveProperty('analysis');
    }
  });

  // The formula and the two limits are those of vilna-service 0.8.0; website_test.yaml pins them.
  it.each([
    ['passes as in the release that failed on 24 December 2026', 0.1295, 0.0811, true],
    ['passes just below 0.25 s', 0.249, 0.08, true],
    ['fails above 0.25 s', 0.26, 0.08, false],
    ['fails at 1.5 times a slow stable version', 0.31, 0.2, false],
  ])('a canary %s', (_label, canarySeconds, stableSeconds, passes) => {
    const [maxLatencyFactor, latencyCapSeconds] = [1.5, 1];
    const floor = readValues('values.yaml').analysis?.latencyFloorSeconds ?? NaN;
    const base = Math.min(Math.max(stableSeconds, floor), latencyCapSeconds / maxLatencyFactor);

    expect(canarySeconds / base <= maxLatencyFactor).toBe(passes);
  });

  it.each(['prod', 'test'])('keeps the old %s version visible and ends in time', environment => {
    const { steps } = readValues(`values-${environment}.yaml`).canary;
    const weights = steps.flatMap(({ setWeight }) => (setWeight === undefined ? [] : [setWeight]));

    expect(weights.length).toBeGreaterThan(0);
    expect(Math.max(...weights)).toBeLessThanOrEqual(80);
    expect(steps.reduce((total, step) => total + minutesOf(step), 0)).toBeLessThan(40);
  });

  it.each(['prod', 'test'])('measures every %s share before the next one', environment => {
    const { steps } = readValues(`values-${environment}.yaml`).canary;

    steps.forEach(({ setWeight }, index) => {
      if (setWeight !== undefined) {
        expect(steps[index + 1]?.analysis?.templates.map(item => item.templateName)).toEqual([
          'error-rate',
          'latency-p95',
          'restarts',
        ]);
      }
    });
  });
});

describe('the route headers of the chart', () => {
  it('equal the security header policy in the shared values', () => {
    expect(headerSet(readValues('values.yaml'))).toEqual(securityHeaders);
  });

  it('add only noindex and the policy that blocks nothing in test', () => {
    const { runtimeConfig, 'vilna-service': service } = readChart('values-test.yaml');

    // With an analytics id the policy would need more sources.
    expect(runtimeConfig.analyticsId).toBe('');
    expect(headerSet(service)).toEqual({
      ...securityHeaders,
      'x-robots-tag': 'noindex',
      'content-security-policy-report-only': cspCandidate(apiSource(runtimeConfig.graphqlApiUrl)),
    });
  });

  it('are not overridden in prod', () => {
    expect(readValues('values-prod.yaml').httpRoute).not.toHaveProperty('rules');
  });
});
