/** Reads facts from a spec without running it. */
import ts from 'typescript';

export interface SpecFacts {
  titles: string[];
  /** Addresses the test opens or expects */
  urls: string[];
  /** Opens an address that is only known while running */
  hasUnknownUrl: boolean;
  /** Names passed to testData() */
  testData: string[];
}

const URL_METHODS = new Set(['goto', 'waitForURL', 'toHaveURL']);
const parse = (code: string) => ts.createSourceFile('spec.ts', code, ts.ScriptTarget.Latest, true);

function forEachCall(root: ts.Node, visit: (call: ts.CallExpression, name: string, method: string) => void): void {
  const walk = (node: ts.Node): void => {
    if (ts.isCallExpression(node)) {
      const callee = node.expression;
      visit(node, callee.getText(), ts.isPropertyAccessExpression(callee) ? callee.name.text : '');
    }
    ts.forEachChild(node, walk);
  };
  walk(root);
}

export function inspectSpec(code: string): SpecFacts {
  const facts: SpecFacts = { titles: [], urls: [], hasUnknownUrl: false, testData: [] };
  forEachCall(parse(code), (call, name, method) => {
    const [first] = call.arguments;
    const text = first && ts.isStringLiteralLike(first) ? first.text : undefined;
    // test.skip(condition, reason) inside a test has no function as its last argument
    const declaresTest = /^test(\.(only|skip|fixme|fail))?$/.test(name) && call.arguments.slice(1).some(ts.isFunctionLike);
    if (declaresTest) facts.titles.push(text ?? '');
    if (name === 'testData' && text) facts.testData.push(text);
    if (URL_METHODS.has(method)) {
      if (text !== undefined) facts.urls.push(text);
      else if (method === 'goto') facts.hasUnknownUrl = true;
    }
  });
  return facts;
}

/** Replaces the addresses a piece of code opens or expects. */
export function mapUrls(code: string, map: (url: string) => string | undefined): string {
  const edits: { start: number; end: number; text: string }[] = [];
  forEachCall(parse(code), (call, _name, method) => {
    const [first] = call.arguments;
    if (!URL_METHODS.has(method) || !first || !ts.isStringLiteralLike(first)) return;
    const url = map(first.text);
    if (url !== undefined) edits.push({ start: first.getStart(), end: first.getEnd(), text: JSON.stringify(url) });
  });
  return edits.sort((a, b) => b.start - a.start).reduce((text, edit) => text.slice(0, edit.start) + edit.text + text.slice(edit.end), code);
}

/** Whether an expect() in the spec checks this selector, directly or through a variable. */
export function isSelectorAsserted(code: string, selector: string): boolean {
  const normalize = (text: string) => text.replace(/\\(["'`])/g, '$1').replace(/['`]/g, '"');
  const wanted = normalize(selector);
  const source = parse(code);

  const variables = new Map<string, ts.Node>();
  const collect = (node: ts.Node): void => {
    if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name) && node.initializer) variables.set(node.name.text, node.initializer);
    ts.forEachChild(node, collect);
  };
  collect(source);

  const mentions = (node: ts.Node, seen: Set<string>): boolean => {
    if (ts.isStringLiteralLike(node) && normalize(node.text) === wanted) return true;
    if (ts.isIdentifier(node) && variables.has(node.text) && !seen.has(node.text)) {
      if (mentions(variables.get(node.text)!, new Set(seen).add(node.text))) return true;
    }
    return ts.forEachChild(node, (child) => mentions(child, seen) || undefined) || false;
  };

  let asserted = false;
  forEachCall(source, (call, name) => {
    if (/^expect(\.\w+)?$/.test(name) && call.arguments.some((argument) => mentions(argument, new Set()))) asserted = true;
  });
  return asserted;
}
