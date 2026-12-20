/**
 * Proves the qlty/eslint `react/no-danger` finding on `pages/_document.tsx` is
 * structurally gone, not merely clean under the current lint run (#550 pass 7 item 1).
 * The runtime-config data block is rendered through `next/script`
 * (`strategy="beforeInteractive"`, the serialized JSON passed as `children`), which lets
 * Next's own `pages/_document` renderer assign the HTML directly without this
 * repository's JSX ever carrying a `dangerouslySetInnerHTML` prop.
 *
 * Parses the real file with the TypeScript compiler, like
 * `src/test/unit/i18n/document-dir.test.ts` does, rather than importing it: `next/document`'s
 * `Html`/`Head` assume Next's own render pass and cannot be mounted in jsdom.
 */
import fs from 'node:fs';
import path from 'node:path';

import * as ts from 'typescript';

import { RUNTIME_CONFIG_ELEMENT_ID } from '@/config/runtime/constants';

const REPO_ROOT = path.resolve(__dirname, '..', '..', '..', '..', '..');
const DOCUMENT_PATH = path.join(REPO_ROOT, 'pages', '_document.tsx');

const DANGEROUS_PROP_NAME = 'dangerouslySetInnerHTML';
const SCRIPT_TAG_NAME = 'Script';
// The identifier name `_document.tsx` binds the import to, not the constant's string
// value — matched against the source text, which only ever sees the former.
const RUNTIME_CONFIG_ID_BINDING = 'RUNTIME_CONFIG_ELEMENT_ID';

function parseDocument(source: string): ts.SourceFile {
  return ts.createSourceFile(
    '_document.tsx',
    source,
    ts.ScriptTarget.Latest,
    true,
    ts.ScriptKind.TSX
  );
}

function findJsxAttributeNames(sourceFile: ts.SourceFile): string[] {
  const names: string[] = [];
  const visit = (node: ts.Node): void => {
    if (ts.isJsxAttribute(node)) {
      names.push(node.name.getText());
    }
    ts.forEachChild(node, visit);
  };
  visit(sourceFile);
  return names;
}

function stringAttributeValue(
  element: ts.JsxOpeningElement | ts.JsxSelfClosingElement,
  attributeName: string
): string | undefined {
  const attribute = element.attributes.properties.find(
    (prop): prop is ts.JsxAttribute =>
      ts.isJsxAttribute(prop) && prop.name.getText() === attributeName
  );
  const { initializer } = attribute ?? {};
  if (initializer === undefined) return undefined;
  if (ts.isStringLiteral(initializer)) return initializer.text;
  if (
    ts.isJsxExpression(initializer) &&
    initializer.expression !== undefined &&
    ts.isStringLiteralLike(initializer.expression)
  ) {
    return initializer.expression.text;
  }
  return undefined;
}

// `id={RUNTIME_CONFIG_ELEMENT_ID}` is an identifier reference, not a string literal, so
// `stringAttributeValue` (which only reads literals) cannot see it; this checks the
// attribute's expression is exactly that identifier instead.
function hasIdentifierAttribute(
  element: ts.JsxOpeningElement | ts.JsxSelfClosingElement,
  attributeName: string,
  identifierName: string
): boolean {
  const attribute = element.attributes.properties.find(
    (prop): prop is ts.JsxAttribute =>
      ts.isJsxAttribute(prop) && prop.name.getText() === attributeName
  );
  const { initializer } = attribute ?? {};
  return (
    initializer !== undefined &&
    ts.isJsxExpression(initializer) &&
    initializer.expression !== undefined &&
    ts.isIdentifier(initializer.expression) &&
    initializer.expression.text === identifierName
  );
}

