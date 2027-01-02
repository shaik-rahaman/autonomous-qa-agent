import { DOMElement, DOMResponse } from '../../types';
import { healSemanticLocator } from '../semantic-healer';
import { findReplacement, isLocatorAsserted, preferredLocator, readFailedLocator, replaceLocator } from '../semantic-locator';

const element = (values: Partial<DOMElement>): DOMElement => ({ role: 'button', name: '', selector: '.x', ...values });
const page = (...elements: DOMElement[]): DOMResponse => ({ url: 'https://app.test', elements });
const spec = (body: string) => `import { test, expect } from "@playwright/test";\ntest("a", async ({ page }) => {\n${body}\n});\n`;

describe('the failed locator', () => {
  it.each([
    ["Timeout\n  - waiting for getByRole('button', { name: 'Log in' })\n", "getByRole('button', { name: 'Log in' })"],
    ["strict mode violation: getByRole('button', { name: 'Save (all)' }) resolved to 2 elements:\n 1) <button>", "getByRole('button', { name: 'Save (all)' })"],
    ['waiting for getByRole(\'link\', { name: /admin/i })', "getByRole('link', { name: /admin/i })"],
    ["waiting for locator('#a')", undefined],
    ["waiting for getByRole('row').getByText('x')", undefined],
    ["waiting for getByRole('button').first()", undefined],
  ])('is read from %j', (message, expected) => expect(readFailedLocator(message)).toBe(expected));
});

describe('a replacement', () => {
  it('is made wherever the script uses the locator, whatever its quotes, and nowhere else', () => {
    const code = spec('await page.getByRole("button", { exact: true, name: "Login" }).click();\nawait page.getByText("Login").click();');
    const { code: healed, count } = replaceLocator(code, "getByRole('button', { name: 'Login', exact: true })", 'getByRole("button", { name: "Sign in" })');
    expect(count).toBe(1);
    expect(healed).toContain('await page.getByRole("button", { name: "Sign in" }).click();\nawait page.getByText("Login").click();');
  });

  it('can be a CSS selector, and cannot add other code', () => {
    const code = spec('await page.getByLabel("User").fill("x");');
    expect(replaceLocator(code, "getByLabel('User')", '[name="user"]').code).toContain(String.raw`page.locator("[name=\"user\"]").fill("x")`);
    expect(() => replaceLocator(code, "getByLabel('User')", 'getByLabel("x").click(); process.exit()')).toThrow(/not a locator/);
    expect(() => replaceLocator(code, "getByLabel('User')", 'getByLabel("x"); process.exit()')).toThrow(/not a locator/);
    expect(() => replaceLocator(code, "getByLabel('User')", 'getByRole("a").first()')).toThrow(/not a locator/);
  });

  it('is refused when a check uses the locator, directly or through a variable', () => {
    const locator = "getByRole('heading', { name: 'Home' })";
    expect(isLocatorAsserted(spec('await expect(page.getByRole("heading", { name: "Home" })).toBeVisible();'), locator)).toBe(true);
    expect(isLocatorAsserted(spec('const h = page.getByRole("heading", { name: "Home" });\nawait expect(h).toBeVisible();'), locator)).toBe(true);
    expect(isLocatorAsserted(spec('await page.getByRole("heading", { name: "Home" }).click();'), locator)).toBe(false);
  });
});

describe('the closest element', () => {
  it('has the same role and nearly the same name', () => {
    const found = findReplacement("getByRole('button', { name: 'Logn' })", page(element({ name: 'Login' }), element({ role: 'a', name: 'Logn' }), element({ name: 'Cancel', selector: '.y' })));
    expect(found).toBe('getByRole("button", { name: "Login" })');
  });
  it('is not chosen when two fit equally well, or none does', () => {
    expect(findReplacement("getByRole('button', { name: 'Save' })", page(element({ name: 'Save1' }), element({ name: 'Save2', selector: '.y' })))).toBeUndefined();
    expect(findReplacement("getByRole('button', { name: 'Login' })", page(element({ name: 'Delete everything' })))).toBeUndefined();
  });
  it('is exact when the name is also part of another one', async () => {
    const elements = [element({ name: 'Save' }), element({ name: 'Save as template', selector: '.y' })];
    expect(await healSemanticLocator("getByRole('button', { name: 'Save' })", page(...elements), true)).toEqual({ locator: 'getByRole("button", { name: "Save", exact: true })', strategy: 'closest_match', confidence: 1 });
  });
  it('says how closely it matches', async () => {
    expect(await healSemanticLocator("getByRole('button', { name: 'Logn' })", page(element({ name: 'Login' })), false)).toMatchObject({ strategy: 'closest_match', confidence: 0.8 });
  });
  it('is no fix when it is the same locator', async () => {
    expect(await healSemanticLocator("getByRole('button', { name: 'Save' })", page(element({ name: 'Save' })), false)).toBeUndefined();
  });
});

it('prefers role, label, placeholder and test ID over CSS, and only when they are unique', () => {
  const field = { role: 'input', name: 'x', selector: '[name="u"]' };
  const all = (target: DOMElement, ...others: DOMElement[]) => preferredLocator(target, [target, ...others]);
  expect(all(element({ name: 'Login' }))).toBe('getByRole("button", { name: "Login" })');
  expect(all(element({ ...field, label: 'User', placeholder: 'Name' }))).toBe('getByLabel("User")');
  expect(all(element({ ...field, placeholder: 'Name' }))).toBe('getByPlaceholder("Name")');
  expect(all(element({ ...field, testId: 'user' }))).toBe('getByTestId("user")');
  expect(all(element(field), element({ selector: '.z' }))).toBe('[name="u"]');
  expect(all(element(field), element(field))).toBeUndefined();
});
