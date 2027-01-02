/** The whole application with its real routes, guard, stores and services. Nothing outside is called. */
import axios, { AxiosInstance } from 'axios';
import fs from 'fs';
import { Server } from 'http';
import { AddressInfo } from 'net';
import os from 'os';
import path from 'path';
import { createApp } from '../app';
import { AuthServices } from '../api/auth-routes';
import { findRule, Role } from '../auth/permissions';
import { FakeGitHub } from '../github/__mocks__/fake-github';
import { GitHubClient } from '../github/github.client';
import { runWithLangChain } from '../orchestrator/langchain.orchestrator';
import { readRunReport } from '../execution/run-artifacts';
import { FileManager } from '../utils/file-manager';
import { resolvePwAiAgentsGeneratedDir } from '../utils/repo-utils';

jest.mock('../orchestrator/langchain.orchestrator', () => ({ runWithLangChain: jest.fn() }));
jest.mock('../execution/run-artifacts', () => ({ ...jest.requireActual('../execution/run-artifacts'), readRunReport: jest.fn() }));
jest.setTimeout(30_000);

const PASSWORD = 'correct horse battery';
const KEY = 'ZZAPP-1';
const ROLES: Record<string, Role> = { ada: 'administrator', quinn: 'qa-engineer', rita: 'reviewer' };
const run = runWithLangChain as unknown as jest.Mock;
const before = { ...process.env };
let folder: string;
let server: Server;
let base: string;
let auth: AuthServices;
let app: ReturnType<typeof createApp>;
let github: FakeGitHub;

const client = (cookie?: string): AxiosInstance => axios.create({ baseURL: base, validateStatus: () => true, maxRedirects: 0, headers: cookie ? { Cookie: cookie } : {} });
const signIn = async (username: string, password = PASSWORD) => {
  const response = await client().post('/api/auth/login', { username, password });
  return { response, cookie: response.headers['set-cookie']?.[0].split(';')[0] };
};
const as = async (username: string) => client((await signIn(username)).cookie);
const actions = () => auth.audit.read(100).entries.map(({ actor, action }) => `${actor} ${action}`);

async function start() {
  app = createApp({ gitHub: { repository: 'owner/repo', token: 'x' }, gitHubClient: new GitHubClient('owner/repo', 'x', github.url), dataFolder: folder });
  auth = app.locals.auth;
  await new Promise<void>((resolve) => (server = app.listen(0, '127.0.0.1', resolve)));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
}
const stop = () => new Promise((resolve) => server.close(resolve));
const removeFiles = () =>
  ['scripts', 'gherkin'].forEach((name) => {
    const dir = path.join(resolvePwAiAgentsGeneratedDir(path.join(__dirname, '../auth')), name);
    fs.readdirSync(dir).filter((file) => file.startsWith('ZZAPP-')).forEach((file) => fs.rmSync(path.join(dir, file)));
  });

beforeEach(async () => {
  for (const method of ['log', 'warn', 'error'] as const) jest.spyOn(console, method).mockImplementation(() => undefined);
  removeFiles();
  process.env.STAGE_BASE_URL = 'https://stage.test/';
  folder = fs.mkdtempSync(path.join(os.tmpdir(), 'app-'));
  github = new FakeGitHub();
  await github.start();
  await start();
  for (const [username, role] of Object.entries(ROLES)) await auth.users.create({ username, name: username, role, password: PASSWORD }, false);
  run.mockReset();
});
afterEach(async () => {
  await stop();
  await github.stop();
  removeFiles();
  fs.rmSync(folder, { recursive: true, force: true });
  process.env = { ...before };
  jest.restoreAllMocks();
});

/** Every route of the running application, as [method, path]. */
function listRoutes(): [string, string][] {
  const found: [string, string][] = [];
  const walk = (stack: any[], prefix: string) =>
    stack.forEach((layer) => {
      if (layer.route) Object.keys(layer.route.methods).forEach((method) => found.push([method.toUpperCase(), prefix + layer.route.path]));
      else if (layer.handle?.stack) walk(layer.handle.stack, /\\\/api/.test(layer.regexp.source) ? '/api' : /\\\/report/.test(layer.regexp.source) ? '/report' : prefix);
    });
  walk((app as any)._router.stack, '');
  return found;
}

