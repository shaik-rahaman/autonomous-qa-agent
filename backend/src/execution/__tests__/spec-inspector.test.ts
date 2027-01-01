import { inspectSpec, isSelectorAsserted, mapUrls } from '../spec-inspector';

const wrap = (body: string) => `import { test, expect } from '@playwright/test';\ntest("GEN-1: Log in", async ({ page }) => {\n${body}\n});\n`;

it('reads titles, addresses and test data, but not addresses in step titles', () => {
  const code = wrap('await test.step("Open https://jira.test", async () => { await page.goto("./login"); });\nawait expect(page).toHaveURL("./home");\nawait page.locator("#u").fill(testData("USER"));');
  expect(inspectSpec(code)).toEqual({ titles: ['GEN-1: Log in'], urls: ['./login', './home'], hasUnknownUrl: false, testData: ['USER'] });
});

it('reports an address it cannot read and a title it cannot read', () => {
  expect(inspectSpec(wrap('await page.goto(process.env.X!);')).hasUnknownUrl).toBe(true);
  expect(inspectSpec('test(`GEN-${1}`, async () => {});').titles).toEqual(['']);
});

it('replaces only addresses', () => {
  expect(mapUrls('await page.goto("a"); await page.getByText("a").click();', (url) => (url === 'a' ? './b' : undefined))).toBe(
    'await page.goto("./b"); await page.getByText("a").click();'
  );
});

it.each([
  [`await expect(page.locator("[name='u']")).toBeVisible();`, true],
  [`const u = page.locator("[name=\\"u\\"]"); const v = u.first(); await expect.soft(v).toHaveValue('x');`, true],
  [`await page.locator("[name='u']").fill('x'); await expect(page.locator('#other')).toBeVisible();`, false],
])('%s uses the selector in a check: %s', (body, expected) => {
  expect(isSelectorAsserted(wrap(body), '[name="u"]')).toBe(expected);
});
