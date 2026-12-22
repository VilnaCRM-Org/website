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

const REPO_ROOT: string = path.resolve(__dirname, '..', '..', '..', '..');

interface Header {
  name: string;
  value: string;
}

interface ServiceValues {
  configFiles: { mountPath: string }[];
  probes: { readiness: { path: string } };
  httpRoute: { hostnames: string[]; rules: { responseHeaders: { set: Header[] } }[] };
}

function readText(file: string): string {
  return fs.readFileSync(path.join(REPO_ROOT, file), 'utf-8');
}

interface ChartValues {
  runtimeConfig: RuntimeConfig;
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

    expect(readRuntimeConfig()).toEqual(runtimeConfig);
    expect(validateRuntimeConfig(runtimeConfig)).toEqual(runtimeConfig);
    expect(runtimeConfig.graphqlApiUrl).toBe(`https://api.${zone}/graphql`);
    expect(service.httpRoute.hostnames).toEqual([zone, `www.${zone}`]);
  });

  it('offers exactly the settings that the site reads', () => {
    const schema = JSON.parse(readText('deploy/chart/values.schema.json')) as {
      properties: { runtimeConfig: { required: string[]; properties: Record<string, unknown> } };
    };
    const fields = Object.keys(NEUTRAL_RUNTIME_CONFIG).sort();

    expect(Object.keys(schema.properties.runtimeConfig.properties).sort()).toEqual(fields);
    expect([...schema.properties.runtimeConfig.required].sort()).toEqual(fields);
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

  it('starts with sign-up closed in both environments', () => {
    expect(readChart('values-prod.yaml').runtimeConfig.signUpEnabled).toBe(false);
    expect(readChart('values-test.yaml').runtimeConfig.signUpEnabled).toBe(false);
  });

  it('marks the page by a Script that follows the filled-in config', () => {
    const source = readText('pages/_document.tsx');
    const config = source.indexOf('<Script src={RUNTIME_CONFIG_SCRIPT_SRC}');
    const marker = source.indexOf(
      '<Script src={SIGN_UP_SWITCH_SCRIPT_SRC} strategy="beforeInteractive" />'
    );

    expect(config).toBeGreaterThan(-1);
    expect(marker).toBeGreaterThan(config);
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

describe('the route headers of the chart', () => {
  it('equal the security header policy in the shared values', () => {
    expect(headerSet(readValues('values.yaml'))).toEqual(securityHeaders);
  });

  it('add only noindex in test', () => {
    expect(headerSet(readValues('values-test.yaml'))).toEqual({
      ...securityHeaders,
      'x-robots-tag': 'noindex',
    });
  });

  it('are not overridden in prod', () => {
    expect(readValues('values-prod.yaml').httpRoute).not.toHaveProperty('rules');
  });
});
