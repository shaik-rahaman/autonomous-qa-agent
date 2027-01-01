import axios from 'axios';
import express from 'express';
import { Server } from 'http';
import { AddressInfo } from 'net';
import jiraRoutes from '../jira-routes';
import routes from '../routes';
import { AgentExecutor } from '../../agent/executor';
import { JiraApiError, JiraClient } from '../../jira/jira.client';
import { runWithLangChain } from '../../orchestrator/langchain.orchestrator';
import { FileManager } from '../../utils/file-manager';

jest.mock('../../orchestrator/langchain.orchestrator', () => ({ runWithLangChain: jest.fn() }));

let server: Server;
const http = axios.create({ validateStatus: () => true });

beforeAll(async () => {
  const app = express().use(express.json()).use('/api', routes).use('/api', jiraRoutes);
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