describe('without signing in', () => {
  const PUBLIC = ['GET /', 'GET /api/health', 'GET /api/auth/session', 'POST /api/auth/login'];

  it('every route is refused, except those needed to sign in', async () => {
    const routes = listRoutes();
    expect(routes.length).toBeGreaterThan(40);
    for (const [method, route] of routes) {
      const { status } = await client().request({ method, url: route.replace(/:\w+/g, 'x'), data: {} });
      if (PUBLIC.includes(`${method} ${route}`)) expect([route, status]).not.toEqual([route, 403]);
      else expect([method, route, status]).toEqual([method, route, 401]);
    }
    expect((await client().get('/report/exec-1/index.html')).status).toBe(401);
    expect(run).not.toHaveBeenCalled();
  });

  it('a made-up cookie is refused', async () => {
    expect((await client('qa_session=made-up').get('/api/jobs')).status).toBe(401);
  });
});

it('every route that changes something has a rule of its own', () => {
  const routes = listRoutes().filter(([method, route]) => method !== 'GET' && route !== '/api/auth/login');
  expect(routes.filter(([method, route]) => !findRule(method, route.replace('/api', '').replace(/:\w+/g, 'x')).isListed)).toEqual([]);
});

describe('signing in', () => {
  it('sets a cookie that scripts and other websites cannot use, and never returns the hash', async () => {
    const { response, cookie } = await signIn('Quinn');
    expect(response.headers['set-cookie']![0]).toMatch(/^qa_session=[\w-]{43}; Path=\/; HttpOnly; SameSite=Strict$/);
    expect(response.data.user).toMatchObject({ username: 'quinn', role: 'qa-engineer', permissions: ['view', 'run-tests'] });
    expect(JSON.stringify(response.data)).not.toMatch(/scrypt|passwordHash/);
    expect((await client(cookie).get('/api/auth/session')).data.user.username).toBe('quinn');
    process.env.APP_ORIGIN = 'https://qa.example.test';
    expect((await signIn('quinn')).response.headers['set-cookie']![0]).toContain('Secure');
  });

  it('gives the same answer for a wrong password, an unknown username and an inactive account', async () => {
    await auth.users.change(auth.users.findByUsername('rita')!.id, { isActive: false });
    const answers = [await signIn('quinn', 'wrong'), await signIn('nobody'), await signIn('rita')].map(({ response }) => [response.status, response.data]);
    expect(new Set(answers.map((answer) => JSON.stringify(answer))).size).toBe(1);
    expect(answers[0][0]).toBe(401);
    expect(actions().slice(0, 3)).toEqual(['rita sign-in-failed', 'unknown sign-in-failed', 'quinn sign-in-failed']);
  });

  it('is blocked after five failures, also for the right password', async () => {
    await Promise.all(Array.from({ length: 5 }, () => signIn('quinn', 'wrong')));
    const { response } = await signIn('quinn');
    expect(response.status).toBe(429);
    expect(response.headers['retry-after']).toBeDefined();
  });

  it('ends with signing out, and for everyone after a restart', async () => {
    const [one, two] = [await as('quinn'), await as('quinn')];
    await one.post('/api/auth/logout');
    expect((await one.get('/api/jobs')).status).toBe(401);
    expect((await two.get('/api/jobs')).status).toBe(200);
    const { cookie } = await signIn('quinn');
    await stop();
    await start();
    expect((await client(cookie).get('/api/jobs')).status).toBe(401);
    expect((await signIn('quinn')).response.status).toBe(200);
  });

  it('asks for setup while there are no accounts', async () => {
    await stop();
    fs.rmSync(path.join(folder, 'users'), { recursive: true });
    await start();
    expect((await client().get('/api/auth/session')).data).toEqual({ needsSetup: true });
  });
});

it('other websites can neither send requests nor read answers', async () => {
  const quinn = await as('quinn');
  for (const Origin of ['https://evil.test', 'null', 'http://localhost:4000']) {
    expect((await quinn.post('/api/jobs/execute', { issueKeys: [KEY], environment: 'STAGE' }, { headers: { Origin } })).status).toBe(403);
    expect((await client().post('/api/auth/login', { username: 'quinn', password: PASSWORD }, { headers: { Origin } })).status).toBe(403);
    expect((await quinn.get('/api/jobs', { headers: { Origin } })).headers['access-control-allow-origin']).toBeUndefined();
  }
  for (const Origin of ['http://localhost:5173', base]) expect((await quinn.post('/api/auth/logout', {}, { headers: { Origin } })).status).not.toBe(403);
});

