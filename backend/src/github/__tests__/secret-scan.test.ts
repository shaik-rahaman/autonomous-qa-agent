import { execFileSync } from 'child_process';
import fs from 'fs';
import path from 'path';
import { findSecrets, getKnownSecrets } from '../secret-scan';
import { takeGitHubSettings } from '../../config/github';

// Put together here, so that this file holds no text that looks like a real key
const fake = (...parts: string[]) => parts.join('');

it.each([
  ['a GitHub token', fake('github_', 'pat_', 'A1'.repeat(20))],
  ['a GitHub token', fake('gh', 'p_', 'a1'.repeat(18))],
  ['a Groq or OpenAI key', fake('gs', 'k_', 'a1'.repeat(20))],
  ['an Atlassian token', fake('ATA', 'TT', 'a1'.repeat(20))],
  ['an AWS key', fake('AK', 'IA', 'ABCDEFGH12345678')],
  ['a private key', fake('-----BEGIN RSA ', 'PRIVATE KEY-----')],
  ['a signed token', fake('ey', 'JhbGciOiJIUzI1.eyJzdWIiOiIxMjM0.abc')],
  ['an authorization header', `"Authorization": "Bearer ${'a1'.repeat(12)}"`],
  ['a login in an address', 'await page.goto("https://bob:hunter2@stage.test/");'],
  ['a secret in an address', 'await page.goto("./login?token=abc");'],
  ['a password', 'const password = "hunter2";'],
  ['a password', 'test.step("2. Enter user Admin and password admin123", x)'],
  ['a password', 'test.step("2. Enter password \\"letmein\\"", x)'],
  ['a password', 'Given the password: letmein'],
  ['a value typed into a password field', 'await page.locator("[name=password]").fill("letmein");'],
  ['a value typed into a password field', 'await page.fill("#pwd", "letmein");'],
  ['a value typed into a password field', 'const field = page.getByLabel("Password");\nawait field.fill("letmein");'],
  ['a value typed into a password field', 'await page.getByPlaceholder("API key").pressSequentially("letmein", { delay: 5 });'],
])('finds %s without repeating it', (kind, text) => {
  const found = findSecrets(text);
  expect(found.map((finding) => finding.kind)).toContain(kind);
  expect(Object.keys(found[0]).sort()).toEqual(['kind', 'line']);
});

it.each([
  'await page.locator("[name=\\"password\\"]").fill(testData("PASSWORD"));',
  'await page.getByLabel("Password:").fill(testData("PASSWORD"));',
  'await page.getByLabel("Username").fill("Admin");',
  'await page.getByPlaceholder("Password").click();',
  'test.step("2. Enter a valid password and click Login", async () => {});',
  'test.step("3. Expected result: The password field is empty", async () => {});',
  'const password = testData("PASSWORD");',
  '// checksum: 0123456789abcdef',
  'await expect(page).toHaveURL("./dashboard?tab=2");',
])('accepts %s', (text) => expect(findSecrets(text)).toEqual([]));

it('finds configured values anywhere, and every other use of a typed password', () => {
  const known = getKnownSecrets({ STAGE_TEST_DATA_PASSWORD: 's3cr"et', JIRA_API_TOKEN: 'jira-value', TEST_DATA_USERNAME: 'Admin', HOME: '/home/bob', LLM_KEY: undefined }, 'own-token');
  expect(known.sort()).toEqual(['jira-value', 'own-token', 's3cr"et']);
  expect(findSecrets('a\nb jira-value\nc "s3cr\\"et"\nAdmin', known)).toEqual([2, 3].map((line) => ({ line, kind: 'a configured password or key' })));
  expect(findSecrets('// uses letmein\nawait page.fill("#password", "letmein");').map(({ line }) => line)).toEqual([1, 2]);
});

it('does not stop the helper files of the Playwright project', () => {
  const root = path.resolve(__dirname, '../../../../pw-ai-agents');
  for (const file of ['helpers/test-data.ts', 'support/qa-test.ts']) expect(findSecrets(fs.readFileSync(path.join(root, file), 'utf-8'))).toEqual([]);
});

it('takes the token out of the environment, so that no test process inherits it', () => {
  const token = fake('github_', 'pat_', 'A1'.repeat(10));
  process.env.GITHUB_TOKEN = token;
  expect(takeGitHubSettings()).toEqual({ repository: 'shaik-rahaman/autonomous-qa-agent', token });
  expect(execFileSync(process.execPath, ['-p', 'process.env.GITHUB_TOKEN'], { encoding: 'utf-8' }).trim()).toBe('undefined');

  const classic = takeGitHubSettings({ GITHUB_TOKEN: fake('gh', 'p_', 'x'.repeat(36)) });
  expect(classic.token).toBeUndefined();
  expect(classic.problem).toMatch(/fine-grained/);
  expect(takeGitHubSettings({}).problem).toMatch(/Set GITHUB_TOKEN/);
  expect(takeGitHubSettings({ GITHUB_TOKEN: token, GITHUB_REPOSITORY: 'https://github.com/a/b' })).toMatchObject({ problem: expect.stringMatching(/owner\/name/) });
});

it('Git ignores the records of pull requests', () => {
  expect(execFileSync('git', ['check-ignore', path.resolve(__dirname, '../../../data/publications/x.json')], { encoding: 'utf-8' })).toContain('publications');
});
