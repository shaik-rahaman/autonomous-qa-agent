/**
 * Builds a Playwright spec from code the LLM wrote for each Jira step, and checks it.
 * The structure and the step titles come from here, so a step cannot be dropped or reworded.
 */
import path from 'path';
import ts from 'typescript';
import { toRelativeUrl } from '../config/environments';
import { mapUrls } from '../execution/spec-inspector';
import { isCheck, TestStep } from '../jira/test-steps';
import { DOMElement } from '../types';
import { resolvePwAiAgentsGeneratedDir } from '../utils/repo-utils';

export interface SpecInput {
  key: string;
  summary: string;
  notes: string;
  url: string;
  /** Address of the environment that url belongs to. Addresses inside it are written relative to it */
  baseUrl?: string;
  steps: TestStep[];
  /** Interactive elements of the page at url */
  elements: DOMElement[];
  /** LLM code by step number, starting at 1 */
  blocks: Map<number, string>;
}

export interface SpecResult {
  code: string;
  /** Reasons this spec must not be used. Empty when it passed every check. */
  problems: string[];
  /** Names of values the test needs that Jira does not state */
  testData: string[];
  /** Steps that use elements which are not on the inspected page */
  unconfirmedSteps: number[];
}

const GENERATED_DIR = resolvePwAiAgentsGeneratedDir(__dirname);
const FRAMEWORK_DIR = path.resolve(GENERATED_DIR, '..', '..', '..');

// The code runs on this machine and is written by a model that reads Jira and web page text
const FORBIDDEN = new Set(['process', 'require', 'eval', 'Function', 'globalThis', 'global', 'module', 'exports', 'Buffer', 'fetch', 'test', 'constructor', 'evaluate', 'evaluateHandle', 'evaluateAll', 'addInitScript', 'exposeFunction', 'exposeBinding', 'request', 'context', 'setInputFiles', 'route', 'routeFromHAR', 'setContent', 'addScriptTag', 'addStyleTag', 'screenshot', 'pdf']);
const INPUT_METHODS = new Set(['fill', 'type', 'pressSequentially', 'selectOption']);
const LOCATOR_METHODS = new Set(['locator', 'getByRole', 'getByText', 'getByLabel', 'getByPlaceholder', 'getByTestId', 'getByTitle', 'getByAltText']);

export function buildSpec(input: SpecInput): SpecResult {
  const { key, summary, url, baseUrl, steps, blocks } = input;
  const problems: string[] = [];
  const testData = new Set<string>();
  const unconfirmedSteps: number[] = [];

  steps.forEach((step, index) => {
    const number = index + 1;
    const report = (problem: string) => problems.push(`Step ${number}: ${problem}`);
    const block = blocks.get(number)?.trim();
    if (!block) return report('no code was written for it');

    const syntaxError = findSyntaxError(block);
    if (syntaxError) return report(`syntax error: ${syntaxError}`);

    const unconfirmed = checkBlock(block, step, number, input, report, testData);
    if (unconfirmed) unconfirmedSteps.push(number);
  });
  for (const number of blocks.keys()) {
    if (number < 1 || number > steps.length) problems.push(`Step ${number} does not exist in Jira`);
  }

  const title = (step: TestStep, index: number) => `${index + 1}. ${step.kind === 'expected' ? 'Expected result: ' : ''}${step.text}`;
  const parts: { titles: string[]; code: string; isCheck: boolean }[] = [];
  steps.forEach((step, index) => {
    const block = (blocks.get(index + 1) || '').trim();
    // The same script then runs in every environment
    const code = baseUrl ? mapUrls(block, (address) => toRelativeUrl(address, baseUrl)) : block;
    const previous = parts[parts.length - 1];
    // Jira often states one result twice. It is checked once, under both texts
    if (previous?.isCheck && isCheck(step) && previous.code === code) previous.titles.push(title(step, index));
    else parts.push({ titles: [title(step, index)], code, isCheck: isCheck(step) });
  });
  const body = parts.map(({ titles, code }) =>
    [`  await test.step(${JSON.stringify(titles.join(' / '))}, async () => {`, ...code.split('\n').map((line) => (line.trim() ? `    ${line}` : '')), '  });'].join('\n')
  );
  const code = [
    'import { test, expect } from "@playwright/test";',
    ...(testData.size ? ['import { testData } from "@helpers/test-data";'] : []),
    '',
    `// Generated from ${key} for ${url.replace(/[\r\n]/g, '')}`,
    `test(${JSON.stringify(`${key}: ${summary}`)}, async ({ page }) => {`,
    body.join('\n\n'),
    '});',
    '',
  ].join('\n');

  if (problems.length === 0) problems.push(...typeErrors(code, key));
  return { code, problems, testData: [...testData].sort(), unconfirmedSteps };
}

