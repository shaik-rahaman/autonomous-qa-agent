/**
 * Checks a script that a person edited. It runs on this computer, and only administrators may run free code,
 * so an edited script may use the browser page and nothing that reaches files, processes or other sites.
 */
import ts from 'typescript';
import { inspectSpec } from '../execution/spec-inspector';
import { typeErrors } from './spec-builder';

/** Names that lead out of the page, as a variable, property or method */
const FORBIDDEN = new Set([
  'process', 'require', 'eval', 'Function', 'globalThis', 'global', 'module', 'exports', 'Buffer', 'fetch', 'Reflect', 'Proxy', 'Object', 'constructor', 'prototype', '__proto__',
  'evaluate', 'evaluateHandle', 'evaluateAll', 'addInitScript', 'exposeFunction', 'exposeBinding', 'request', 'context', 'browser', 'browserType', 'playwright', 'launch', 'launchPersistentContext', 'connect',
  'use', 'extend', 'executablePath', 'launchOptions', 'storageState', 'setInputFiles', 'attach', 'saveAs', 'path', 'createReadStream', 'route', 'routeFromHAR', 'routeWebSocket', 'setContent', 'addScriptTag', 'addStyleTag',
  'screenshot', 'pdf', 'toHaveScreenshot', 'toMatchSnapshot', 'toMatchAriaSnapshot', 'snapshotPath', 'outputPath', 'video', 'tracing', '$eval', '$$eval', 'waitForFunction', 'info', 'prepareStackTrace',
]);
const GLOBALS = new Set(['undefined', 'NaN', 'Infinity', 'JSON', 'Math', 'Date', 'Number', 'String', 'Boolean', 'Array', 'Promise', 'RegExp', 'Map', 'Set', 'Error', 'console', 'parseInt', 'parseFloat', 'isNaN']);
const PLAYWRIGHT_IMPORTS = new Set(['test', 'expect', 'Page', 'Locator']);
/** Helpers that write files or send requests */
const HELPERS_LEFT_OUT = new Set(['captureScreenshot', 'getJson', 'postJson', 'deleteResource']);

export function findScriptProblems(key: string, code: string): string[] {
  const source = ts.createSourceFile('spec.ts', code, ts.ScriptTarget.Latest, true);
  const problems = new Set<string>();
  const report = (node: ts.Node, text: string): void => {
    problems.add(`Line ${source.getLineAndCharacterOfPosition(node.getStart()).line + 1}: ${text}`);
  };

  const declared = new Set<string>();
  const collect = (node: ts.Node): void => {
    if ((ts.isVariableDeclaration(node) || ts.isParameter(node) || ts.isBindingElement(node) || ts.isFunctionDeclaration(node) || ts.isImportSpecifier(node) || ts.isImportClause(node) || ts.isTypeAliasDeclaration(node) || ts.isInterfaceDeclaration(node)) && node.name && ts.isIdentifier(node.name)) {
      declared.add(node.name.text);
    }
    ts.forEachChild(node, collect);
  };
  collect(source);

  const visit = (node: ts.Node): void => {
    if (ts.isImportDeclaration(node)) return checkImport(node, report);
    if (ts.isImportEqualsDeclaration(node) || ts.isExportDeclaration(node) || ts.isExportAssignment(node)) return report(node, 'only import { … } from "…" is allowed');
    if (node.kind === ts.SyntaxKind.ImportKeyword) report(node, 'import() is not allowed');
    if (node.kind === ts.SyntaxKind.ThisKeyword) report(node, '"this" is not allowed');
    if (ts.isElementAccessExpression(node) && !ts.isNumericLiteral(node.argumentExpression)) report(node, 'values can only be read by name or number');
    if (ts.isBindingElement(node) && node.propertyName && !ts.isIdentifier(node.propertyName)) report(node, 'values can only be read by name');
    if (ts.isIdentifier(node)) {
      // Names with an underscore at the start are internals of Playwright
      if (FORBIDDEN.has(node.text) || node.text.startsWith('_')) report(node, `"${node.text}" is not allowed in a test script`);
      else if (isFreeName(node) && !declared.has(node.text) && !GLOBALS.has(node.text)) report(node, `"${node.text}" is not known in a test script`);
    }
    ts.forEachChild(node, visit);
  };
  visit(source);

  const { titles } = inspectSpec(code);
  if (titles.length === 0) problems.add('The script contains no test');
  for (const title of titles) if (!title.startsWith(`${key}:`)) problems.add(`The test "${title}" must start with "${key}:"`);
  if (problems.size === 0) typeErrors(code, key).forEach((problem) => problems.add(problem));
  return [...problems];
}

function checkImport(node: ts.ImportDeclaration, report: (node: ts.Node, text: string) => void): void {
  const from = (node.moduleSpecifier as ts.StringLiteral).text;
  const bindings = node.importClause?.namedBindings;
  const names = bindings && ts.isNamedImports(bindings) ? bindings.elements.map((element) => (element.propertyName || element.name).text) : [];
  if (/^@data\/[\w-]+\.json$/.test(from)) return;
  if (node.importClause?.name || !bindings || !ts.isNamedImports(bindings)) return report(node, 'import by name, such as import { test } from "@playwright/test"');
  const refused =
    from === '@playwright/test' ? names.find((name) => !PLAYWRIGHT_IMPORTS.has(name))
    : /^@helpers\/[\w-]+$/.test(from) ? names.find((name) => HELPERS_LEFT_OUT.has(name))
    : from;
  if (refused) report(node, `importing ${refused} is not allowed`);
}

/** A name that stands for a value, and not for a property, a label or a type. */
function isFreeName(node: ts.Identifier): boolean {
  const { parent } = node;
  if (ts.isPropertyAccessExpression(parent)) return parent.expression === node;
  if (ts.isPropertyAssignment(parent)) return parent.initializer === node;
  if (ts.isBindingElement(parent)) return parent.initializer === node;
  return !(ts.isTypeNode(parent) || ts.isQualifiedName(parent) || ts.isPropertySignature(parent) || ts.isTypeElement(parent));
}