describe('roles', () => {
  const REQUESTS: [string, string, object, string[]][] = [
    ['POST', '/api/jobs/generate', {}, ['ada', 'quinn']],
    ['POST', '/api/jobs/execute', {}, ['ada', 'quinn']],
    ['POST', '/api/jobs/x/cancel', {}, ['ada', 'quinn']],
    ['POST', '/api/generate-test', {}, ['ada', 'quinn']],
    ['POST', '/api/execute', {}, ['ada', 'quinn']],
    ['POST', '/api/Execute/', {}, ['ada', 'quinn']],
    ['POST', '/api/scripts/execute', {}, ['ada']],
    ['POST', '/api/healing-lab/run', {}, ['ada']],
    ['POST', '/api/executions', {}, ['ada']],
    ['POST', '/api/reviews/x/approve', {}, ['ada', 'rita']],
    ['POST', '/api/reviews/x/reject', { comment: 'x' }, ['ada', 'rita']],
    ['POST', '/api/github/preview', {}, ['ada', 'rita']],
    ['POST', '/api/github/check', {}, ['ada', 'rita']],
    ['POST', '/api/github/pull-requests', {}, ['ada', 'rita']],
    ['GET', '/api/users', {}, ['ada']],
    ['POST', '/api/users', {}, ['ada']],
    ['PATCH', '/api/users/x', {}, ['ada']],
    ['GET', '/api/audit', {}, ['ada']],
    ['GET', '/api/debug/env', {}, ['ada']],
    ['GET', '/api/jobs', {}, ['ada', 'quinn', 'rita']],
    ['GET', '/api/reviews', {}, ['ada', 'quinn', 'rita']],
    ['GET', '/api/healings', {}, ['ada', 'quinn', 'rita']],
    ['GET', '/report/x', {}, ['ada', 'quinn', 'rita']],
  ];

  it('allow only what they should', async () => {
    const people = { ada: await as('ada'), quinn: await as('quinn'), rita: await as('rita') };
    for (const [method, url, data, allowed] of REQUESTS) {
      for (const [name, http] of Object.entries(people)) {
        const { status, data: body } = await http.request({ method, url, data });
        expect([method, url, name, status === 403 && body.code === 'not-allowed' ? 'refused' : 'allowed']).toEqual([method, url, name, allowed.includes(name) ? 'allowed' : 'refused']);
      }
    }
    expect(run).not.toHaveBeenCalled();
    expect(github.writes.filter((entry) => !/refs|pulls/.test(entry))).toEqual([]);
    expect([...github.branches.keys()]).toEqual(['main']);
    expect(actions()).toContain('rita refused');
  });

  it('apply at once when an administrator changes them', async () => {
    const [ada, quinn] = [await as('ada'), await as('quinn')];
    const { id } = auth.users.findByUsername('quinn')!;
    await ada.patch(`/api/users/${id}`, { role: 'reviewer' });
    expect((await quinn.post('/api/jobs/execute', {})).status).toBe(403);
    await ada.patch(`/api/users/${id}`, { isActive: false });
    expect((await quinn.get('/api/jobs')).status).toBe(401);
  });
});

it('a new account must choose its own password first, which signs it out elsewhere', async () => {
  const ada = await as('ada');
  const created = await ada.post('/api/users', { username: 'nils', name: 'Nils', role: 'qa-engineer', password: 'first password 1' });
  expect(created).toMatchObject({ status: 201, data: { username: 'nils', mustChangePassword: true } });
  expect(created.data.passwordHash).toBeUndefined();

  const { cookie } = await signIn('nils', 'first password 1');
  const elsewhere = client((await signIn('nils', 'first password 1')).cookie);
  const nils = client(cookie);
  expect(await nils.get('/api/jobs')).toMatchObject({ status: 403, data: { code: 'password-change-needed' } });
  expect((await nils.post('/api/auth/password', { currentPassword: 'wrong', newPassword: PASSWORD })).status).toBe(400);
  expect((await nils.post('/api/auth/password', { currentPassword: 'first password 1', newPassword: 'first password 1' })).status).toBe(400);
  const changed = await nils.post('/api/auth/password', { currentPassword: 'first password 1', newPassword: PASSWORD });
  expect(changed.status).toBe(200);
  expect((await client(changed.headers['set-cookie']![0].split(';')[0]).get('/api/jobs')).status).toBe(200);
  expect((await elsewhere.get('/api/jobs')).status).toBe(401);
  expect(JSON.stringify(auth.audit.read(100))).not.toMatch(/first password|correct horse/);
});

it('nothing is started when the activity log cannot be written', async () => {
  const quinn = await as('quinn');
  jest.spyOn(auth.audit, 'add').mockImplementation(() => {
    throw new Error('disk full');
  });
  const { status, data } = await quinn.post('/api/jobs/execute', { issueKeys: [KEY], environment: 'STAGE' });
  expect([status, data.error]).toEqual([503, expect.stringContaining('nothing was done')]);
  expect((await quinn.get('/api/jobs')).data.jobs).toEqual([]);
});

