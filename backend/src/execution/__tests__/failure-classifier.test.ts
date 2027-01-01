import { classifyFailure } from '../failure-classifier';

const classify = (errors: string[], httpStatus?: number) => classifyFailure({ errors: [], specs: [{ title: 't', file: 'f', errors }], httpStatus });
const TIMEOUT = 'Test timeout of 30000ms exceeded.';

it.each([
  ['missing element', [TIMEOUT, "Error: locator.click: Test timeout of 30000ms exceeded.\nCall log:\n  - waiting for locator('#x')"], 'locator', true],
  ['ambiguous element', ["Error: locator.click: Error: strict mode violation: getByText('a') resolved to 2 elements"], 'locator', true],
  ['failed check', ['Error: \x1b[2mexpect(\x1b[22mlocator).toBeVisible() failed\nError: element(s) not found\nCall log:\n  - waiting for getByText(1)'], 'assertion', false],
  ['soft check before a missing element', ['Error: expect.soft(received).toBe(expected)', "locator.click: Timeout\n - waiting for locator('#x')"], 'assertion', false],
  ['ambiguous element in a check', ['Error: expect(locator).toBeVisible() failed\nstrict mode violation: resolved to 2 elements'], 'locator', false],
  ['disabled button', ["Error: locator.click: Timeout\n - waiting for locator('#x')\n - locator resolved to <button disabled>\n - element is not enabled"], 'application', false],
  ['unreachable page', ['Error: page.goto: net::ERR_CONNECTION_REFUSED at http://x'], 'application', false],
  ['missing test data', ['Error: Test data is missing. Set TEST_DATA_X'], 'script', false],
  ['wrong code', ['ReferenceError: foo is not defined'], 'script', false],
  ['anything else', ['Error: boom'], 'unknown', false],
])('%s', (_name, errors, category, canHeal) => {
  expect(classify(errors)).toMatchObject({ category, canHeal });
});

it('blames the application when it returned a server error, even if an element is missing', () => {
  const failure = classify(["locator.click: Timeout\n - waiting for locator('#x')"], 503);
  expect(failure).toMatchObject({ category: 'application', canHeal: false });
  expect(failure.message).toContain('HTTP 503');
});

it('ignores neighbouring source lines and shows the useful error', () => {
  const failure = classify([TIMEOUT, "Error: locator.click: Timeout\n - waiting for locator('#x')\n\n  11 |  await expect(page).toBe(1);\n> 12 |  await page.click();\n    at /a/b.ts:12:3"]);
  expect(failure.category).toBe('locator');
  expect(failure.message).toBe("locator.click: Timeout\n - waiting for locator('#x')");
});

it('treats a run without tests as a script problem', () => {
  expect(classifyFailure({ errors: ['SyntaxError: x'], specs: [] })).toMatchObject({ category: 'script', message: 'SyntaxError: x' });
});