// Scoped to the element's `id`, not merely its tag name: `_document.tsx` could grow a
// second, unrelated `<Script>` (a third-party snippet, an analytics loader) and a
// tag-only lookup would silently start asserting against the wrong element instead of
// failing (#571 pass 9 item 2).
function findElementWithIdentifierId(
  sourceFile: ts.SourceFile,
  tagName: string,
  idIdentifierName: string
): ts.JsxElement | undefined {
  let found: ts.JsxElement | undefined;
  const visit = (node: ts.Node): void => {
    if (
      ts.isJsxElement(node) &&
      ts.isIdentifier(node.openingElement.tagName) &&
      node.openingElement.tagName.text === tagName &&
      hasIdentifierAttribute(node.openingElement, 'id', idIdentifierName)
    ) {
      found = node;
    }
    ts.forEachChild(node, visit);
  };
  visit(sourceFile);
  return found;
}

// Proves `_document.tsx` binds that identifier to the real, non-aliased
// `RUNTIME_CONFIG_ELEMENT_ID` export of `@/config/runtime/constants` — the same export
// this test file imports below — so `findElementWithIdentifierId`'s identifier match
// really does resolve to the constant's value (`'runtime-config'`), not a same-named
// local that happens to collide.
function hasNamedImportFromModule(
  sourceFile: ts.SourceFile,
  moduleSpecifierText: string,
  exportName: string
): boolean {
  return sourceFile.statements.some(statement => {
    if (!ts.isImportDeclaration(statement) || !ts.isStringLiteral(statement.moduleSpecifier)) {
      return false;
    }
    if (statement.moduleSpecifier.text !== moduleSpecifierText) {
      return false;
    }
    const { namedBindings } = statement.importClause ?? {};
    return (
      namedBindings !== undefined &&
      ts.isNamedImports(namedBindings) &&
      namedBindings.elements.some(
        element =>
          (element.propertyName ?? element.name).text === exportName &&
          element.name.text === exportName
      )
    );
  });
}

// Requires EXACTLY one expression child before handing anything to the call-chain
// validation below: `.find()` would silently validate only the FIRST of two or more
// expression children, so a `<Script>` that grew a second one (e.g. a stray sibling
// expression alongside the real serialize call) would still read as valid structurally,
// hiding a child the single-data-block contract (`docs/runtime-config.md`) forbids
// (#571 item 7).
function soleJsxExpressionChild(element: ts.JsxElement): ts.Expression | undefined {
  const expressionChildren = element.children.filter((child): child is ts.JsxExpression =>
    ts.isJsxExpression(child)
  );
  const [sole, ...rest] = expressionChildren;
  return sole !== undefined && rest.length === 0 ? sole.expression : undefined;
}

function isCallExpressionTo(
  node: ts.Expression | undefined,
  calleeName: string
): node is ts.CallExpression {
  return (
    node !== undefined &&
    ts.isCallExpression(node) &&
    ts.isIdentifier(node.expression) &&
    node.expression.text === calleeName
  );
}

function hasDefaultScriptImportFromNextScript(sourceFile: ts.SourceFile): boolean {
  return sourceFile.statements.some(statement => {
    if (!ts.isImportDeclaration(statement) || !ts.isStringLiteral(statement.moduleSpecifier)) {
      return false;
    }
    if (statement.moduleSpecifier.text !== 'next/script') {
      return false;
    }
    const defaultImportName = statement.importClause?.name?.getText();
    return defaultImportName === SCRIPT_TAG_NAME;
  });
}

const documentSource: string = fs.readFileSync(DOCUMENT_PATH, 'utf-8');
const documentSourceFile: ts.SourceFile = parseDocument(documentSource);

