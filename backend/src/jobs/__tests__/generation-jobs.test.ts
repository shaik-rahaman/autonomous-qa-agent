import fs from 'fs';
import Groq from 'groq-sdk';
import path from 'path';
import { findCredentialProblem } from '../../github/secret-scan';
import { MCPClient } from '../../mcp/client';
import { TestManagementProvider } from '../../providers/test-management.provider';
import { resolvePwAiAgentsGeneratedDir } from '../../utils/repo-utils';
import { GenerationJob, GenerationJobs } from '../generation-jobs';

const url = 'https://app.test/';
const KEYS = ['ZZTEST-1', 'ZZTEST-2', 'ZZTEST-3'];
const generated = resolvePwAiAgentsGeneratedDir(path.join(__dirname, '..'));
const script = (key: string) => path.join(generated, 'scripts', `${key}.spec.ts`);
const removeFiles = () =>
  ['scripts', 'gherkin'].forEach((folder) =>
    fs.readdirSync(path.join(generated, folder))
      .filter((file) => file.startsWith('ZZTEST-'))
      .forEach((file) => fs.rmSync(path.join(generated, folder, file)))
  );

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
  const job = new GenerationJobs(provider).start('tester', [...KEYS, KEYS[0]], url);
  expect(await finish(job)).toEqual(['generated', 'generated', 'generated']);
  expect(job.status).toBe('completed');
  expect(readPage).toHaveBeenCalledTimes(1);
  expect(fs.readFileSync(script(KEYS[1]), 'utf-8')).toBe(job.items[1].result!.code);
});

it('tries again with the reasons, and carries on after a failure without saving anything for it', async () => {
  const bad = '### 1\nawait page.title();\n### 2\nawait page.title();';
  llm.mockResolvedValueOnce(bad).mockResolvedValueOnce(good).mockResolvedValueOnce(bad).mockResolvedValueOnce(bad);
  const job = new GenerationJobs(provider).start('tester', KEYS, url);
  expect(await finish(job)).toEqual(['generated', 'failed', 'generated']);
  expect(JSON.stringify(llm.mock.calls[1][0].messages)).toContain('must open');
  expect(job.items[1].error).toMatch(/rejected.*must open/);
  expect(fs.existsSync(script(KEYS[1]))).toBe(false);
});

it('backs up a file that was edited, and only then', async () => {
  const jobs = new GenerationJobs(provider);
  const generate = async () => {
    const job = jobs.start('tester', [KEYS[0]], url);
    await finish(job);
    return job.items[0].result!.backups;
  };
  expect(await generate()).toEqual([]);
  expect(await generate()).toEqual([]);

  const edited = fs.readFileSync(script(KEYS[0]), 'utf-8').replace('"Home"', '"My edit"');
  fs.writeFileSync(script(KEYS[0]), edited);
  const backups = await generate();
  expect(backups).toEqual([expect.stringMatching(/^ZZTEST-1\.spec\.ts\..+\.bak$/)]);
  expect(fs.readFileSync(path.join(generated, 'scripts', backups[0]), 'utf-8')).toBe(edited);
  expect(fs.readFileSync(script(KEYS[0]), 'utf-8')).not.toContain('My edit');

  fs.writeFileSync(script(KEYS[0]), 'written by hand');
  expect(await generate()).toHaveLength(1);
});

it('generates nothing when the page cannot be read', async () => {
  readPage.mockRejectedValue(new Error('net::ERR_NAME_NOT_RESOLVED'));
  const job = new GenerationJobs(provider).start('tester', [KEYS[0]], url);
  expect(await finish(job)).toEqual(['failed']);
  expect(job.items[0].error).toMatch(/Could not read the page.*ERR_NAME_NOT_RESOLVED/);
  expect(llm).not.toHaveBeenCalled();
});

it('refuses a test case without steps', async () => {
  const story = { getTestCase: async (key: string) => ({ key, summary: 'Story', content: 'As a user I want a report.' }) } as any;
  const job = new GenerationJobs(story).start('tester', [KEYS[0]], url);
  await finish(job);
  expect(job.items[0].error).toMatch(/No test steps found/);
  expect(llm).not.toHaveBeenCalled();
});

it('explains a rate limit without the account details in it', async () => {
  llm.mockRejectedValue(Object.assign(new Error('429 organization org_123'), { status: 429, headers: {} }));
  const job = new GenerationJobs(provider).start('tester', [KEYS[0]], url);
  await finish(job);
  expect(job.items[0].error).toBe('The LLM rate limit was reached. Wait a while, then retry');
});

it('stops after the current test case when cancelled', async () => {
  const jobs = new GenerationJobs(provider);
  const job = jobs.start('tester', KEYS, url);
  llm.mockImplementationOnce(async () => {
    jobs.cancel(job);
    return good;
  });
  expect(await finish(job)).toEqual(['generated', 'cancelled', 'cancelled']);
  expect(job.status).toBe('cancelled');
});

it('never copies a configured password from Jira into the files or to the LLM', async () => {
  const steps = '1. Open the page\n2. Enter password "Zebra-4471"\n3. Enter the wrong password Zebra-4471x\nExpected Result: Home is shown';
  const secretive = { getTestCase: async (key: string) => ({ key, summary: 'Sign in', content: steps }) } as unknown as TestManagementProvider;
  const answer = (value: string) => `### 1\nawait page.goto("${url}");\n### 2\nawait page.getByLabel("Password").fill(${value});\n### 3\nawait page.getByLabel("Password").fill("Zebra-4471x");\n### 4\nawait expect(page.getByText("Home")).toBeVisible();`;
  llm.mockResolvedValueOnce(answer('"<PASSWORD>"')).mockResolvedValueOnce(answer('testData("PASSWORD")'));
  process.env.STAGE_TEST_DATA_PASSWORD = 'Zebra-4471';
  try {
    const job = new GenerationJobs(secretive).start('tester', [KEYS[0]], url, { name: 'STAGE', baseUrl: url });
    expect(await finish(job)).toEqual(['generated']);
    const { code, gherkin, testData } = job.items[0].result!;
    expect(testData).toEqual(['PASSWORD']);
    expect(gherkin).toContain('Enter password <PASSWORD>');
    expect(code).toContain('fill(testData("PASSWORD"))');
    // Another value is part of the test, and stays
    expect(gherkin).toContain('wrong password Zebra-4471x');
    const sent = JSON.stringify(llm.mock.calls);
    for (const text of [code, gherkin, sent]) expect(text).not.toMatch(/Zebra-4471(?!x)/);
    expect(llm.mock.calls[1][0].messages.pop().content).toContain('types "<PASSWORD>". Use testData("PASSWORD")');
    expect(findCredentialProblem([gherkin.replace('Zebra-4471x', 'x')], ['Zebra-4471'])).toBeUndefined();
  } finally {
    delete process.env.STAGE_TEST_DATA_PASSWORD;
  }
});
