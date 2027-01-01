import fs from 'fs';
import Groq from 'groq-sdk';
import path from 'path';
import { MCPClient } from '../../mcp/client';
import { TestManagementProvider } from '../../providers/test-management.provider';
import { resolvePwAiAgentsGeneratedDir } from '../../utils/repo-utils';
import { GenerationJob, GenerationJobs } from '../generation-jobs';

const url = 'https://app.test/';
const KEYS = ['ZZTEST-1', 'ZZTEST-2', 'ZZTEST-3'];
const generated = resolvePwAiAgentsGeneratedDir(path.join(__dirname, '..'));
const script = (key: string) => path.join(generated, 'scripts', `${key}.spec.ts`);
const removeFiles = () =>
  KEYS.forEach((key) => [script(key), path.join(generated, 'gherkin', `${key}.feature`)].forEach((file) => fs.rmSync(file, { force: true })));

const good = `### 1\nawait page.goto("${url}");\n### 2\nawait expect(page.getByText("Home")).toBeVisible();`;
const provider = {
  getTestCase: async (key: string) => ({ key, summary: `Case ${key}`, content: '1. Open the page\nExpected Result: Home is shown' }),
} as unknown as TestManagementProvider;

const llm = jest.fn();
let readPage: jest.SpyInstance;

beforeEach(() => {
  removeFiles();
  llm.mockReset().mockResolvedValue(good);
  (Groq as any).handler = async (request: unknown) => ({ choices: [{ finish_reason: 'stop', message: { content: await llm(request) } }] });
  readPage = jest.spyOn(MCPClient.prototype, 'getDomJson').mockResolvedValue({ url, title: 'App', elements: [], pageType: 'generic' } as any);
});
afterEach(() => {
  removeFiles();
  jest.restoreAllMocks();
});

async function finish(job: GenerationJob) {
  while (job.items.some((item) => item.status === 'queued' || item.status === 'running')) await new Promise((r) => setTimeout(r, 5));
  await new Promise((r) => setTimeout(r, 5));
  return job.items.map((item) => item.status);
}

it('generates every test case once, and reads their shared page once', async () => {
  const job = new GenerationJobs(provider).start([...KEYS, KEYS[0]], url);
  expect(await finish(job)).toEqual(['generated', 'generated', 'generated']);
  expect(job.status).toBe('completed');
  expect(readPage).toHaveBeenCalledTimes(1);
  expect(fs.readFileSync(script(KEYS[1]), 'utf-8')).toBe(job.items[1].result!.code);
});

it('tries again with the reasons, and carries on after a failure without saving anything for it', async () => {
  const bad = '### 1\nawait page.title();\n### 2\nawait page.title();';
  llm.mockResolvedValueOnce(bad).mockResolvedValueOnce(good).mockResolvedValueOnce(bad).mockResolvedValueOnce(bad);
  const job = new GenerationJobs(provider).start(KEYS, url);
  expect(await finish(job)).toEqual(['generated', 'failed', 'generated']);
  expect(JSON.stringify(llm.mock.calls[1][0].messages)).toContain('must open');
  expect(job.items[1].error).toMatch(/rejected.*must open/);
  expect(fs.existsSync(script(KEYS[1]))).toBe(false);
});

it('generates nothing when the page cannot be read', async () => {
  readPage.mockRejectedValue(new Error('net::ERR_NAME_NOT_RESOLVED'));
  const job = new GenerationJobs(provider).start([KEYS[0]], url);
  expect(await finish(job)).toEqual(['failed']);
  expect(job.items[0].error).toMatch(/Could not read the page.*ERR_NAME_NOT_RESOLVED/);
  expect(llm).not.toHaveBeenCalled();
});

it('refuses a test case without steps', async () => {
  const story = { getTestCase: async (key: string) => ({ key, summary: 'Story', content: 'As a user I want a report.' }) } as any;
  const job = new GenerationJobs(story).start([KEYS[0]], url);
  await finish(job);
  expect(job.items[0].error).toMatch(/No test steps found/);
  expect(llm).not.toHaveBeenCalled();
});

it('explains a rate limit without the account details in it', async () => {
  llm.mockRejectedValue(Object.assign(new Error('429 organization org_123'), { status: 429, headers: {} }));
  const job = new GenerationJobs(provider).start([KEYS[0]], url);
  await finish(job);
  expect(job.items[0].error).toBe('The LLM rate limit was reached. Wait a while, then retry');
});

it('stops after the current test case when cancelled', async () => {
  const jobs = new GenerationJobs(provider);
  const job = jobs.start(KEYS, url);
  llm.mockImplementationOnce(async () => {
    jobs.cancel(job.id);
    return good;
  });
  expect(await finish(job)).toEqual(['generated', 'cancelled', 'cancelled']);
  expect(job.status).toBe('cancelled');
});