/** Returns whether the block uses an element that is not on the inspected page. */
function checkBlock(
  block: string,
  step: TestStep,
  number: number,
  { url, baseUrl, steps, summary, notes, elements }: SpecInput,
  report: (problem: string) => void,
  testData: Set<string>
): boolean {
  const source = parse(block);
  const jiraText = [summary, notes, ...steps.map((s) => s.text)].join('\n').toLowerCase();
  let usesPage = false;
  let opensUrl = false;
  let checksPage = false;
  let unconfirmed = false;

  const visit = (node: ts.Node): void => {
    if (ts.isIdentifier(node) && FORBIDDEN.has(node.text)) report(`"${node.text}" is not allowed`);
    if (node.kind === ts.SyntaxKind.ImportKeyword) report('imports are not allowed');
    if (ts.isElementAccessExpression(node) && !ts.isNumericLiteral(node.argumentExpression)) report('computed property access is not allowed');
    if (ts.isIfStatement(node) || ts.isConditionalExpression(node) || ts.isTryStatement(node)) {
      report('conditions and try/catch are not allowed, because they hide failures');
    }

    if (baseUrl && ts.isRegularExpressionLiteral(node) && node.text.replace(/\\/g, '').includes(new URL(baseUrl).host)) {
      report('patterns must not contain the host name, because it differs between environments');
    }

    if (ts.isCallExpression(node)) {
      const method = ts.isPropertyAccessExpression(node.expression) ? node.expression.name.text : '';
      const onPage = ts.isPropertyAccessExpression(node.expression) && node.expression.expression.getText(source) === 'page';
      const name = ts.isIdentifier(node.expression) ? node.expression.text : '';

      if (method === 'catch') report('.catch() is not allowed, because it hides failures');
      if (onPage && (INPUT_METHODS.has(method) || method === 'click')) report(`use a locator, not page.${method}()`);
      if (!onPage && INPUT_METHODS.has(method)) checkInput(node.arguments[0]);
      if (LOCATOR_METHODS.has(method) && !isOnPage(node, method, elements)) unconfirmed = true;

      if (onPage && method === 'goto') {
        const target = node.arguments[0];
        if (!target || !ts.isStringLiteralLike(target)) report('page.goto() needs a literal URL');
        else if (target.text === url) opensUrl = true;
        else if (!jiraText.includes(target.text.toLowerCase())) report(`opens ${target.text}, which is neither the target URL nor in Jira`);
      }
      if (name === 'testData') {
        const argument = node.arguments[0];
        if (node.arguments.length === 1 && ts.isStringLiteral(argument) && /^[A-Z][A-Z0-9_]*$/.test(argument.text)) testData.add(argument.text);
        else report('testData() needs one name in capitals, such as testData("USERNAME")');
      }
      if (name === 'expect' && node.arguments[0] && /\bpage\b/.test(node.arguments[0].getText(source)) && isAwaited(node)) checksPage = true;
    }
    if (ts.isAwaitExpression(node) && /\bpage\b/.test(node.getText(source))) usesPage = true;
    ts.forEachChild(node, visit);
  };

  /** A typed value must come from Jira or from test data, never from the model. */
  const checkInput = (value: ts.Expression | undefined): void => {
    let isKnown = false;
    const inspect = (node: ts.Node): void => {
      if (ts.isCallExpression(node) && node.expression.getText(source) === 'testData') {
        isKnown = true;
        return;
      }
      if (ts.isStringLiteralLike(node)) {
        isKnown = true;
        if (!jiraText.includes(node.text.toLowerCase())) report(`types "${node.text}", which is not in Jira. Use testData("NAME")`);
        return;
      }
      if (ts.isTemplateExpression(node)) report('typed values cannot be built from templates');
      ts.forEachChild(node, inspect);
    };
    if (value) inspect(value);
    if (!isKnown) report('a typed value must be text from Jira or testData("NAME")');
  };

  visit(source);
  if (!usesPage) report('it does nothing on the page');
  if (number === 1 && !opensUrl) report(`it must open ${url}`);
  if (isCheck(step) && !checksPage) report('it must check the page with "await expect(...)"');
  return unconfirmed;
}

