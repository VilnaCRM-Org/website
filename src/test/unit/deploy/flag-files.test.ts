/**
 * Holds `deploy/flags/*.yaml` to the rules of docs/feature-flags.md. bootstrap-infrastructure has
 * no shared check for these files yet, so this suite is the only one. The rules live in
 * `problemsOf`; each has a broken file below that proves it.
 */
import fs from 'node:fs';
import path from 'node:path';

import { FAILSAFE_SCHEMA, load } from 'js-yaml';

import { FLAGS } from '@/lib/flags/flag-names';

const REPO_ROOT: string = path.resolve(__dirname, '..', '..', '..', '..');
const DATE_WITH_ZONE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:\d{2})$/;

type Node = Record<string, unknown>;

const readText = (file: string): string => fs.readFileSync(path.join(REPO_ROOT, file), 'utf-8');

const isNode = (value: unknown): value is Node =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/** Every key and value of a flag at any depth. */
function entriesOf(value: unknown): [string, unknown][] {
  if (Array.isArray(value)) {
    return value.flatMap(entriesOf);
  }
  return isNode(value)
    ? Object.entries(value).flatMap(entry => [entry, ...entriesOf(entry[1])])
    : [];
}

function sumOf(percentage: unknown): number {
  return isNode(percentage)
    ? Object.values(percentage).reduce<number>((total, share) => total + Number(share), 0)
    : NaN;
}

function problemsOfFlag(name: string, flag: unknown, flagAsText: unknown): string[] {
  if (!isNode(flag)) {
    return [`${name}: is no flag`];
  }
  const variations = isNode(flag.variations) ? flag.variations : {};
  const defaultRule = isNode(flag.defaultRule) ? flag.defaultRule : {};
  const known = Object.keys(variations);
  const problems = [
    flag.codeDefault !== false && 'codeDefault is not false',
    (variations.on !== true || variations.off !== false || known.length !== 2) &&
      'the variations are not "on": true and "off": false',
    (defaultRule.variation !== 'off' || Object.keys(defaultRule).length !== 1) &&
      'the default is not "off"',
  ].filter((problem): problem is string => problem !== false);
  const nested = entriesOf(flag).flatMap(([key, value]) => {
    if (key === 'percentage' && sumOf(value) !== 100) {
      return ['the percentages do not add up to 100'];
    }
    return key === 'variation' && !known.includes(String(value))
      ? [`"${String(value)}" is no variation`]
      : [];
  });
  // Read as text: YAML would turn a date without a zone into a valid date.
  const dates = entriesOf(flagAsText)
    .filter(([key, value]) => key === 'date' && !DATE_WITH_ZONE.test(String(value)))
    .map(([, value]) => `the date ${String(value)} has no T or no zone`);
  return [...problems, ...nested, ...dates].map(problem => `${name}: ${problem}`);
}

function problemsOf(source: string): string[] {
  const flags = load(source) as Node;
  const flagsAsText = load(source, { schema: FAILSAFE_SCHEMA }) as Node;
  return Object.entries(flags).flatMap(([name, flag]) =>
    problemsOfFlag(name, flag, flagsAsText[name])
  );
}

const namesIn = (environment: string): string[] =>
  Object.keys(load(readText(`deploy/flags/${environment}.yaml`)) as Node).sort();

/** The production source, without the tests and without the list of names itself. */
function productionSource(): string {
  return ['src', 'pages']
    .flatMap(root =>
      fs
        .readdirSync(path.join(REPO_ROOT, root), { recursive: true, encoding: 'utf-8' })
        .map(file => path.join(root, file))
    )
    .filter(file => /\.tsx?$/.test(file) && !file.startsWith(path.join('src', 'test')))
    .filter(file => !file.endsWith('flag-names.ts'))
    .map(readText)
    .join('\n');
}

describe('the flag files', () => {
  it.each(['test', 'prod'])('of %s follow the rules', environment => {
    expect(problemsOf(readText(`deploy/flags/${environment}.yaml`))).toEqual([]);
  });

  it.each(['test', 'prod'])('of %s define exactly the flags that the code knows', environment => {
    expect(namesIn(environment)).toEqual(Object.values(FLAGS).sort());
  });

  it('are the only two', () => {
    expect(fs.readdirSync(path.join(REPO_ROOT, 'deploy/flags')).sort()).toEqual([
      'prod.yaml',
      'test.yaml',
    ]);
  });

  it('define no flag that the code does not use', () => {
    const source = productionSource();

    const unused = Object.keys(FLAGS).filter(key => !source.includes(`FLAGS.${key}`));

    expect(unused).toEqual([]);
  });
});

describe('the rules for flag files', () => {
  const GOOD = `
a.flag:
  codeDefault: false
  variations: {"on": true, "off": false}
  defaultRule: {variation: "off"}
  targeting:
    - {name: testers, query: targetingKey eq "x", variation: "on"}
  scheduledRollout:
    - date: 2027-01-31T09:00:00+02:00
      defaultRule: {percentage: {"on": 5, "off": 95}}
`;

  it('accept a tester rule and a scheduled share (positive)', () => {
    expect(problemsOf(GOOD)).toEqual([]);
  });

  it.each([
    ['codeDefault true', 'codeDefault: false', 'codeDefault: true', /codeDefault/],
    ['on as text', '"on": true, "off"', '"on": "yes", "off"', /variations/],
    ['unquoted on and off', '{"on": true, "off": false}', '{true: true, false: false}', /variatio/],
    ['a third variation', '"off": false}\n  def', '"off": false, x: true}\n  def', /variations/],
    [
      'the default on',
      'defaultRule: {variation: "off"}',
      'defaultRule: {variation: "on"}',
      /"off"/,
    ],
    ['a share as the default', '{variation: "off"}', '{percentage: {"on": 1, "off": 99}}', /"off"/],
    ['a rule for no variation', 'variation: "on"}', 'variation: maybe}', /"maybe" is no/],
    ['shares below 100', '"off": 95', '"off": 94', /add up/],
    ['a share that is no number', '"off": 95', '"off": rest', /add up/],
    ['a date without a zone', '09:00:00+02:00', '09:00:00', /no zone/],
    ['a date without a time', '2027-01-31T09:00:00+02:00', '2027-01-31', /no T/],
    ['a date with a space', '31T09', '31 09', /no T/],
  ])('refuse %s (negative)', (_label, good, bad, problem) => {
    const source = GOOD.replace(good, bad);
    expect(source).not.toBe(GOOD);

    expect(problemsOf(source).join('\n')).toMatch(problem);
  });

  it('refuse an entry that is no flag (malformed)', () => {
    expect(problemsOf('a.flag: true')).toEqual(['a.flag: is no flag']);
  });
});
