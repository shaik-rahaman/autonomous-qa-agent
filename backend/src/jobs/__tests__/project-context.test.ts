import fs from 'fs';
import os from 'os';
import path from 'path';
import { readProjectContext } from '../project-context';
import { buildSpec } from '../spec-builder';

it('reads the real project', () => {
  const context = readProjectContext();
  expect(context.config).toEqual({ file: 'playwright.config.ts', testDir: './tests', browsers: ['chromium'] });
  expect(context.pageObjects).toEqual([]);
  expect(context.fixtures).toBeUndefined();
  expect(context.skippedHelpers.find(({ name }) => name === 'gotoAndWait')?.reason).toMatch(/fixed time/);
  expect(context.helpers.map(({ name }) => name)).not.toContain('logout');
});

it('finds page objects, fixtures and helpers', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'project-'));
  const write = (name: string, text: string) => (fs.mkdirSync(path.dirname(path.join(dir, name)), { recursive: true }), fs.writeFileSync(path.join(dir, name), text));
  write('pages/login.page.ts', 'import { Page } from "@playwright/test";\nexport class LoginPage {\n  constructor(private page: Page) {}\n  async logIn(user: string) {}\n  private hidden() {}\n}');
  write('fixtures/index.ts', 'import { test as base } from "@playwright/test";\nexport const test = base.extend({\n  loginPage: async ({ page }, use) => {},\n});\nexport { expect } from "@playwright/test";');
  write('helpers/menu.ts', 'import { Page } from "@playwright/test";\nexport async function openMenu(page: Page, name: string) { await page.getByRole("link", { name }).click(); }');
  const context = readProjectContext(dir);
  fs.rmSync(dir, { recursive: true });
  expect(context.pageObjects).toEqual([{ name: 'LoginPage', importPath: '../../../../pages/login.page', signature: 'new LoginPage(page) with logIn(user: string)' }]);
  expect(context.fixtures).toEqual({ importPath: '../../../../fixtures/index', names: ['loginPage'] });
  expect(context.helpers).toEqual([{ name: 'openMenu', importPath: '@helpers/menu', signature: 'openMenu(page: Page, name: string)' }]);
});

describe('generated code', () => {
  const url = 'https://app.test/';
  const elements = [{ role: 'button', name: 'Login', selector: '.btn.primary' }];
  const build = (code: string) =>
    buildSpec({ key: 'GEN-1', summary: 'Menu', notes: '', url, steps: [{ kind: 'action', text: 'Open Admin' }], elements, blocks: new Map([[1, `await page.goto("${url}"); ${code}`]]), project: { ...readProjectContext(), helpers: [{ name: 'isLoggedIn', importPath: '@helpers/auth', signature: '' }] } });

  it('imports the project code it uses', () => {
    const spec = build('await isLoggedIn(page);');
    expect(spec.problems).toEqual([]);
    expect(spec.code).toContain('import { isLoggedIn } from "@helpers/auth";');
  });
  it('cannot pass invented values to project code', () => expect(build('await isLoggedIn(page, "secret1");').problems.join()).toMatch(/"secret1", which is not in Jira/));
  it('must not use XPath, or a class when the element has a name', () => {
    expect(build('await page.locator("//button").click();').problems.join()).toMatch(/XPath/);
    expect(build('await page.locator(".btn.primary").click();').problems.join()).toMatch(/use page\.getByRole\("button", \{ name: "Login" \}\)/);
  });
});