it('from run to healing, approval and pull request, each step carries the name of the person', async () => {
  const code = (selector: string) => `import { test } from "@playwright/test";\n\ntest("${KEY}: Log in", async ({ page }) => {\n  await page.goto("./login");\n  await page.click("${selector}");\n});\n`;
  const original = FileManager.saveCheckedTest(KEY, code('#old'), `Feature: ${KEY}`).code;
  const healed = original.replace('#old', '#new');
  const failure = { category: 'locator', message: 'not found' };
  (readRunReport as jest.Mock).mockReturnValue({ errors: [], specs: [{ title: `${KEY}: Log in`, file: 'f', errors: [] }] });
  run.mockResolvedValue({
    id: 'exec-2-new', status: 'passed', errors: [], healed: true,
    original: { id: 'exec-1-old', status: 'failed', failure, originalSelector: '#old', newSelector: '#new', copy: { originalCode: original, healedCode: healed } },
  });
  const [quinn, rita, ada] = [await as('quinn'), await as('rita'), await as('ada')];

  const started = await quinn.post('/api/jobs/execute', { issueKeys: [KEY], environment: 'STAGE' });
  expect(started.data.actor).toBe('quinn');
  let job = started.data;
  while (job.status === 'running') job = (await quinn.get(`/api/jobs/${job.id}`)).data;
  const { reviewId, outcome } = job.items[0];
  expect(outcome).toBe('passed-awaiting-review');

  // Neither the person who ran it, nor a publication before approval
  expect((await quinn.post(`/api/reviews/${reviewId}/approve`)).status).toBe(403);
  expect((await rita.post('/api/github/preview', { issueKeys: [KEY] })).data.items[0].problem).toMatch(/only its healed copy passed/);

  const approved = await rita.post(`/api/reviews/${reviewId}/approve`, { comment: 'same button' });
  expect(approved.data.history.map(({ actor, action }: any) => `${actor} ${action}`)).toEqual(['system created', 'rita approved', 'system applied']);

  const { data: preview } = await rita.post('/api/github/preview', { issueKeys: [KEY] });
  expect(preview.body).toContain('rita checked these exact files');
  // Another person has to check it themselves
  const confirm = { issueKeys: [KEY], previewId: preview.id, confirmed: true };
  expect((await quinn.post('/api/github/pull-requests', confirm)).status).toBe(403);
  expect((await ada.post('/api/github/pull-requests', confirm)).status).toBe(409);
  expect(github.pulls).toEqual([]);
  const published = await rita.post('/api/github/pull-requests', confirm);
  expect(published).toMatchObject({ status: 201, data: { history: [{ actor: 'rita', action: 'confirmed' }, { actor: 'system' }, { actor: 'system' }] } });
  expect(github.branches.get('main')).toBeDefined();
  expect(github.pulls).toHaveLength(1);

  const log = (await ada.get('/api/audit')).data;
  expect(log.problem).toBeUndefined();
  const names = log.entries.map(({ actor, action }: any) => `${actor} ${action}`);
  for (const entry of ['quinn run-tests', 'quinn refused', 'rita approve-healing', 'ada create-pull-request-failed', 'rita create-pull-request']) expect(names).toContain(entry);
  expect(JSON.stringify(log)).not.toContain('same button');

  // An approval that is edited on disk no longer counts
  await stop();
  const file = path.join(folder, 'reviews', `${reviewId}.json`);
  fs.writeFileSync(file, fs.readFileSync(file, 'utf-8').replace('same button', 'forged'));
  await start();
  github.pulls = [];
  expect((await (await as('rita')).post('/api/github/preview', { issueKeys: [KEY] })).data.items[0].problem).toMatch(/changed outside the app/);
});

