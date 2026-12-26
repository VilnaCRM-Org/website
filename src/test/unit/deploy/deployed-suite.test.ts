/**
 * The specs that may run against a deployed site (S19.10, `make test-deployed-e2e`). A spec with the
 * tag `@deployed` meets a real site and its real API, so it uses no mock and submits nothing.
 */
import fs from 'node:fs';
import path from 'node:path';

import ts from 'typescript';

const ROOT: string = path.resolve(__dirname, '../../../..');
const TAG: string = '@deployed';
/** The specs that may also run against prod (`make test-deployed-e2e-prod-safe`). */
const PROD_TAG: string = '@prod-safe';

/** Mocks, requests of the spec itself, and everything that submits a form or calls the API. */
const SENDS: RegExp =
  /\.(route|routeFromHAR|fulfill|post|put|patch|delete|fetch)\(|\bfetch\(|execute|fillForm|try it out|submit|sign_up\.form\.button/i;
/** The authorize button of Swagger, which a site with sign-up closed does not have. */
const AUTHORIZES: RegExp = /authorize_?button|button\.authorize|swaggerAuthorizeDialog/i;
const FORBIDDEN: RegExp = new RegExp(`${SENDS.source}|${AUTHORIZES.source}`, 'i');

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

/** The text of a call without the comments inside it; `getText` starts after those in front. */
function codeOf(node: ts.Node): string {
  return node.getText().replace(/\/\*[\s\S]*?\*\/|\/\/.*$/gm, '');
}

/** The hooks of the blocks around a test: they run with it, although the tag is on the test. */
function hooksAround(node: ts.Node): string {
  const hooks: string[] = [];
  ts.findAncestor(node.parent, parent => {
    if (ts.isBlock(parent) || ts.isSourceFile(parent)) {
      hooks.push(
        ...parent.statements.map(codeOf).filter(code => /^test\.(before|after)/.test(code))
      );
    }
    return false;
  });
  return hooks.join('\n');
}

/**
 * The calls `test(…)` and `test.describe(…)` of a spec whose options carry the tag, with the hooks
 * that run for them.
 */
function taggedBlocks(file: string, text: string): TaggedBlock[] {
  const source: ts.SourceFile = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true);
  const blocks: TaggedBlock[] = [];
  const visit = (node: ts.Node): void => {
    const options: ts.Expression | undefined = ts.isCallExpression(node)
      ? node.arguments[1]
      : undefined;
    if (options && ts.isObjectLiteralExpression(options) && options.getText().includes(TAG)) {
      const code: string = `${codeOf(node)}\n${hooksAround(node)}`;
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

  test.each(TAGGED.map(({ name, text }) => [name, text]))(
    '%s sends nothing and needs no open sign-up',
    (_, text) => {
      expect(text).not.toMatch(FORBIDDEN);
    }
  );

  test('every spec for prod is also one for a deployed site, so the same rules hold for it', () => {
    const forProd: TaggedBlock[] = TAGGED.filter(({ text }) => text.includes(PROD_TAG));
    const written: number = ALL.reduce(
      (sum, file) => sum + read(file).split(PROD_TAG).length - 1,
      0
    );

    expect(forProd.length).toBeGreaterThan(5);
    expect(forProd).toHaveLength(written);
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
    ['the authorize button of the page', 'await elements.authorizeButton.first().click();'],
    ['the authorize button by its class', "await page.locator('button.authorize').click();"],
  ])('finds %s in a tagged spec', (_, statement) => {
    const spec: string = `test('x', { tag: '${TAG}' }, async ({ page }) => { ${statement} });`;

    expect(taggedBlocks('x.spec.ts', spec)[0]?.text).toMatch(FORBIDDEN);
  });

  test('finds a mock in a hook around a tagged test', () => {
    const spec: string = `test.describe('d', () => {
      test.beforeEach(async ({ page }) => { await page.route('**', route => route.abort()); });
      test('x', { tag: '${TAG}' }, async ({ page }) => { await page.goto('/'); });
    });`;

    expect(taggedBlocks('x.spec.ts', spec)[0]?.text).toMatch(FORBIDDEN);
  });

  test('the authorize operation of the schema is no authorize button', () => {
    expect("['healthCheck', 'authorize', 'token']").not.toMatch(FORBIDDEN);
  });
});
