/**
 * The specs that may run against a deployed site (S19.10, `make test-deployed-e2e`). A spec with the
 * tag `@deployed` meets a real site and its real API, so it uses no mock and submits nothing.
 */
import fs from 'node:fs';
import path from 'node:path';

import ts from 'typescript';

const ROOT: string = path.resolve(__dirname, '../../../..');
const TAG: string = '@deployed';

/** Mocks, requests of the spec itself, and everything that submits a form or calls the API. */
const FORBIDDEN: RegExp =
  /\.(route|routeFromHAR|fulfill|post|put|patch|delete|fetch)\(|\bfetch\(|execute|fillForm|try it out|submit|sign_up\.form\.button/i;

type TaggedBlock = { name: string; text: string };

function specs(...directories: string[]): string[] {
  return directories.flatMap(directory =>
    fs
      .readdirSync(path.join(ROOT, directory), { recursive: true, encoding: 'utf8' })
      .filter(file => file.endsWith('.spec.ts'))
      .map(file => path.join(directory, file))
  );
}

function read(file: string): string {
  return fs.readFileSync(path.join(ROOT, file), 'utf8');
}

/** The calls `test(…)` and `test.describe(…)` of a spec whose options carry the tag. */
function taggedBlocks(file: string, text: string): TaggedBlock[] {
  const source: ts.SourceFile = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true);
  const blocks: TaggedBlock[] = [];
  const visit = (node: ts.Node): void => {
    const options: ts.Expression | undefined = ts.isCallExpression(node)
      ? node.arguments[1]
      : undefined;
    if (options && ts.isObjectLiteralExpression(options) && options.getText().includes(TAG)) {
      // `getText` starts after the comments in front of the call; those inside it are removed.
      const code: string = node.getText().replace(/\/\*[\s\S]*?\*\/|\/\/.*$/gm, '');
      blocks.push({ name: `${file}: ${node.getText().split('\n')[0]}`, text: code });
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  return blocks;
}

const ALL: string[] = specs('src/test/e2e', 'src/test/a11y', 'src/test/visual');
const TAGGED: TaggedBlock[] = ALL.flatMap(file => taggedBlocks(file, read(file)));

describe('specs for a deployed site', () => {
  test('every tag in the specs is one that this test reads', () => {
    const written: number = ALL.reduce((sum, file) => sum + read(file).split(TAG).length - 1, 0);

    expect(TAGGED.length).toBeGreaterThan(20);
    expect(TAGGED).toHaveLength(written);
  });

  test.each(TAGGED.map(({ name, text }) => [name, text]))('%s sends nothing', (_, text) => {
    expect(text).not.toMatch(FORBIDDEN);
  });

  test('the sign-up form, the API calls and the mocked specs carry no tag', () => {
    const closed: string[] = [
      ...specs('src/test/e2e/register-form', 'src/test/e2e/swagger/endpoints'),
      ...specs('src/test/e2e/swagger/mocked-production', 'src/test/visual'),
    ];

    expect(closed.filter(file => read(file).includes(TAG))).toEqual([]);
  });

  test.each([
    ['a mock', "await page.route('**', route => route.abort());"],
    ['an executed operation', 'await page.locator(\'button:has-text("Execute")\').click();'],
    ['a request of the spec', "await request.post('/graphql');"],
  ])('finds %s in a tagged spec', (_, statement) => {
    const spec: string = `test('x', { tag: '${TAG}' }, async ({ page }) => { ${statement} });`;

    expect(taggedBlocks('x.spec.ts', spec)[0]?.text).toMatch(FORBIDDEN);
  });
});
