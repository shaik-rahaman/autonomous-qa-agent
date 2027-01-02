/** Publishes real files through the real routes, service and client to a local stand-in for GitHub. */
import axios from 'axios';
import { randomUUID } from 'crypto';
import express from 'express';
import fs from 'fs';
import { Server } from 'http';
import { AddressInfo } from 'net';
import os from 'os';
import path from 'path';
import { signedIn } from '../../auth/__mocks__/signed-in';
import { createGitHubRouter } from '../../api/github-routes';
import { requireOwnPage } from '../../api/own-page';
import { hashScript } from '../../jobs/execution-jobs';
import { ReviewService } from '../../review/review.service';
import { JobStore } from '../../store/job-store';
import { RecordStore } from '../../store/record-store';
import { Review, ReviewStatus, ReviewStore } from '../../store/review-store';
import { FileManager } from '../../utils/file-manager';
import { resolvePwAiAgentsGeneratedDir } from '../../utils/repo-utils';
import { FakeGitHub } from '../__mocks__/fake-github';
import { GitHubClient } from '../github.client';
import { Publication, PublicationService } from '../publication.service';

// Built from parts so that secret scanners don't mistake it for a real token
const TOKEN = ['github', 'pat', 'TESTTOKEN1234567890abcdef'].join('_');
const SPEC = 'pw-ai-agents/tests/ui/generated/scripts/';
const GENERATED = resolvePwAiAgentsGeneratedDir(path.join(__dirname, '..'));
const KEY = 'ZZGH-1';
const http = axios.create({ validateStatus: () => true });

let github: FakeGitHub;
let server: Server;
let folder: string;
let jobs: JobStore;
let reviewStore: ReviewStore;
let output: string[];

const code = (key: string, selector = '#a') =>
  `import { test } from "@playwright/test";\n\ntest("${key}: Log in", async ({ page }) => {\n  await page.goto("./login");\n  await page.click("${selector}");\n});\n`;
const fileOf = (key: string) => path.join(GENERATED, 'scripts', `${key}.spec.ts`);
const save = (key = KEY, text = code(key)) => FileManager.saveCheckedTest(key, text, `Feature: ${key}`).code;
const removeFiles = () => {
  for (const name of ['scripts', 'gherkin']) {
    const dir = path.join(GENERATED, name);
    if (fs.existsSync(dir)) fs.readdirSync(dir).filter((file) => file.startsWith('ZZGH-')).forEach((file) => fs.rmSync(path.join(dir, file)));
  }
};

/** Records a run of the script as it is now. */
function ran(key = KEY, status = 'passed', changes: object = {}) {
  const at = new Date().toISOString();
  const item = { key, status, scriptHash: hashScript(fs.readFileSync(fileOf(key), 'utf-8')), finishedAt: at, original: { runId: `exec-1-${key.toLowerCase().replace('-', '')}`, status }, ...changes };
  jobs.save({ id: randomUUID(), type: 'execute', actor: 'local', createdAt: at, finishedAt: at, status: 'completed', environment: 'STAGE', items: [item] } as any);
}
function reviewed(status: ReviewStatus, healedCode: string, key = KEY): Review {
  const at = new Date().toISOString();
  const review: Review = {
    id: randomUUID(), status, createdAt: at, fileName: `${key}.spec.ts`, issueKey: key, environment: 'STAGE', originalRunId: 'exec-1-old', healedRunId: 'exec-2-healed',
    failure: 'x', originalSelector: '#a', newSelector: '#b', originalCode: 'old', healedCode,
    history: [{ at, actor: 'system', action: 'created' }, ...(status === 'approved' ? [{ at, actor: 'rita', action: 'approved' as const }, { at, actor: 'system', action: 'applied' as const }] : [])],
  };
  reviewStore.save(review);
  return review;
}
const ready = (...keys: string[]) => keys.forEach((key) => (save(key), ran(key)));

const preview = async (...keys: string[]) => (await http.post('/github/preview', { issueKeys: keys.length ? keys : [KEY] })).data;
const publish = (previewId: string, ...keys: string[]) => http.post('/github/pull-requests', { issueKeys: keys.length ? keys : [KEY], previewId, confirmed: true });
const publishAll = async (...keys: string[]) => publish((await preview(...keys)).id, ...keys);
const records = () => new RecordStore<Publication>(folder).list();

