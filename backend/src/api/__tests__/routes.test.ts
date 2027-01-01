import axios from 'axios';
import express from 'express';
import { Server } from 'http';
import { AddressInfo } from 'net';
import jiraRoutes from '../jira-routes';
import jobRoutes from '../job-routes';
import routes from '../routes';
import { AgentExecutor } from '../../agent/executor';
import { JiraApiError, JiraClient } from '../../jira/jira.client';
import { runWithLangChain } from '../../orchestrator/langchain.orchestrator';
import { MCPClient } from '../../mcp/client';
import { FileManager } from '../../utils/file-manager';

jest.mock('../../orchestrator/langchain.orchestrator', () => ({ runWithLangChain: jest.fn() }));

let server: Server;
const http = axios.create({ validateStatus: () => true });

beforeAll(async () => {
  const app = express().use(express.json()).use('/api', routes).use('/api', jiraRoutes).use('/api', jobRoutes);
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
    expect(job.items).toEqual([{ key: 'GEN-1', status: 'failed', error: expect.stringContaining('unreachable') }]);
    expect((await http.get(`/jobs/${job.id}/scripts/GEN-1`)).status).toBe(404);
  });

  it('returns 404 for an unknown job', async () => {
    expect((await http.get('/jobs/nope')).status).toBe(404);
    expect((await http.post('/jobs/nope/cancel')).status).toBe(404);
  });
});
