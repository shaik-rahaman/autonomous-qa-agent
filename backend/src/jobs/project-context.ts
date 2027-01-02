/** Reads the conventions of the Playwright project, so that generated scripts reuse what it already has. */
import fs from 'fs';
import path from 'path';
import ts from 'typescript';
import { resolveRepoRootFrom } from '../utils/repo-utils';

export interface ProjectCode {
  name: string;
  /** What a script imports it from */
  importPath: string;
  /** How to call it, with types */
  signature: string;
}

export interface ProjectContext {
  config: { file?: string; testDir?: string; browsers: string[] };
  folders: { scripts: string; gherkin: string };
  /** Helper functions a script may call with the page */
  helpers: ProjectCode[];
  /** Helper functions generated scripts do not use, and why */
  skippedHelpers: { name: string; file: string; reason: string }[];
  pageObjects: ProjectCode[];
  /** The project's own "test", when it has fixtures */
  fixtures?: { importPath: string; names: string[] };
  locatorOrder: string[];
  conventions: string[];
}

export const LOCATOR_ORDER = ['Role with name', 'Label', 'Placeholder', 'Test ID', 'ID or name attribute', 'Other CSS'];
const PROJECT_DIR = path.join(resolveRepoRootFrom(__dirname), 'pw-ai-agents');
const SCRIPTS = 'tests/ui/generated/scripts';
const PAGE_FOLDERS = ['pages', 'page-objects', 'pageObjects', 'tests/pages', 'src/pages'];
const FIXTURE_FOLDERS = ['fixtures', 'tests/fixtures'];

const parse = (file: string) => ts.createSourceFile(file, fs.readFileSync(file, 'utf-8'), ts.ScriptTarget.Latest, true);
const isExported = (node: ts.HasModifiers) => !!ts.getModifiers(node)?.some(({ kind }) => kind === ts.SyntaxKind.ExportKeyword);
const withoutTests = (name: string) => name.endsWith('.ts') && !name.endsWith('.d.ts') && !/\.(spec|test)\.ts$/.test(name);

function listFiles(dir: string, folder: string): string[] {
  const full = path.join(dir, folder);
  if (!fs.existsSync(full)) return [];
  return fs.readdirSync(full, { withFileTypes: true }).flatMap((entry) => (entry.isDirectory() ? listFiles(dir, `${folder}/${entry.name}`) : withoutTests(entry.name) ? [`${folder}/${entry.name}`] : []));
}

const takesPage = (parameters: ts.NodeArray<ts.ParameterDeclaration>) => parameters[0]?.type?.getText() === 'Page';
const signatureOf = (name: string, node: ts.SignatureDeclaration) => `${name}(${node.parameters.map((parameter) => parameter.getText()).join(', ')})`;

/** Why a generated script must not call this helper, or undefined. */
function findObstacle(node: ts.FunctionDeclaration): string | undefined {
  const body = node.body?.getText() || '';
  if (!takesPage(node.parameters)) return 'it does not work on a page';
  if (/waitForTimeout/.test(body)) return 'it waits for a fixed time';
  if (/https?:\/\//.test(body)) return 'it opens a fixed address, which ignores the environment';
  if (/\.(evaluate|screenshot|waitForSelector)\b/.test(body)) return 'it does not use locators';
  if (/^(is|has|can)[A-Z]/.test(node.name!.text) || /Promise<boolean>/.test(node.type?.getText() || '')) return 'it only answers yes or no, which a test would ignore';
  if (node.parameters.some((parameter) => /selector/i.test(parameter.name.getText()))) return 'it needs a CSS selector';
  return undefined;
}

export function readProjectContext(dir = PROJECT_DIR): ProjectContext {
  const context: ProjectContext = {
    config: { browsers: [] },
    folders: { scripts: SCRIPTS, gherkin: 'tests/ui/generated/gherkin' },
    helpers: [],
    skippedHelpers: [],
    pageObjects: [],
    locatorOrder: LOCATOR_ORDER,
    conventions: [
      'One script and one feature file per Jira test case, named after its issue key',
      'The test title starts with the issue key, and every Jira step is a test.step',
      'Addresses are relative to the environment, so the same script runs in STAGE and UAT',
      'Values that Jira does not state come from testData("NAME"), never from the script',
      'Checks wait for the page with await expect(...). Fixed waits, conditions and try/catch are not allowed',
    ],
  };

  const config = path.join(dir, 'playwright.config.ts');
  if (fs.existsSync(config)) {
    const code = ts.createPrinter({ removeComments: true }).printFile(parse(config));
    context.config = {
      file: 'playwright.config.ts',
      testDir: code.match(/testDir:\s*["']([^"']+)/)?.[1],
      browsers: [...code.slice(Math.max(0, code.indexOf('projects:'))).matchAll(/\bname:\s*["']([^"']+)/g)].map((match) => match[1]),
    };
  }

  for (const file of listFiles(dir, 'helpers')) {
    const importPath = `@helpers/${file.slice('helpers/'.length).replace(/\.ts$/, '')}`;
    parse(path.join(dir, file)).forEachChild((node) => {
      if (!ts.isFunctionDeclaration(node) || !node.name || !isExported(node)) return;
      const name = node.name.text;
      // Offered to every script on its own terms
      if (name === 'testData') return;
      const reason = findObstacle(node) || (context.helpers.some((helper) => helper.name === name) ? 'another helper has the same name' : undefined);
      if (reason) context.skippedHelpers.push({ name, file, reason });
      else context.helpers.push({ name, importPath, signature: signatureOf(name, node) });
    });
  }

  const fromScripts = (file: string) => path.posix.relative(SCRIPTS, file).replace(/\.ts$/, '');
  for (const file of PAGE_FOLDERS.flatMap((folder) => listFiles(dir, folder))) {
    parse(path.join(dir, file)).forEachChild((node) => {
      if (!ts.isClassDeclaration(node) || !node.name || !isExported(node)) return;
      const constructor = node.members.find(ts.isConstructorDeclaration);
      if (!constructor || constructor.parameters.length !== 1 || !takesPage(constructor.parameters)) return;
      const methods = node.members
        .filter(ts.isMethodDeclaration)
        .filter((method) => !ts.getModifiers(method)?.some(({ kind }) => kind === ts.SyntaxKind.PrivateKeyword || kind === ts.SyntaxKind.ProtectedKeyword))
        .map((method) => signatureOf(method.name.getText(), method));
      context.pageObjects.push({ name: node.name.text, importPath: fromScripts(file), signature: `new ${node.name.text}(page) with ${methods.join(', ') || 'no methods'}` });
    });
  }

  for (const file of FIXTURE_FOLDERS.flatMap((folder) => listFiles(dir, folder))) {
    const code = fs.readFileSync(path.join(dir, file), 'utf-8');
    if (!context.fixtures && /export\s+const\s+test\s*=\s*\w+\.extend\b/.test(code) && /export\s*\{[^}]*\bexpect\b|export\s+\*|export\s+const\s+expect\b/.test(code)) {
      const names = [...code.matchAll(/^\s{2}(\w+):\s*(?:async\b|\[)/gm)].map((match) => match[1]);
      context.fixtures = { importPath: fromScripts(file), names };
    }
  }
  return context;
}