async function startApp(token = TOKEN) {
  const client = token ? new GitHubClient('owner/repo', token, github.url) : undefined;
  const settings = token ? { repository: 'owner/repo', token } : { repository: 'owner/repo', problem: 'Set GITHUB_TOKEN' };
  const service = new PublicationService(settings, jobs, new ReviewService(reviewStore), new RecordStore(folder), client);
  const app = express().use(express.json()).use(requireOwnPage, signedIn()).use('/api', createGitHubRouter(service));
  await new Promise<void>((resolve) => (server = app.listen(0, '127.0.0.1', resolve)));
  http.defaults.baseURL = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api`;
}

beforeEach(async () => {
  removeFiles();
  output = [];
  for (const method of ['log', 'warn', 'error'] as const) jest.spyOn(console, method).mockImplementation((...parts) => void output.push(parts.map((part) => (part instanceof Error ? part.stack : JSON.stringify(part))).join(' ')));
  folder = fs.mkdtempSync(path.join(os.tmpdir(), 'publications-'));
  jobs = new JobStore();
  reviewStore = new ReviewStore();
  github = new FakeGitHub();
  await github.start();
  await startApp();
});
afterEach(async () => {
  // In every scenario: main is untouched, and the token is in no answer, record or log
  expect(github.writes.filter((entry) => !/^POST \/(git\/(trees|commits|refs)|pulls)$/.test(entry))).toEqual([]);
  expect(output.join('\n')).not.toContain(TOKEN);
  expect(JSON.stringify(records())).not.toContain(TOKEN);
  await new Promise((resolve) => server.close(resolve));
  await github.stop();
  fs.rmSync(folder, { recursive: true, force: true });
  removeFiles();
  jest.restoreAllMocks();
});

describe('publishing', () => {
  it('previews without sending anything, then creates a branch, one commit and a pull request', async () => {
    const text = save();
    ran();
    const main = github.branches.get('main')!;
    const shown = await preview();
    expect(github.writes).toEqual([]);
    expect(shown).toMatchObject({ repository: 'owner/repo', baseBranch: 'main', title: 'Test for ZZGH-1: Log in', items: [{ issueKey: KEY, outcome: 'passed', files: [{ change: 'added' }, { change: 'added' }] }] });
    expect(shown.branch).toMatch(/^feature\/qa-ZZGH-1-[0-9a-f]{10}$/);
    expect(shown.items[0].files[0].diff[0].map((line: any) => line.text).join('\n') + '\n').toBe(text);

    const { status, data } = await publish(shown.id);
    expect(status).toBe(201);
    expect(data).toMatchObject({ status: 'created', pullRequest: { number: 1, url: 'https://github.test/pull/1' } });
    expect(github.read(shown.branch, `${SPEC}ZZGH-1.spec.ts`)).toBe(text);
    expect(github.read(shown.branch, 'README.md')).toBe('hello');
    expect(github.commits.get(github.branches.get(shown.branch)!)).toMatchObject({ parents: [main], message: expect.stringContaining('ZZGH-1: Passed (run exec-1-zzgh1)') });
    expect(github.branches.get('main')).toBe(main);
    expect(github.pulls).toEqual([expect.objectContaining({ base: 'main', head: shown.branch, title: shown.title, body: shown.body, state: 'open' })]);
    expect(github.requests.every(({ authorization }) => authorization === `Bearer ${TOKEN}`)).toBe(true);
  });

  it('keeps a record of who confirmed what, and lists it', async () => {
    ready(KEY);
    await publishAll();
    expect(records()).toEqual([
      expect.objectContaining({
        status: 'created', repository: 'owner/repo', commit: expect.any(String), pullRequest: { number: 1, url: expect.any(String) },
        tests: [expect.objectContaining({ issueKey: KEY, evidence: expect.objectContaining({ outcome: 'passed', environment: 'STAGE', runId: 'exec-1-zzgh1', jobId: expect.any(String), scriptHash: hashScript(fs.readFileSync(fileOf(KEY), 'utf-8')) }) })],
        history: [expect.objectContaining({ actor: 'tester', action: 'confirmed' }), expect.objectContaining({ actor: 'system', action: 'branch-created' }), expect.objectContaining({ action: 'pull-request-created', comment: '#1' })],
      }),
    ]);
    expect((await http.get('/github/pull-requests')).data.publications).toEqual(records());
  });

  it('publishes several tests together, and only the files that changed', async () => {
    ready(KEY, 'ZZGH-2', 'ZZGH-3');
    github.push('main', { [`${SPEC}ZZGH-1.spec.ts`]: 'old\n', [`${SPEC}ZZGH-3.spec.ts`]: fs.readFileSync(fileOf('ZZGH-3'), 'utf-8') });
    github.push('main', { 'pw-ai-agents/tests/ui/generated/gherkin/ZZGH-3.feature': fs.readFileSync(path.join(GENERATED, 'gherkin', 'ZZGH-3.feature'), 'utf-8') });
    const shown = await preview(KEY, 'ZZGH-2', 'ZZGH-3');
    expect(shown.items.map((item: any) => item.files[0].change)).toEqual(['changed', 'added', 'unchanged']);
    expect(shown.items[0].files[0].diff[0][0]).toMatchObject({ type: 'removed', text: 'old' });
    expect(shown.items[2].problem).toBe('main already has this version');
    // The refused one is not part of the preview ID, and cannot be slipped in
    expect((await publish(shown.id, KEY, 'ZZGH-2', 'ZZGH-3')).status).toBe(409);
    expect((await publish(shown.id, KEY, 'ZZGH-2')).status).toBe(201);
    expect(github.pulls[0].title).toBe('Tests for ZZGH-1, ZZGH-2');
  });
});

describe('what may be published', () => {
  const problemOf = async () => {
    const shown = await preview();
    expect(shown.id).toBeUndefined();
    expect((await publish('anything')).status).toBe(409);
    expect(github.writes).toEqual([]);
    expect(records()).toEqual([]);
    return shown.items[0].problem;
  };

  it('nothing that was not run, or was run in another version', async () => {
    save();
    expect(await problemOf()).toMatch(/has not been run/);
    ran();
    save(KEY, code(KEY, '#new'));
    expect(await problemOf()).toMatch(/current version.*has not been run.*The pass on \d{4}-\d\d-\d\d was of an earlier version\. Run it again/);
    jobs.list()[0].unverified = true;
    expect(await problemOf()).toMatch(/earlier version, from a run without a signed record/);
  });

  it('a script that had no run is ready as soon as its exact version passes, and not when a GitHub script with its name does', async () => {
    save();
    ran(KEY, 'passed', { source: 'repository' });
    expect(await problemOf()).toMatch(/has not been run\. Run it first/);
    ran();
    expect(await preview()).toMatchObject({ id: expect.any(String), items: [{ outcome: 'passed', evidence: { environment: 'STAGE', runId: 'exec-1-zzgh1' } }] });
  });

  it('nothing from a run that does not say which version it tested', async () => {
    save();
    ran(KEY, 'passed', { scriptHash: undefined });
    expect(await problemOf()).toMatch(/has not been run/);
  });

  it('nothing whose latest run failed, even after an earlier pass', async () => {
    save();
    ran();
    ran(KEY, 'failed');
    expect(await problemOf()).toMatch(/latest run of this version did not pass/);
  });

  it.each([['pending', 'Passed – Awaiting Review'], ['rejected', 'Passed – Rejected'], ['superseded', 'Passed – Superseded'], ['approved', 'Passed – Approved']] as const)(
    'no saved script that only passed as a healed copy, with the review %s',
    async (status, label) => {
      save();
      const { id } = reviewed(status, 'healed copy');
      ran(KEY, 'passed', { reviewId: id, original: { runId: 'r1', status: 'failed' }, healed: { runId: 'r2', status: 'passed' } });
      expect(await problemOf()).toBe(`${label}. The saved script itself failed, and only its healed copy passed`);
    }
  );

  it.each(['pending', 'rejected', 'superseded'] as const)('no healed text whose review is %s, even if it was copied into the script and passed', async (status) => {
    const text = save();
    reviewed(status, text);
    ran();
    expect(await problemOf()).toMatch(/Only an approved healing can be published/);
  });

  it('an approved healing, with its decision and the raw result kept apart', async () => {
    reviewed('approved', save());
    const shown = await preview();
    expect(shown.items[0]).toMatchObject({ outcome: 'passed-approved', evidence: { runId: 'exec-2-healed', playwright: { passed: 1, failed: 1 } } });
    expect(shown.body).toMatch(/## Execution results[^#]*\| STAGE \| Passed \| `exec-2-healed`[^#]*raw count: 1 passed, 1 failed\. The failures are runs from before a healing/);
    expect(shown.body).toMatch(/## Healing activity[^#]*\| ZZGH-1 \| `exec-1-old` \| `exec-2-healed` \|/);
    expect(shown.body).toMatch(/## Human review of healings[^#]*\| ZZGH-1 \| Approved \| rita \| \d{4}-\d\d-\d\d \|/);
    expect((await publish(shown.id)).status).toBe(201);
  });

  it('no approved healing that failed later', async () => {
    reviewed('approved', save());
    ran(KEY, 'failed');
    expect(await problemOf()).toMatch(/did not pass/);
  });

  it('no script that was changed after its healing was approved', async () => {
    reviewed('approved', save());
    fs.appendFileSync(fileOf(KEY), '// edited\n');
    expect(await problemOf()).toMatch(/changed after its healing was approved/);
  });

  it('no file that contains a credential, and the answer does not repeat it', async () => {
    save(KEY, code(KEY).replace('page.click("#a")', 'page.fill("#password", "hunter-two")'));
    ran();
    expect(await problemOf()).toMatch(/contains a password or another credential/);
    const shown = await preview();
    expect(shown.items[0].files[0]).toMatchObject({ secrets: [{ line: 5, kind: 'a value typed into a password field' }] });
    expect(JSON.stringify(shown)).not.toContain('hunter-two');
  });
});

describe('between preview and publishing', () => {
  it.each([
    ['the script was edited', () => fs.appendFileSync(fileOf(KEY), '// edited\n')],
    ['the Gherkin file was edited', () => fs.appendFileSync(path.join(GENERATED, 'gherkin', `${KEY}.feature`), '# edited\n')],
    ['the test failed', () => ran(KEY, 'failed')],
    ['main got another version', () => github.push('main', { [`${SPEC}ZZGH-1.spec.ts`]: 'other' })],
  ])('sends nothing when %s', async (_, change) => {
    ready(KEY);
    const { id } = await preview();
    change();
    expect((await publish(id)).status).toBe(409);
    expect(github.writes).toEqual([]);
  });

  it('builds on the newest main when other files changed there', async () => {
    ready(KEY);
    const { id, branch } = await preview();
    github.push('main', { 'other.txt': 'new' });
    expect((await publish(id)).status).toBe(201);
    expect(github.read(branch, 'other.txt')).toBe('new');
  });

  it('needs an explicit confirmation', async () => {
    ready(KEY);
    const { id } = await preview();
    for (const body of [{ previewId: id }, { previewId: id, confirmed: 'yes' }, { confirmed: true }]) {
      expect((await http.post('/github/pull-requests', { issueKeys: [KEY], ...body })).status).toBe(400);
    }
    expect(github.writes).toEqual([]);
  });

  it('sends nothing when the confirmation cannot be recorded', async () => {
    ready(KEY);
    const { id } = await preview();
    jest.spyOn(RecordStore.prototype, 'save').mockImplementation(() => {
      throw new Error('disk full');
    });
    expect(await publish(id)).toMatchObject({ status: 500, data: { error: 'disk full' } });
    expect(github.writes).toEqual([]);
  });
});

describe('duplicates and conflicts', () => {
  it('does not create the same pull request twice', async () => {
    ready(KEY);
    const { id } = await preview();
    await publish(id);
    const shown = await preview();
    expect(shown).toMatchObject({ problem: 'Pull request #1 already contains exactly these changes', existing: { number: 1 } });
    expect(await publish(id)).toMatchObject({ status: 409, data: { existing: { number: 1, url: 'https://github.test/pull/1' } } });
    expect(github.pulls).toHaveLength(1);
  });

  it('creates one pull request when asked twice at the same time', async () => {
    ready(KEY);
    const { id } = await preview();
    const answers = await Promise.all([publish(id), publish(id)]);
    expect(answers.map(({ status }) => status).sort()).toEqual([201, 409]);
    expect(github.pulls).toHaveLength(1);
  });

  it('refuses a second open pull request for the same file, and allows it after the first is closed', async () => {
    ready(KEY);
    await publishAll();
    save(KEY, code(KEY, '#new'));
    ran();
    expect((await preview()).problem).toBe('Pull request #1 already changes ZZGH-1.spec.ts. Merge or close it first');
    expect((await publishAll()).status).toBe(409);
    github.pulls[0].state = 'closed';
    expect((await publishAll()).status).toBe(201);
  });

  it('finds a conflict beyond the first page of pull requests', async () => {
    ready(KEY);
    for (let i = 1; i <= 100; i++) github.pulls.push({ number: i, state: 'open', title: '', body: '', head: `other-${i}`, base: 'main' });
    github.push('feature/qa-old', { [`${SPEC}ZZGH-1.spec.ts`]: 'other' });
    github.pulls.push({ number: 101, state: 'open', title: '', body: '', head: 'feature/qa-old', base: 'main' });
    expect((await preview()).existing.number).toBe(101);
  });

  it('never changes an existing branch with other content', async () => {
    ready(KEY);
    const { id, branch } = await preview();
    github.push(branch, { [`${SPEC}ZZGH-1.spec.ts`]: 'someone else' });
    const before = github.branches.get(branch);
    expect(await publish(id)).toMatchObject({ status: 409, data: { error: expect.stringContaining('already exists with other content') } });
    expect(github.branches.get(branch)).toBe(before);
    expect(github.writes).toEqual([]);
    expect(records()[0]).toMatchObject({ status: 'failed' });
  });
});

describe('GitHub errors', () => {
  it.each([
    [{ status: 401 }, /did not accept the token/],
    [{ status: 403 }, /needs "Contents" and "Pull requests"/],
    [{ status: 403, headers: { 'x-ratelimit-remaining': '0' } }, /limiting requests/],
    [{ status: 429 }, /limiting requests/],
    [{ status: 502 }, /has a problem \(502\)/],
    [{ status: 301, headers: { location: 'https://evil.test/' } }, /has moved/],
  ])('explains %j in the preview', async (failure, message) => {
    ready(KEY);
    github.failures.set('GET /git/commits/' + github.branches.get('main'), failure);
    expect(await http.post('/github/preview', { issueKeys: [KEY] })).toMatchObject({ status: 502, data: { error: expect.stringMatching(message) } });
  });

  it('explains when GitHub cannot be reached', async () => {
    ready(KEY);
    await github.stop();
    const { status, data } = await http.post('/github/preview', { issueKeys: [KEY] });
    await github.start();
    expect(status).toBe(502);
    expect(data.error).toMatch(/did not answer \(ECONN\w+\)/);
  });

  it.each(['POST /git/trees', 'POST /git/commits', 'POST /git/refs'])('leaves no branch when %s fails, and works the next time', async (request) => {
    ready(KEY);
    github.failures.set(request, { status: 500 });
    expect((await publishAll()).status).toBe(502);
    expect([...github.branches.keys()]).toEqual(['main']);
    expect(records()[0]).toMatchObject({ status: 'failed', history: [{}, { action: 'failed', actor: 'system' }] });
    expect((await publishAll()).status).toBe(201);
  });

  it('uses the branch again after only the pull request failed', async () => {
    ready(KEY);
    github.failures.set('POST /pulls', { status: 403 });
    expect((await publishAll()).status).toBe(502);
    expect(github.branches.size).toBe(2);
    expect((await publishAll()).data).toMatchObject({ status: 'created', history: [{}, { action: 'branch-reused' }, { action: 'pull-request-created' }] });
    expect(github.pulls).toHaveLength(1);
  });

  it('finds the pull request when GitHub created it but the answer was lost', async () => {
    ready(KEY);
    github.failures.set('POST /pulls', { status: 502, afterwards: true });
    expect(await publishAll()).toMatchObject({ status: 201, data: { pullRequest: { number: 1 } } });
    expect(github.pulls).toHaveLength(1);
  });
});

describe('access', () => {
  it('reports its state without the token', async () => {
    const { data } = await http.get('/github');
    expect(data).toEqual({ repository: 'owner/repo', baseBranch: 'main', isReady: true });
  });

  it('checks the token and its permissions without creating anything', async () => {
    const check = async () => http.post('/github/check');
    expect((await check()).data).toEqual({ repository: 'owner/repo', isReady: true });

    github.failures.set('POST /git/refs', { status: 403 });
    expect((await check()).data).toEqual({ repository: 'owner/repo', isReady: false, problem: 'The token needs read and write access to Contents in owner/repo' });
    github.failures.set('POST /git/refs', { status: 404 });
    github.failures.set('POST /pulls', { status: 403 });
    expect((await check()).data.problem).toContain('Contents and Pull requests');

    github.failures.set('GET /git/ref/heads/main', { status: 401 });
    expect(await check()).toMatchObject({ status: 502, data: { error: expect.stringMatching(/did not accept the token/) } });
    github.failures.set('POST /pulls', { status: 403, headers: { 'x-ratelimit-remaining': '0' } });
    expect(await check()).toMatchObject({ status: 502, data: { error: expect.stringMatching(/limiting requests/) } });
    expect((await http.post('/github/check', {}, { headers: { Origin: 'https://evil.test' } })).status).toBe(403);

    expect([...github.branches.keys()]).toEqual(['main']);
    expect(github.pulls).toEqual([]);
    expect(records()).toEqual([]);
  });

  it('says what is missing without a token', async () => {
    await new Promise((resolve) => server.close(resolve));
    await startApp('');
    expect((await http.get('/github')).data).toMatchObject({ isReady: false, problem: 'Set GITHUB_TOKEN' });
    expect((await http.post('/github/preview', { issueKeys: [KEY] })).status).toBe(503);
    expect(await http.post('/github/check')).toMatchObject({ status: 503, data: { error: 'Set GITHUB_TOKEN' } });
  });

  it('refuses other websites and wrong keys', async () => {
    ready(KEY);
    const headers = { Origin: 'https://evil.test' };
    expect((await http.post('/github/preview', { issueKeys: [KEY] }, { headers })).status).toBe(403);
    expect((await http.post('/github/pull-requests', { issueKeys: [KEY], previewId: 'x', confirmed: true }, { headers })).status).toBe(403);
    expect((await http.get('/github/pull-requests', { headers })).status).toBe(403);
    for (const issueKeys of [undefined, [], ['../../../backend/.env'], Array.from({ length: 51 }, (_, i) => `GEN-${i}`)]) {
      expect((await http.post('/github/preview', { issueKeys })).status).toBe(400);
    }
  });

  it('marks a record as failed when the backend stopped in between', async () => {
    new RecordStore<Publication>(folder).save({ id: randomUUID(), createdAt: 'x', status: 'running', repository: 'owner/repo', branch: 'feature/qa-x', title: 't', tests: [], history: [] });
    expect((await http.get('/github/pull-requests')).data.publications[0]).toMatchObject({ status: 'failed', history: [{ actor: 'system', comment: expect.stringContaining('feature/qa-x') }] });
  });

  it('can only create branches of its own', async () => {
    const client = new GitHubClient('owner/repo', TOKEN, github.url);
    for (const branch of ['main', 'feature/phase-7']) await expect(client.createBranch(branch, 'x')).rejects.toThrow('Refused');
    expect(github.writes).toEqual([]);
  });
});

describe('what became of a pull request', () => {
  const refresh = async () => (await http.post('/github/pull-requests/refresh')).data.publications;

  it('is read from GitHub when asked, and kept with who merged it', async () => {
    ready(KEY);
    await publishAll();
    expect((await refresh())[0].pullRequest.state).toBeUndefined();
    Object.assign(github.pulls[0], { state: 'closed', closed_at: '2027-01-02T03:00:00Z' });
    expect((await refresh())[0].pullRequest.state).toBe('closed');
    Object.assign(github.pulls[0], { state: 'open', closed_at: undefined });
    expect((await refresh())[0].pullRequest.state).toBe('open');
    Object.assign(github.pulls[0], { state: 'closed', merged_at: '2027-01-02T04:00:00Z', merged_by: { login: 'mona' } });
    const [merged] = await refresh();
    expect(merged.pullRequest.state).toBe('merged');
    expect(merged.history.slice(-3).map(({ action }: any) => action)).toEqual(['closed', 'reopened', 'merged']);
    expect(merged.history.at(-1)).toMatchObject({ actor: 'system', at: '2027-01-02T04:00:00Z', comment: 'by mona on GitHub' });

    const asked = github.requests.length;
    expect((await refresh())[0]).toEqual(merged);
    expect(github.requests.length).toBe(asked);
  });

  it('is recorded once when two people check at the same time', async () => {
    ready(KEY);
    await publishAll();
    Object.assign(github.pulls[0], { state: 'closed', merged_at: '2027-01-02T04:00:00Z' });
    await Promise.all([refresh(), refresh()]);
    expect(records()[0].history.filter(({ action }) => action === 'merged')).toHaveLength(1);
  });

  it('stays as it was when GitHub does not answer', async () => {
    ready(KEY);
    await publishAll();
    github.failures.set('GET /pulls/1', { status: 500 });
    expect((await http.post('/github/pull-requests/refresh')).status).toBe(502);
    expect(records()[0].pullRequest).toEqual({ number: 1, url: 'https://github.test/pull/1' });
  });
});
