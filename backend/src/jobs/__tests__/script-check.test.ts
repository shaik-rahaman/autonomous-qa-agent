import { findScriptProblems } from '../script-check';

const spec = (body: string, top = 'import { test, expect } from "@playwright/test";\nimport { testData } from "@helpers/test-data";', title = 'ZZED-1: Log in') =>
  `${top}\n\ntest(${JSON.stringify(title)}, async ({ page }) => {\n  ${body}\n});\n`;

it('accepts an ordinary edit', () => {
  const body = `const user = page.getByLabel("User");
  for (const [i, name] of ["a", "b"].entries()) console.log(i, name);
  await test.step("log in", async () => { await user.fill(testData("USERNAME")); });
  await expect(user).toHaveValue(/a/i, { timeout: 5000 });`;
  expect(findScriptProblems('ZZED-1', spec(body))).toEqual([]);
});

it.each([
  ['process', 'console.log(process.env);'],
  ['require', 'require("fs");'],
  ['import()', 'await import("fs");'],
  ['a function made from text', '(() => 1).constructor("return 1")();'],
  ['a computed name', 'const k = "constr" + "uctor"; (page as any)[k];'],
  ['a quoted name', 'const { "constructor": c } = page as any;'],
  ['code in the page', 'await page.evaluate(() => 1);'],
  ['another browser', 'await page.context().browser()!.newPage();'],
  ['internals', '(page as any)._connection.toString();'],
  ['files', 'await page.getByLabel("x").setInputFiles("/etc/passwd");'],
  ['a file written', 'await page.screenshot({ path: "/tmp/x.png" });'],
  ['an unknown name', 'await chromium.close();'],
  ['this', 'console.log(this);'],
  ['a name written with an escape', 'console.log(pr\\u006fcess);'],
])('refuses %s', (_name, body) => expect(findScriptProblems('ZZED-1', spec(body))).not.toEqual([]));

it.each([
  ['a module', 'import fs from "fs";\nimport { test } from "@playwright/test";'],
  ['the whole of Playwright', 'import * as pw from "@playwright/test";\nimport { test } from "@playwright/test";'],
  ['a browser', 'import { test, chromium } from "@playwright/test";'],
  ['a renamed browser', 'import { test, chromium as page2 } from "@playwright/test";'],
  ['a file by path', 'import { test } from "../../../../support/qa-test";'],
  ['launch options', 'import { test } from "@playwright/test";\ntest.use({ launchOptions: { executablePath: "/bin/sh" } });'],
])('refuses to import or set up %s', (_name, top) => expect(findScriptProblems('ZZED-1', spec('await page.title();', top))).not.toEqual([]));

it('refuses tests of another issue, no test at all, and code that does not compile', () => {
  expect(findScriptProblems('ZZED-1', spec('await page.title();', undefined, 'ZZED-2: Other'))[0]).toMatch(/must start with "ZZED-1:"/);
  expect(findScriptProblems('ZZED-1', 'const a = 1;')[0]).toMatch(/no test/);
  expect(findScriptProblems('ZZED-1', spec('await page.clickk();')).join()).toMatch(/clickk/);
});
