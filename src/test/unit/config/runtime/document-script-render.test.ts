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

const REPO_ROOT = path.resolve(__dirname, '..', '..', '..', '..', '..');
const DOCUMENT_PATH = path.join(REPO_ROOT, 'pages', '_document.tsx');

const DANGEROUS_PROP_NAME = 'dangerouslySetInnerHTML';
const SCRIPT_TAG_NAME = 'Script';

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

function findScriptElement(
  sourceFile: ts.SourceFile
): ts.JsxOpeningElement | ts.JsxSelfClosingElement | undefined {
  let found: ts.JsxOpeningElement | ts.JsxSelfClosingElement | undefined;
  const visit = (node: ts.Node): void => {
    const isScriptOpening =
      (ts.isJsxOpeningElement(node) || ts.isJsxSelfClosingElement(node)) &&
      ts.isIdentifier(node.tagName) &&
      node.tagName.text === SCRIPT_TAG_NAME;
    if (isScriptOpening) {
      found = node;
    }
    ts.forEachChild(node, visit);
  };
  visit(sourceFile);
  return found;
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

  it('renders the runtime-config block through <Script type="application/json" strategy="beforeInteractive">', () => {
    const scriptElement = findScriptElement(documentSourceFile);
    expect(scriptElement).toBeDefined();
    expect(stringAttributeValue(scriptElement as ts.JsxOpeningElement, 'type')).toBe(
      'application/json'
    );
    expect(stringAttributeValue(scriptElement as ts.JsxOpeningElement, 'strategy')).toBe(
      'beforeInteractive'
    );
  });
});
