import { readTestSteps, TestStep } from '../../jira/test-steps';
import { readStepCode } from '../../llm/step-code.service';
import { buildGherkin } from '../gherkin-builder';
import { buildSpec } from '../spec-builder';

const url = 'https://app.test/login';
const elements = [
  { name: 'Username', selector: '[name="username"]', role: 'input', placeholder: 'Username' },
  { name: 'Login', selector: '.btn', role: 'button' },
];
const steps: TestStep[] = [
  { kind: 'action', text: 'Open "login" (page' },
  { kind: 'action', text: 'Enter username bob' },
  { kind: 'action', text: 'Click Login And wait' },
  { kind: 'expected', text: 'Dashboard is shown' },
];
const good = [
  `await page.goto("${url}", { waitUntil: "domcontentloaded" });`,
  'await page.locator("[name=\'username\']").fill("bob");',
  'await page.getByRole("button", { name: /login/i }).click();',
  'await expect(page.getByRole("heading", { name: "Dashboard" })).toBeVisible();',
];

/** Builds the spec with one step's code replaced. */
function build(step = 0, code = '', baseUrl?: string) {
  const blocks = new Map(good.map((line, i) => [i + 1, i + 1 === step ? code : line]));
  return buildSpec({ key: 'GEN-1', summary: 'Log in', notes: '', url, baseUrl, steps, elements, blocks });
}

it('builds a spec that has every Jira step word for word and compiles', () => {
  const spec = build();
  expect(spec.problems).toEqual([]);
  expect(spec.testData).toEqual([]);
  expect(spec.unconfirmedSteps).toEqual([4]);
  expect(spec.code.match(/test\.step\((".*"), async/g)).toEqual([
    'test.step("1. Open \\"login\\" (page", async',
    'test.step("2. Enter username bob", async',
    'test.step("3. Click Login And wait", async',
    'test.step("4. Expected result: Dashboard is shown", async',
  ]);
});

it('asks for a value Jira does not state', () => {
  const spec = build(2, 'await page.locator("[name=\'username\']").fill(testData("USERNAME"));');
  expect(spec.problems).toEqual([]);
  expect(spec.testData).toEqual(['USERNAME']);
  expect(spec.code).toContain('import { testData } from "@helpers/test-data";');
});

it.each([
  ['a missing step', 3, '', /Step 3: no code/],
  ['a step that does nothing', 3, '// done', /Step 3: it does nothing/],
  ['a step that does not open the page', 1, 'await expect(page).toHaveURL("x");', /must open/],
  ['another site', 1, `await page.goto("${url}"); await page.goto("https://evil.test");`, /evil\.test/],
  ['an invented value', 2, 'await page.locator("#u").fill("admin123");', /"admin123", which is not in Jira/],
  ['an invented value in a variable', 2, 'const u = "admin"; await page.locator("#u").fill(u);', /typed value must be/],
  ['an expected result that is not checked', 4, 'await page.getByText("Dashboard").click();', /must check/],
  ['a check that is not awaited', 4, 'await page.title(); expect(page.getByText("x")).toBeVisible();', /must check/],
  ['a hidden failure', 3, 'try { await page.locator(".btn").click(); } catch {}', /hide failures/],
  ['a caught failure', 3, 'await page.locator(".btn").click().catch(() => {});', /hides failures/],
  ['a skipped action', 3, 'if (await page.locator(".btn").isVisible()) { await page.locator(".btn").click(); }', /hide failures/],
  ['access to the machine', 3, 'await page.locator(".btn").click(); process.exit(0);', /"process" is not allowed/],
  ['a dynamic import', 3, 'await page.title(); await import("fs");', /imports are not allowed/],
  ['hidden access', 3, 'await page["evaluate"]("1");', /computed property/],
  ['mocked responses', 3, 'await page.route("**", (r) => r.fulfill({}));', /"route" is not allowed/],
  ['a syntax error', 3, 'await page.locator(".btn".click();', /syntax error/],
  ['code outside its step', 3, 'await page.title(); }; async () => {', /unbalanced braces/],
  ['an unknown method', 3, 'await page.locator("#login").press_it();', /press_it/],
  ['a variable of another step', 3, 'await button.click(); await page.title();', /button/],
])('rejects %s', (_case, step, code, problem) => {
  expect(build(step, code).problems.join('\n')).toMatch(problem);
});

it('reads the code of each step from the answer', () => {
  const blocks = readStepCode('```ts\n### 1\nawait a();\n\n### Step 2: Click\nawait b();\nawait c();\n```');
  expect([...blocks]).toEqual([[1, 'await a();'], [2, 'await b();\nawait c();']]);
});

it('writes Gherkin with every step word for word', () => {
  const parsed = readTestSteps('1. Open the page\n2. Click Save\n3. Verify it is saved\nExpected Result: Saved\n4. Close').steps;
  expect(buildGherkin('GEN-1', 'Save', parsed).split('\n').slice(3)).toEqual([
    '  Scenario: GEN-1 Save',
    '    Given Open the page',
    '    When Click Save',
    '    Then Verify it is saved',
    '    And Saved',
    '    When Close',
  ]);
});

it('writes addresses relative to the environment, so that one script runs in all of them', () => {
  const baseUrl = 'https://app.test/';
  const spec = build(4, 'await expect(page).toHaveURL("https://app.test/home");', baseUrl);
  expect(spec.problems).toEqual([]);
  expect(spec.code).toContain('page.goto("./login", {');
  expect(spec.code).toContain('toHaveURL("./home")');
  expect(build(4, 'await expect(page).toHaveURL(/app\\.test\\/home/);', baseUrl).problems).toEqual([expect.stringContaining('host name')]);
});

it('checks a result that Jira states twice once, under both texts', () => {
  const check = good[3];
  const twice: TestStep[] = [...steps.slice(0, 3), { kind: 'action', text: 'Verify the dashboard is shown' }, steps[3]];
  const make = (last: string) => buildSpec({ key: 'GEN-1', summary: 'Log in', notes: '', url, steps: twice, elements, blocks: new Map([...good.slice(0, 3), check, last].map((line, i) => [i + 1, line])) });
  const same = make(check);
  expect(same.problems).toEqual([]);
  expect(same.code).toContain('test.step("4. Verify the dashboard is shown / 5. Expected result: Dashboard is shown", async');
  expect(same.code.split(check)).toHaveLength(2);

  const other = make('await expect(page).toHaveURL("https://app.test/home");');
  expect(other.code.match(/test\.step\(/g)).toHaveLength(5);
  // A repeated action is not a repeated check
  const typed = buildSpec({ key: 'GEN-1', summary: 'Log in', notes: '', url, steps: [steps[0], steps[2], steps[2], steps[3]], elements, blocks: new Map([good[0], good[2], good[2], check].map((line, i) => [i + 1, line])) });
  expect(typed.code.match(/test\.step\(/g)).toHaveLength(4);
});

it('refuses a sign-in step that only opens the page', () => {
  const page = [...elements, { name: 'Password', selector: '[name="password"]', role: 'input', type: 'password' }];
  const open = `await page.goto("${url}");`;
  const sign = (code: string) =>
    buildSpec({ key: 'GEN-1', summary: 'Search', notes: '', url, steps: [{ kind: 'action', text: 'Login to the application' }], elements: page, blocks: new Map([[1, code]]) }).problems;
  expect(sign(open)).toEqual(['Step 1: it must sign in, by filling in the username and the password and pressing the button']);
  expect(sign(`${open} await page.getByPlaceholder("Username").fill(testData("USERNAME")); await page.locator("[name='password']").fill(testData("PASSWORD"));`)).toEqual([]);
});
