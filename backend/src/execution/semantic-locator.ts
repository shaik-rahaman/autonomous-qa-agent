/**
 * Locators such as getByRole("button", { name: "Login" }). Playwright prints them in its errors, and
 * here they are read from there, found in a spec and replaced in a copy of it.
 */
import ts from 'typescript';
import { DOMElement, DOMResponse } from '../types';

const METHODS = /getBy(?:Role|Text|Label|Placeholder|TestId|Title|AltText)\(/;
const parse = (code: string) => ts.createSourceFile('spec.ts', code, ts.ScriptTarget.Latest, true);
const printer = ts.createPrinter({ removeComments: true });

export const isSemantic = (locator: string) => /^getBy\w+\(/.test(locator.trim());

/** The locator a failure was about, or undefined when that was a CSS selector or a chain of locators. */
export function readFailedLocator(message: string): string | undefined {
  const start = message.match(/(?:waiting for|strict mode violation:)\s+(getBy\w+\()/);
  if (!start || !METHODS.test(start[1])) return undefined;
  const from = start.index! + start[0].length - start[1].length;
  const source = parse(message.slice(from).split('\n')[0]);
  let found: ts.Node | undefined;
  const statement = source.statements[0];
  if (statement && ts.isExpressionStatement(statement)) found = statement.expression;
  return found && isLocatorCall(found) ? found.getText() : undefined;
}

/** A single getBy…() or locator() call, on the page or as Playwright prints it. */
function isLocatorCall(node: ts.Node): node is ts.CallExpression {
  if (!ts.isCallExpression(node)) return false;
  if (ts.isIdentifier(node.expression)) return /^(getBy\w+|locator)$/.test(node.expression.text);
  return ts.isPropertyAccessExpression(node.expression) && node.expression.expression.getText() === 'page' && /^(getBy\w+|locator)$/.test(node.expression.name.text);
}

const methodOf = (call: ts.CallExpression) => (ts.isPropertyAccessExpression(call.expression) ? call.expression.name.text : call.expression.getText());

/** The same text for the same locator, whatever its quotes, spaces and order of options. */
function normalize(call: ts.CallExpression): string {
  const print = (node: ts.Node): string => {
    if (ts.isStringLiteralLike(node)) return JSON.stringify(node.text);
    if (ts.isObjectLiteralExpression(node)) {
      return `{${node.properties.map((entry) => (ts.isPropertyAssignment(entry) ? `${entry.name.getText().replace(/['"]/g, '')}:${print(entry.initializer)}` : entry.getText())).sort().join(',')}}`;
    }
    return printer.printNode(ts.EmitHint.Unspecified, node, node.getSourceFile());
  };
  return `${methodOf(call)}(${call.arguments.map(print).join(',')})`;
}

function toCall(locator: string): ts.CallExpression | undefined {
  const text = isSemantic(locator) ? locator : `locator(${JSON.stringify(locator)})`;
  const { statements } = parse(text);
  const [statement] = statements;
  return statements.length === 1 && ts.isExpressionStatement(statement) && isLocatorCall(statement.expression) ? statement.expression : undefined;
}

function findCalls(code: string, locator: string): ts.CallExpression[] {
  const wanted = toCall(locator);
  if (!wanted) return [];
  const text = normalize(wanted);
  const found: ts.CallExpression[] = [];
  const visit = (node: ts.Node): void => {
    if (isLocatorCall(node) && normalize(node) === text) found.push(node);
    ts.forEachChild(node, visit);
  };
  visit(parse(code));
  return found;
}

/** Replaces a locator wherever the page uses it. Either one may be a getBy…() call or a CSS selector. */
export function replaceLocator(code: string, failed: string, healed: string): { code: string; count: number } {
  const replacement = toCall(healed);
  if (!replacement) throw new Error(`The replacement is not a locator: ${healed}`);
  const calls = findCalls(code, failed);
  const edited = [...calls]
    .sort((a, b) => b.getStart() - a.getStart())
    .reduce((text, call) => `${text.slice(0, call.getStart())}page.${replacement.getText()}${text.slice(call.getEnd())}`, code);
  return { code: edited, count: calls.length };
}

export const usesLocator = (code: string, locator: string) => findCalls(code, locator).length > 0;

/** Whether an expect() checks this locator, directly or through a variable. */
export function isLocatorAsserted(code: string, locator: string): boolean {
  return findCalls(code, locator).some((call) => {
    let variable: string | undefined;
    for (let node: ts.Node = call; node.parent; node = node.parent) {
      if (isExpect(node.parent)) return true;
      if (ts.isVariableDeclaration(node.parent) && ts.isIdentifier(node.parent.name)) variable = node.parent.name.text;
    }
    if (!variable) return false;
    let isUsed = false;
    const visit = (node: ts.Node): void => {
      if (isExpect(node) && node.arguments.some((argument) => new RegExp(`\\b${variable}\\b`).test(argument.getText()))) isUsed = true;
      ts.forEachChild(node, visit);
    };
    visit(call.getSourceFile());
    return isUsed;
  });
}
const isExpect = (node: ts.Node): node is ts.CallExpression => ts.isCallExpression(node) && /^expect(\.\w+)?$/.test(node.expression.getText());

const FIELD_ROLES = new Set(['textbox', 'searchbox', 'spinbutton', 'combobox', 'checkbox', 'radio', 'listbox']);

/** The ARIA role. Elements are recorded with their role attribute, or with their tag when they have none. */
export function roleOf({ role, type }: DOMElement): string {
  if (role === 'a') return 'link';
  if (/^h[1-6]$/.test(role)) return 'heading';
  if (role === 'textarea') return 'textbox';
  if (role === 'select') return 'combobox';
  if (role !== 'input') return role;
  if (['submit', 'button', 'reset', 'image'].includes(type || '')) return 'button';
  if (type === 'checkbox' || type === 'radio') return type;
  if (type === 'number') return 'spinbutton';
  return type === 'search' ? 'searchbox' : 'textbox';
}

const plain = (text: string) => text.toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');
const MIN_SCORE = 0.7;
const MIN_LEAD = 0.1;

/**
 * Finds the element a failed getBy…() locator means, by its text, on the page the test stopped on.
 * Returns nothing unless one element is clearly the closest, so that a test never goes on with a guess.
 */
export const findReplacement = (failed: string, page: DOMResponse): string | undefined => rankReplacement(failed, page)?.locator;

/** The same, with how closely the texts match, from 0 to 1. */
export function rankReplacement(failed: string, page: DOMResponse): { locator: string; score: number } | undefined {
  const call = toCall(failed);
  if (!call) return undefined;
  const method = methodOf(call);
  const [first, options] = call.arguments;
  const nameOption = options && ts.isObjectLiteralExpression(options) ? options.properties.find((entry) => entry.name?.getText() === 'name') : undefined;
  const wantedNode = method === 'getByRole' ? nameOption && ts.isPropertyAssignment(nameOption) && nameOption.initializer : first;
  if (!wantedNode || !first) return undefined;
  const wanted = ts.isStringLiteralLike(wantedNode) ? wantedNode.text : ts.isRegularExpressionLiteral(wantedNode) ? wantedNode.text.slice(1, wantedNode.text.lastIndexOf('/')) : '';
  if (plain(wanted).length < 2) return undefined;

  const role = method === 'getByRole' && ts.isStringLiteralLike(first) ? first.text : undefined;
  const isCandidate = (element: DOMElement) => {
    if (role) return roleOf(element) === role;
    return ['getByLabel', 'getByPlaceholder'].includes(method) ? FIELD_ROLES.has(roleOf(element)) : true;
  };
  const textsOf = ({ name, placeholder, attributes = {} }: DOMElement) =>
    [name, placeholder, attributes['aria-label'], attributes.name, attributes.id, attributes['data-testid']].filter((text): text is string => !!text);

  const ranked = page.elements
    .filter(isCandidate)
    .map((element) => ({ element, score: Math.max(0, ...textsOf(element).map((text) => similarity(plain(wanted), plain(text)))) }))
    .sort((a, b) => b.score - a.score);
  const [best, next] = ranked;
  if (!best || best.score < MIN_SCORE || (next && best.score - next.score < MIN_LEAD)) return undefined;
  const replacement = preferredLocator(best.element, page.elements);
  const locator = replacement === undefined || replacement === best.element.selector ? uniqueSelector(best.element, page.elements) : replacement;
  return locator === undefined ? undefined : { locator, score: best.score };
}

const uniqueSelector = ({ selector }: DOMElement, all: DOMElement[]) => (all.filter((other) => other.selector === selector).length === 1 ? selector : undefined);

/**
 * How a script should find an element, in this order: role with name, label, placeholder, test ID, CSS selector.
 * Each is used only when it matches nothing else on the page.
 */
export function preferredLocator(element: DOMElement, all: DOMElement[]): string | undefined {
  const role = roleOf(element);
  const text = element.name?.replace(/\s+/g, ' ').trim();
  const isField = FIELD_ROLES.has(role);
  if (!isField && text && text.length <= 60 && /\p{L}|\p{N}/u.test(text) && ['button', 'link', 'menuitem', 'tab', 'heading'].includes(role)) {
    const same = all.filter((other) => roleOf(other) === role);
    const name = JSON.stringify(text);
    const clean = (other: DOMElement) => (other.name || '').replace(/\s+/g, ' ').trim();
    if (same.filter((other) => clean(other).toLowerCase().includes(text.toLowerCase())).length === 1) return `getByRole("${role}", { name: ${name} })`;
    if (same.filter((other) => clean(other) === text).length === 1) return `getByRole("${role}", { name: ${name}, exact: true })`;
  }
  if (['table', 'grid'].includes(role) && all.filter((other) => roleOf(other) === role).length === 1) return `getByRole("${role}")`;
  const byText = (method: string, read: (other: DOMElement) => string | undefined) => {
    const value = read(element);
    if (!value) return undefined;
    const matches = all.filter((other) => read(other)?.toLowerCase().includes(value.toLowerCase()));
    return matches.length === 1 ? `${method}(${JSON.stringify(value)})` : undefined;
  };
  return (
    byText('getByLabel', (other) => other.label || undefined) ||
    byText('getByPlaceholder', (other) => other.placeholder || undefined) ||
    (element.testId && all.filter((other) => other.testId === element.testId).length === 1 ? `getByTestId(${JSON.stringify(element.testId)})` : undefined) ||
    uniqueSelector(element, all)
  );
}

function similarity(a: string, b: string): number {
  if (!a || !b) return 0;
  let previous = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const row = [i];
    for (let j = 1; j <= b.length; j++) row[j] = Math.min(previous[j] + 1, row[j - 1] + 1, previous[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    previous = row;
  }
  return 1 - previous[b.length] / Math.max(a.length, b.length);
}