const parse = (block: string) => ts.createSourceFile('step.ts', `async () => {\n${block}\n}`, ts.ScriptTarget.Latest, true);

function findSyntaxError(block: string): string | undefined {
  const result = ts.transpileModule(`async () => {\n${block}\n}`, {
    reportDiagnostics: true,
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ES2022 },
  });
  if (result.diagnostics?.length) return ts.flattenDiagnosticMessageText(result.diagnostics[0].messageText, ' ');
  // A block that closes the function early would put code outside its step
  return parse(block).statements.length === 1 ? undefined : 'unbalanced braces';
}

function isAwaited(node: ts.Node): boolean {
  for (let parent = node.parent; parent && !ts.isStatement(parent); parent = parent.parent) {
    if (ts.isAwaitExpression(parent)) return true;
  }
  return false;
}

function isOnPage(call: ts.CallExpression, method: string, elements: DOMElement[]): boolean {
  const quotes = (text: string) => text.replace(/'/g, '"');
  const [first, options] = call.arguments;
  if (!first) return false;

  if (method === 'locator') {
    return ts.isStringLiteralLike(first) && elements.some((el) => quotes(first.text).includes(quotes(el.selector)));
  }

  let wanted: ts.Node | undefined = first;
  if (method === 'getByRole') {
    const name = options && ts.isObjectLiteralExpression(options) ? options.properties.find((p) => p.name?.getText() === 'name') : undefined;
    wanted = name && ts.isPropertyAssignment(name) ? name.initializer : undefined;
  }
  if (!wanted) return false;

  const matches = textMatcher(wanted);
  return elements.some((el) => matches((method === 'getByPlaceholder' ? el.placeholder : el.name) || ''));
}

function textMatcher(node: ts.Node): (text: string) => boolean {
  if (ts.isStringLiteralLike(node)) return (text) => text.toLowerCase().includes(node.text.toLowerCase());
  if (ts.isRegularExpressionLiteral(node)) {
    const end = node.text.lastIndexOf('/');
    try {
      const pattern = new RegExp(node.text.slice(1, end), node.text.slice(end + 1).replace(/[gy]/g, ''));
      return (text) => pattern.test(text);
    } catch {
      return () => false;
    }
  }
  return () => false;
}

const sourceFiles = new Map<string, ts.SourceFile | undefined>();

/** Compiles the spec against the real Playwright project, which catches unknown methods and variables. */
function typeErrors(code: string, key: string): string[] {
  const fileName = path.join(GENERATED_DIR, 'scripts', `${key}.spec.ts`);
  const config = ts.readConfigFile(path.join(FRAMEWORK_DIR, 'tsconfig.json'), ts.sys.readFile);
  const { options } = ts.parseJsonConfigFileContent(config.config, { ...ts.sys, readDirectory: () => [] }, FRAMEWORK_DIR);
  const compilerOptions = { ...options, noEmit: true };
  const host = ts.createCompilerHost(compilerOptions, true);
  const readSource = host.getSourceFile.bind(host);
  host.getCurrentDirectory = () => FRAMEWORK_DIR;
  host.fileExists = (file) => path.resolve(file) === fileName || ts.sys.fileExists(file);
  host.getSourceFile = (file, languageVersion) => {
    if (path.resolve(file) === fileName) return ts.createSourceFile(file, code, languageVersion, true);
    if (!sourceFiles.has(file)) sourceFiles.set(file, readSource(file, languageVersion));
    return sourceFiles.get(file);
  };

  const program = ts.createProgram([fileName], compilerOptions, host);
  const source = program.getSourceFile(fileName);
  return ts.getPreEmitDiagnostics(program, source).map((diagnostic) => {
    const line = source && diagnostic.start !== undefined ? source.getLineAndCharacterOfPosition(diagnostic.start).line : -1;
    const text = line >= 0 ? ` in "${code.split('\n')[line].trim()}"` : '';
    return `${ts.flattenDiagnosticMessageText(diagnostic.messageText, ' ')}${text}`;
  });
}
