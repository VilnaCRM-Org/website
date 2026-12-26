/**
 * docs/parity-trace.md names every capability of the old site exactly once, with a state and a proof
 * (T19.13.4), and every link to a file of this repository leads somewhere.
 */
import fs from 'node:fs';
import path from 'node:path';

const DOCS: string = path.resolve(__dirname, '../../../../docs');
const CAPABILITIES: number = 61;
const STATES: string[] = ['Done', 'Partly', 'Open', 'Exception'];

interface Row {
  numbers: number[];
  state: string;
  proof: string;
}

const trace: string = fs.readFileSync(path.join(DOCS, 'parity-trace.md'), 'utf8');

/** `- **3, 4: Name.** _State._ Proof`, over one or more lines. */
const ENTRY: RegExp = /^- \*\*(\d[\d, ]*): [^*]+\*\* _(\w+)\._ (.+)$/;

const rows: Row[] = trace
  .replace(/\n {2,}/g, ' ')
  .split('\n')
  .flatMap(line => {
    const [, numbers, state = '', proof = ''] = ENTRY.exec(line) ?? [];
    return numbers === undefined ? [] : [{ numbers: numbers.split(',').map(Number), state, proof }];
  });

const byState = (...states: string[]): Row[] => rows.filter(({ state }) => states.includes(state));

describe('the trace of the old site', () => {
  test('names every capability once', () => {
    const numbers: number[] = rows.flatMap(row => row.numbers).sort((left, right) => left - right);

    expect(numbers).toEqual(Array.from({ length: CAPABILITIES }, (_, index) => index + 1));
  });

  test('gives every row a known state and a proof', () => {
    expect(byState(...STATES)).toHaveLength(rows.length);
    expect(rows.filter(({ proof }) => proof.length < 5)).toEqual([]);
  });

  test('names a story for everything that is open', () => {
    expect(byState('Open').filter(({ proof }) => !/\bS\d+\.\d+\b/.test(proof))).toEqual([]);
  });

  test('links only to files that exist', () => {
    const targets: string[] = [...trace.matchAll(/\]\(([^)#]+)(?:#[^)]*)?\)/g)]
      .map(([, target = '']) => target)
      .filter(target => !target.startsWith('https://'));

    expect(targets.length).toBeGreaterThan(10);
    expect(targets.filter(target => !fs.existsSync(path.join(DOCS, target)))).toEqual([]);
  });
});