describe('the script library', () => {
  const code = `import { test, expect } from "@playwright/test";\n\ntest("${KEY}: Log in", async ({ page }) => {\n  await page.goto("./");\n  await expect(page.getByText("Home")).toBeVisible();\n});\n`;
  const dir = path.join(resolvePwAiAgentsGeneratedDir(path.join(__dirname, '../auth')), 'scripts');

  it('lists scripts with what they need before publishing, to everyone signed in', async () => {
    FileManager.saveCheckedTest(KEY, code, 'Feature: Log in');
    const { data } = await (await as('rita')).get('/api/scripts');
    expect(data.scripts.find(({ key }: any) => key === KEY)).toMatchObject({ summary: 'Log in', isEdited: false, publishing: { canPublish: false, problem: expect.stringMatching(/has not been run/) } });
  });

  it('says that a script with a password cannot be published, before anyone runs it', async () => {
    FileManager.saveCheckedTest(KEY, code.replace('await expect', 'await page.getByPlaceholder("Password").fill("zebra-4471");\n  await expect'), 'Feature: Log in');
    const { data } = await (await as('rita')).get('/api/scripts');
    const { publishing } = data.scripts.find(({ key }: any) => key === KEY);
    expect(publishing).toMatchObject({ canPublish: false, problem: expect.stringMatching(/contains a password.*Generate it again/) });
    expect(JSON.stringify(data)).not.toContain('zebra-4471');
  });

  it('saves an edit with a backup, and refuses an outdated one', async () => {
    FileManager.saveCheckedTest(KEY, code, 'Feature: Log in');
    const http = await as('quinn');
    const { data } = await http.get(`/api/scripts/${KEY}`);
    const edited = data.code.replace('"Home"', '"Welcome"');
    const saved = await http.post(`/api/scripts/${KEY}`, { code: edited, gherkin: data.gherkin, version: data.editVersion });
    expect(saved.status).toBe(200);
    expect(saved.data).toMatchObject({ isEdited: true, backups: [expect.stringMatching(/\.bak$/)] });
    expect(fs.readFileSync(path.join(dir, saved.data.backups[0]), 'utf-8')).toBe(data.code);
    expect(FileManager.readScript(`${KEY}.spec.ts`)).toBe(edited);
    expect((await http.post(`/api/scripts/${KEY}`, { code, gherkin: '', version: data.editVersion })).status).toBe(409);
    expect(actions()).toContain('quinn edit-script');
  });

  it('refuses code that reaches beyond the page, credentials, and people who may not run tests', async () => {
    process.env.STAGE_TEST_DATA_PASSWORD = 'hunter2222';
    FileManager.saveCheckedTest(KEY, code, '');
    const http = await as('quinn');
    const { data } = await http.get(`/api/scripts/${KEY}`);
    const save = (body: string, from = http) => from.post(`/api/scripts/${KEY}`, { code: data.code.replace('await page.goto("./");', body), gherkin: '', version: data.editVersion });
    expect((await save('console.log(process.env);')).data.problems[0]).toMatch(/"process" is not allowed/);
    const secret = await save('await page.goto("./"); await page.getByText("hunter2222").click();');
    expect([secret.status, JSON.stringify(secret.data).includes('hunter2222')]).toEqual([422, false]);
    expect((await save('await page.title();', await as('rita'))).status).toBe(403);
    expect(FileManager.readScript(`${KEY}.spec.ts`)).toBe(data.code);
  });
});

it('lists scripts of the repository, and runs them by path only', async () => {
  github.push('main', { 'pw-ai-agents/tests/ui/a.spec.ts': 'test("A", async ({ page }) => { await page.goto("./"); });' });
  const http = await as('quinn');
  expect((await http.get('/api/repository/scripts')).data.scripts).toMatchObject([{ path: 'pw-ai-agents/tests/ui/a.spec.ts', titles: ['A'] }]);
  expect((await http.get('/api/scripts')).data.repositoryRuns).toEqual({});
  for (const repositoryPaths of [['../../etc/passwd'], ['pw-ai-agents/tests/../../x.spec.ts'], 'x', [1]]) {
    expect((await http.post('/api/jobs/execute', { repositoryPaths, environment: 'STAGE' })).status).toBe(400);
  }
  expect((await http.post('/api/jobs/execute', { environment: 'STAGE' })).status).toBe(400);
  expect(github.writes).toEqual([]);
});

it('shows settings to administrators only, and never a secret', async () => {
  Object.assign(process.env, { JIRA_URL: 'https://jira.test', JIRA_USERNAME: 'person@jira.test', JIRA_API_TOKEN: 'jira-secret', GROQ_API_KEY: 'groq-secret', STAGE_TEST_DATA_PASSWORD: 'data-secret' });
  expect((await (await as('quinn')).get('/api/settings')).status).toBe(403);
  const { data } = await (await as('ada')).get('/api/settings');
  expect(data).toMatchObject({ jira: { url: 'https://jira.test', isConfigured: true }, environments: [{ name: 'STAGE', testData: expect.arrayContaining(['PASSWORD']) }, { name: 'UAT' }] });
  expect(JSON.stringify(data)).not.toMatch(/secret|person@/);
});
