import axios from 'axios';
import express from 'express';
import fs from 'fs';
import { Server } from 'http';
import { AddressInfo } from 'net';
import path from 'path';
import jiraRoutes from '../jira-routes';
import { createJobRouter } from '../job-routes';
import { createReviewRouter } from '../review-routes';
import { requireOwnPage } from '../own-page';
import routes from '../routes';
import { signedIn } from '../../auth/__mocks__/signed-in';
import { AgentExecutor } from '../../agent/executor';
import { JiraApiError, JiraClient } from '../../jira/jira.client';
import { runWithLangChain } from '../../orchestrator/langchain.orchestrator';
import { MCPClient } from '../../mcp/client';
import { ReviewService } from '../../review/review.service';
import { scriptExecutor } from '../../services/script-executor';
import { FileManager } from '../../utils/file-manager';

jest.mock('../../orchestrator/langchain.orchestrator', () => ({ runWithLangChain: jest.fn() }));

const reviews = new ReviewService();
let server: Server;
const http = axios.create({ validateStatus: () => true });

beforeAll(async () => {
  const app = express().use(express.json()).use(requireOwnPage, signedIn()).use('/api', routes).use('/api', jiraRoutes).use('/api', createJobRouter(undefined, reviews)).use('/api', createReviewRouter(reviews));
  app.locals.reviews = reviews;
  await new Promise<void>((resolve) => (server = app.listen(0, '127.0.0.1', resolve)));
  http.defaults.baseURL = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api`;
});
afterAll(() => new Promise((resolve) => server.close(resolve)));
afterEach(() => jest.restoreAllMocks());

it.each(['missing.spec.ts', '../../../package.json'])('POST /execute returns 404 for %s and runs nothing', async (fileName) => {
  expect((await http.post('/execute', { fileName })).status).toBe(404);
  expect(runWithLangChain).not.toHaveBeenCalled();
});

it('POST /generate-test gives different tests different files, and the same test the same file', async () => {
  jest.spyOn(AgentExecutor.prototype, 'executeWithGherkin').mockResolvedValue({ gherkin: 'Feature: x', code: 'code' } as any);
  jest.spyOn(FileManager, 'saveGherkinFile').mockReturnValue({ fileName: 'x.feature', filePath: 'x', version: 1 });
  const save = jest.spyOn(FileManager, 'saveTestScript').mockReturnValue({ fileName: 'x.spec.ts', code: 'code', scriptPath: 'x' } as any);
  const url = 'https://example.test';
  for (const user of ['admin', 'guest', 'admin']) {
    await http.post('/generate-test', { testSteps: `Navigate to the login page and enter ${user}`, url });
  }
  const names = save.mock.calls.map((c) => c[0]);
  expect(names).toHaveLength(3);
  expect(names[0]).not.toBe(names[1]);
  expect(names[0]).toBe(names[2]);
});

it('GET /debug/env responds', async () => {
  expect((await http.get('/debug/env')).status).toBe(200);
});

it.each([[401, 502], [400, 400], [503, 503]])('Jira error %i becomes %i, not an empty result', async (jira, expected) => {
  jest.spyOn(JiraClient, 'searchIssues').mockRejectedValue(new JiraApiError('Jira said no', jira));
  const response = await http.post('/jira/search', { jql: 'project = GEN' });
  expect(response.status).toBe(expected);
  expect(JSON.stringify(response.data)).toContain('Jira said no');
});

describe('workspace lookups', () => {
  it('GET /jira/projects lists projects', async () => {
    jest.spyOn(JiraClient, 'listProjects').mockResolvedValue([{ key: 'GEN', name: 'General' }]);
    expect((await http.get('/jira/projects')).data).toEqual({ projects: [{ key: 'GEN', name: 'General' }] });
  });

  it('GET /jira/test-cases passes the filters on', async () => {
    const search = jest.spyOn(JiraClient, 'searchIssues').mockResolvedValue([]);
    const response = await http.get('/jira/test-cases', { params: { project: 'GEN', module: 'Log in & out' } });
    expect(response.data).toEqual({ testCases: [], truncated: false });
    expect(search.mock.calls[0][0]).toContain('component = "Log in & out"');
  });

  it.each(['/jira/test-cases', '/jira/test-cases?project=a"b', '/jira/projects/a%22b/modules', '/jira/projects/x/applications'])(
    'GET %s is rejected without a valid project key',
    async (path) => expect((await http.get(path)).status).toBe(400)
  );

  it('reports a Jira failure instead of an empty list', async () => {
    jest.spyOn(JiraClient, 'listComponents').mockRejectedValue(new JiraApiError('Jira said no', 401));
    const response = await http.get('/jira/projects/GEN/modules');
    expect(response.status).toBe(502);
    expect(response.data).toEqual({ error: 'Jira said no' });
  });
});

describe('generation jobs', () => {
  it.each([
    [{ url: 'https://app.test' }],
    [{ issueKeys: [], url: 'https://app.test' }],
    [{ issueKeys: ['../x'], url: 'https://app.test' }],
    [{ issueKeys: ['GEN-1'], url: 'file:///etc/passwd' }],
    [{ issueKeys: ['GEN-1'] }],
  ])('POST /jobs/generate rejects %j', async (body) => {
    expect((await http.post('/jobs/generate', body)).status).toBe(400);
  });

  it('starts in the background and reports the failure of a test case', async () => {
    jest.spyOn(MCPClient.prototype, 'getDomJson').mockRejectedValue(new Error('unreachable'));
    const started = await http.post('/jobs/generate', { issueKeys: ['GEN-1'], url: 'https://app.test' });
    expect(started.status).toBe(202);
    let job = started.data;
    while (job.status === 'running') job = (await http.get(`/jobs/${job.id}`)).data;
    expect(job.items).toEqual([expect.objectContaining({ key: 'GEN-1', status: 'failed', error: expect.stringContaining('unreachable') })]);
    expect((await http.get(`/jobs/${job.id}/scripts/GEN-1`)).status).toBe(404);
  });

  it('returns 404 for an unknown job', async () => {
    expect((await http.get('/jobs/nope')).status).toBe(404);
    expect((await http.post('/jobs/nope/cancel')).status).toBe(404);
  });
});

describe('environments and execution jobs', () => {
  const before = { ...process.env };
  beforeEach(() => {
    Object.assign(process.env, { STAGE_BASE_URL: 'https://stage.test', STAGE_TEST_DATA_PASSWORD: 'hunter22', JIRA_URL: 'https://jira.test/' });
    delete process.env.UAT_BASE_URL;
  });
  afterEach(() => {
    process.env = { ...before };
  });

  it('lists environments without test data', async () => {
    const { data } = await http.get('/environments');
    expect(data.environments).toEqual([expect.objectContaining({ name: 'STAGE', baseUrl: 'https://stage.test/' }), { name: 'UAT', status: 'not-set-up', problem: expect.stringContaining('UAT_BASE_URL'), missing: expect.arrayContaining(['UAT_BASE_URL']) }]);
    expect(JSON.stringify(data)).not.toContain('hunter22');
  });

  it.each([
    [{ environment: 'STAGE' }, 'issueKeys'],
    [{ issueKeys: ['GEN-1'] }, 'STAGE or UAT'],
    [{ issueKeys: ['GEN-1'], environment: 'PROD' }, 'STAGE or UAT'],
    [{ issueKeys: ['GEN-1'], environment: 'UAT' }, 'UAT_BASE_URL'],
  ])('POST /jobs/execute rejects %j', async (body, reason) => {
    const response = await http.post('/jobs/execute', body);
    expect(response.status).toBe(400);
    expect(response.data.error).toContain(reason);
  });

  it('refuses to generate for an environment from a page outside it', async () => {
    const response = await http.post('/jobs/generate', { issueKeys: ['GEN-1'], url: 'https://other.test/', environment: 'STAGE' });
    expect(response.status).toBe(400);
    expect(response.data.error).toContain('not in STAGE');
  });

  it('runs in the background and keeps the job in the history of its test case', async () => {
    const started = await http.post('/jobs/execute', { issueKeys: ['ZZNONE-1'], environment: 'STAGE' });
    expect(started.status).toBe(202);
    let job = started.data;
    while (!job.finishedAt) job = (await http.get(`/jobs/${job.id}`)).data;
    expect(job.items[0]).toMatchObject({ key: 'ZZNONE-1', status: 'failed', error: expect.stringContaining('No script'), jiraUrl: 'https://jira.test/browse/ZZNONE-1' });
    const { data } = await http.get('/jobs', { params: { issueKey: 'ZZNONE-1' } });
    expect(data.jobs).toEqual([expect.objectContaining({ id: job.id, type: 'execute', environment: 'STAGE', total: 1, counts: { failed: 1 }, healed: 0 })]);
    expect((await http.get('/jobs', { params: { issueKey: 'ZZNONE-2' } })).data.jobs).toEqual([]);
  });

  it('POST /execute does not run an environment script without an environment', async () => {
    const file = path.join(scriptExecutor.getGeneratedScriptsDirectory(), 'zz-relative.spec.ts');
    fs.writeFileSync(file, 'test("x", async ({ page }) => { await page.goto("./login"); });');
    const run = jest.mocked(runWithLangChain).mockResolvedValue({ id: 'x', status: 'passed', errors: [] } as any);
    try {
      expect((await http.post('/execute', { fileName: 'zz-relative.spec.ts' })).status).toBe(400);
      expect(run).not.toHaveBeenCalled();
      expect((await http.post('/execute', { fileName: 'zz-relative.spec.ts', environment: 'STAGE' })).status).toBe(200);
      expect(run.mock.calls[0][0].variables).toMatchObject({ BASE_URL: 'https://stage.test/' });
    } finally {
      fs.rmSync(file);
    }
  });
});

describe('reviews of healed scripts', () => {
  const name = 'zz-review.spec.ts';
  const folder = scriptExecutor.getGeneratedScriptsDirectory();
  const file = path.join(folder, name);
  const [before, after] = ['test("x", async ({ page }) => { await page.click("#a"); });\n', 'test("x", async ({ page }) => { await page.click("#b"); });\n'];
  const removeFiles = () => fs.readdirSync(folder).filter((entry) => entry.startsWith(name)).forEach((entry) => fs.rmSync(path.join(folder, entry)));
  afterEach(removeFiles);

  let runs = 1;
  /** Runs a saved script whose healed copy passes. */
  const heal = async (fileName = name) => {
    fs.writeFileSync(path.join(folder, fileName), before);
    const failure = { category: 'locator' as const, message: 'not found', canHeal: true };
    jest.mocked(runWithLangChain).mockResolvedValue({
      id: `r${++runs}`, status: 'passed', healed: true, errors: [],
      original: { id: 'r1', failure, originalSelector: '#a', newSelector: '#b', strategy: 's', copy: { originalCode: before, healedCode: after } },
    } as any);
    return (await http.post('/execute', { fileName })).data;
  };

  it('a healed single run waits for review and is replaced only after approval', async () => {
    const { reviewId, status } = await heal();
    expect(status).toBe('passed');
    const { data } = await http.get('/reviews');
    expect(data.pending).toEqual([expect.objectContaining({ id: reviewId, status: 'pending', fileName: name })]);
    expect(JSON.stringify(data)).not.toContain('page.click');
    const details = (await http.get(`/reviews/${reviewId}`)).data;
    expect(details.diff[0].map((line: any) => line.type)).toEqual(['removed', 'added', 'same']);
    expect(details.healedCode).toBeUndefined();
    expect(fs.readFileSync(file, 'utf-8')).toBe(before);

    const approved = await http.post(`/reviews/${reviewId}/approve`, { comment: 'ok' }, { headers: { Origin: 'http://localhost:5173' } });
    expect(approved.data).toMatchObject({ status: 'approved', history: [{}, { actor: 'tester', comment: 'ok' }, { action: 'applied' }] });
    expect(fs.readFileSync(file, 'utf-8')).toBe(after);
    expect((await http.post(`/reviews/${reviewId}/approve`)).status).toBe(409);
    expect((await http.get('/reviews')).data).toMatchObject({ pending: [], decided: [{ id: reviewId }] });
  });

  it('rejects only with a reason', async () => {
    const { reviewId } = await heal();
    expect((await http.post(`/reviews/${reviewId}/reject`, {})).status).toBe(400);
    expect((await http.post(`/reviews/${reviewId}/reject`, { comment: 5 })).status).toBe(400);
    expect((await http.post(`/reviews/${reviewId}/reject`, { comment: 'wrong' })).data.status).toBe('rejected');
    expect(fs.readFileSync(file, 'utf-8')).toBe(before);
  });

  it.each(['https://evil.test', 'null', 'http://localhost.evil.test'])('a page from %s cannot decide', async (origin) => {
    const { reviewId } = await heal();
    for (const decision of ['approve', 'reject']) {
      expect((await http.post(`/reviews/${reviewId}/${decision}`, { comment: 'x' }, { headers: { Origin: origin } })).status).toBe(403);
    }
    expect(fs.readFileSync(file, 'utf-8')).toBe(before);
  });

  it('does not review pasted scripts, and returns 404 for an unknown review', async () => {
    try {
      expect((await heal('temp-zz-pasted.spec.ts')).reviewId).toBeUndefined();
    } finally {
      fs.rmSync(path.join(folder, 'temp-zz-pasted.spec.ts'));
    }
    expect((await http.get('/reviews/nope')).status).toBe(404);
    expect((await http.post('/reviews/nope/approve')).status).toBe(404);
  });
});
