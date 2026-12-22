/**
 * Holds the values of `deploy/chart` to the sources they repeat, without Helm or the library
 * chart (docs/helm-chart.md): the runtime config runs in a real DOM and goes through the site's
 * own reader and schema, and the route headers equal `config/security-headers.json`.
 */
import fs from 'node:fs';
import path from 'node:path';

import { load } from 'js-yaml';

import { RUNTIME_CONFIG_ELEMENT_ID, RUNTIME_CONFIG_SCRIPT_SRC } from '@/config/runtime/constants';
import { NEUTRAL_RUNTIME_CONFIG } from '@/config/runtime/defaults';
import { validateRuntimeConfig } from '@/config/runtime/schema';
import { serializeRuntimeConfig } from '@/config/runtime/serialize';
import { readRuntimeConfig } from '@/config/runtime/source';

const REPO_ROOT: string = path.resolve(__dirname, '..', '..', '..', '..');

interface Header {
  name: string;
  value: string;
}

interface ServiceValues {
  config: { RUNTIME_CONFIG_JS: string };
  httpRoute: { hostnames: string[]; rules: { responseHeaders: { set: Header[] } }[] };
}

function readText(file: string): string {
  return fs.readFileSync(path.join(REPO_ROOT, file), 'utf-8');
}

function readValues(file: string): ServiceValues {
  const values = load(readText(`deploy/chart/${file}`)) as { 'vilna-service': ServiceValues };
  return values['vilna-service'];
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
    const values = readValues(`values-${environment}.yaml`);
    installNeutralBlock();
    expect(readRuntimeConfig()).toEqual(NEUTRAL_RUNTIME_CONFIG);

    runInPage(values.config.RUNTIME_CONFIG_JS);

    const config = readRuntimeConfig();
    expect(config.graphqlApiUrl).toBe(`https://api.${zone}/graphql`);
    expect(validateRuntimeConfig(config)).toEqual(config);
    expect(values.httpRoute.hostnames).toEqual([zone, `www.${zone}`]);
  });

  it('leaves the data block alone when the file of the image is served', () => {
    installNeutralBlock();

    runInPage(readText(`public${RUNTIME_CONFIG_SCRIPT_SRC}`));

    expect(readRuntimeConfig()).toEqual(NEUTRAL_RUNTIME_CONFIG);
  });

  it('is guarded at the path the pages load it from', () => {
    const { root } = (
      JSON.parse(readText('config/serving-policy.json')) as { server: { root: string } }
    ).server;

    expect(readText('deploy/chart/templates/runtime-config-guard.yaml')).toContain(
      `$mount := "${root}${RUNTIME_CONFIG_SCRIPT_SRC}"`
    );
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