describe('runtime-config data block rendering (issue #550 pass 7 item 1)', () => {
  it('never uses dangerouslySetInnerHTML anywhere in pages/_document.tsx', () => {
    expect(findJsxAttributeNames(documentSourceFile)).not.toContain(DANGEROUS_PROP_NAME);
  });

  it('imports the default export of next/script as Script', () => {
    expect(hasDefaultScriptImportFromNextScript(documentSourceFile)).toBe(true);
  });

  it('renders the runtime-config block, selected by id, through <Script> with the real serialize call chain as its child', () => {
    // Combined with the import-binding check below, this is what lets the identifier
    // match stand in for a value match: `id`'s real runtime value is this import's.
    expect(RUNTIME_CONFIG_ELEMENT_ID).toBe('runtime-config');

    expect(
      hasNamedImportFromModule(
        documentSourceFile,
        '@/config/runtime/constants',
        RUNTIME_CONFIG_ID_BINDING
      )
    ).toBe(true);

    const scriptElement = findElementWithIdentifierId(
      documentSourceFile,
      SCRIPT_TAG_NAME,
      RUNTIME_CONFIG_ID_BINDING
    );
    expect(scriptElement).toBeDefined();
    const { openingElement } = scriptElement as ts.JsxElement;
    expect(stringAttributeValue(openingElement, 'type')).toBe('application/json');
    expect(stringAttributeValue(openingElement, 'strategy')).toBe('beforeInteractive');

    // Exactly one expression child, checked BEFORE the call-chain shape below: otherwise
    // a second expression child sitting next to the real serialize call would go unseen
    // (#571 item 7).
    const expressionChildren = (scriptElement as ts.JsxElement).children.filter(
      (child): child is ts.JsxExpression => ts.isJsxExpression(child)
    );
    expect(expressionChildren).toHaveLength(1);

    // Structurally proves the child is `serializeRuntimeConfig(resolveDocumentRuntimeConfig(
    // getNodeEnv(), getRuntimeEnv()))` — the exact chain that, per
    // `document-runtime-config.test.ts`, evaluates to `NEUTRAL_RUNTIME_CONFIG` whenever
    // `nodeEnv !== 'development'` (every production export), i.e. the serialized neutral
    // config `serializeRuntimeConfig` produces. The two tests together prove the claim;
    // this one cannot execute `Document` itself (see file header).
    const childExpression = soleJsxExpressionChild(scriptElement as ts.JsxElement);
    expect(isCallExpressionTo(childExpression, 'serializeRuntimeConfig')).toBe(true);
    const serializeCall = childExpression as ts.CallExpression;
    expect(serializeCall.arguments).toHaveLength(1);
    const [resolveArg] = serializeCall.arguments;
    expect(isCallExpressionTo(resolveArg, 'resolveDocumentRuntimeConfig')).toBe(true);
    const resolveCall = resolveArg as ts.CallExpression;
    expect(resolveCall.arguments).toHaveLength(2);
    expect(isCallExpressionTo(resolveCall.arguments[0], 'getNodeEnv')).toBe(true);
    expect(isCallExpressionTo(resolveCall.arguments[1], 'getRuntimeEnv')).toBe(true);
  });

  it('treats a Script with TWO expression children as having no sole expression child (negative, #571 item 7)', () => {
    const fixtureSource = `
      import Script from 'next/script';
      import { RUNTIME_CONFIG_ELEMENT_ID } from '@/config/runtime/constants';
      const Fixture = () => (
        <Script id={RUNTIME_CONFIG_ELEMENT_ID} type="application/json" strategy="beforeInteractive">
          {foo()}{bar()}
        </Script>
      );
    `;
    const fixtureSourceFile = parseDocument(fixtureSource);
    const scriptElement = findElementWithIdentifierId(
      fixtureSourceFile,
      SCRIPT_TAG_NAME,
      RUNTIME_CONFIG_ID_BINDING
    );
    expect(scriptElement).toBeDefined();

    expect(soleJsxExpressionChild(scriptElement as ts.JsxElement)).toBeUndefined();
  });

  it('finds no element when the runtime-config id is renamed or removed (negative, #571 pass 9 item 2)', () => {
    expect(
      findElementWithIdentifierId(
        documentSourceFile,
        SCRIPT_TAG_NAME,
        `${RUNTIME_CONFIG_ID_BINDING}_renamed`
      )
    ).toBeUndefined();
    expect(findElementWithIdentifierId(documentSourceFile, SCRIPT_TAG_NAME, '')).toBeUndefined();
  });
});
