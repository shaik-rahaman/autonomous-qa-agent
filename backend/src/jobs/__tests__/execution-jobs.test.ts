import fs from 'fs';
import path from 'path';
import { readRunReport } from '../../execution/run-artifacts';
import { runWithLangChain } from '../../orchestrator/langchain.orchestrator';
import { ReviewService } from '../../review/review.service';
import { JobStore } from '../../store/job-store';
import { resolvePwAiAgentsGeneratedDir } from '../../utils/repo-utils';
import { ExecutionJob, ExecutionJobs, hashScript } from '../execution-jobs';

jest.mock('../../orchestrator/langchain.orchestrator', () => ({ runWithLangChain: jest.fn() }));
jest.mock('../../execution/run-artifacts', () => ({ ...jest.requireActual('../../execution/run-artifacts'), readRunReport: jest.fn() }));

const run = runWithLangChain as unknown as jest.Mock;
const report = readRunReport as jest.Mock;
const scripts = path.join(resolvePwAiAgentsGeneratedDir(path.join(__dirname, '..')), 'scripts');
const STAGE = { name: 'STAGE' as const, baseUrl: 'https://stage.test/' };
const before = { ...process.env };

const write = (key: string, body = 'await page.goto("./login");', title = `${key}: Log in`) =>
  fs.writeFileSync(path.join(scripts, `${key}.spec.ts`), `import { test } from "@playwright/test";\ntest("${title}", async ({ page }) => {\n${body}\n});\n`);
const removeFiles = () => fs.readdirSync(scripts).filter((file) => file.startsWith('ZZRUN-')).forEach((file) => fs.rmSync(path.join(scripts, file)));

async function finish(job: ExecutionJob) {
  while (!job.finishedAt) await new Promise((resolve) => setTimeout(resolve, 5));
  return job.items.map((item) => item.status);
}

beforeEach(() => {
  removeFiles();
  run.mockReset().mockImplementation(async ({ testFile }) => ({ id: `run-${testFile}`, status: 'passed', errors: [] }));
  report.mockReset().mockImplementation((id: string) => ({ errors: [], specs: [{ title: `${id.slice(4).replace('.spec.ts', '')}: Log in`, file: 'f', errors: [] }] }));
});
afterEach(() => {
  removeFiles();
  process.env = { ...before };
});

it('runs each selected script once, in order, in the chosen environment', async () => {
  process.env.STAGE_TEST_DATA_USER = 'bob';
  ['ZZRUN-1', 'ZZRUN-2'].forEach((key) => write(key));
  const job = new ExecutionJobs().start('tester', ['ZZRUN-1', 'ZZRUN-2', 'ZZRUN-1'], STAGE);
  expect(await finish(job)).toEqual(['passed', 'passed']);
  expect(job).toMatchObject({ status: 'completed', environment: 'STAGE', actor: 'tester' });
  expect(job.items[0]).toMatchObject({ summary: 'Log in', original: { runId: 'run-ZZRUN-1.spec.ts', status: 'passed' } });
  expect(run.mock.calls.map(([input]) => input.testFile)).toEqual(['ZZRUN-1.spec.ts', 'ZZRUN-2.spec.ts']);
  expect(run.mock.calls[0][0]).toMatchObject({ targetUrl: 'https://stage.test/login', variables: { BASE_URL: STAGE.baseUrl, TEST_DATA_USER: 'bob' } });
});

it('refuses wrong scripts without running anything, and carries on', async () => {
  write('ZZRUN-2', undefined, 'ZZRUN-1: Another test');
  write('ZZRUN-3', 'await page.goto("https://production.test/login");');
  write('ZZRUN-4', 'await page.goto(address);');
  write('ZZRUN-5', 'await page.goto("./"); await page.locator("#u").fill(testData("NOT_SET"));');
  write('ZZRUN-6');
  const job = new ExecutionJobs().start('tester', ['ZZRUN-1', 'ZZRUN-2', 'ZZRUN-3', 'ZZRUN-4', 'ZZRUN-5', 'ZZRUN-6'], STAGE);
  expect(await finish(job)).toEqual(['failed', 'failed', 'failed', 'failed', 'failed', 'passed']);
  const errors = job.items.map((item) => item.error);
  expect(errors[0]).toMatch(/No script has been generated/);
  expect(errors[1]).toMatch(/not for ZZRUN-2/);
  expect(errors[2]).toMatch(/production\.test.*not in STAGE/);
  expect(errors[3]).toMatch(/cannot be checked/);
  expect(errors[4]).toMatch(/STAGE_TEST_DATA_NOT_SET/);
  expect(run).toHaveBeenCalledTimes(1);
});

it('does not accept a pass when the report shows another test', async () => {
  write('ZZRUN-1');
  report.mockReturnValue({ errors: [], specs: [{ title: 'ZZRUN-10: Other', file: 'f', errors: [] }] });
  const job = new ExecutionJobs().start('tester', ['ZZRUN-1'], STAGE);
  expect(await finish(job)).toEqual(['failed']);
  expect(job.items[0].error).toMatch(/does not show that ZZRUN-1 was run/);
});

it('records the original and the healed run, and never stores test data', async () => {
  process.env.STAGE_TEST_DATA_PASSWORD = 'hunter22';
  write('ZZRUN-1');
  const failure = { category: 'locator', message: 'fill("hunter22") failed', canHeal: true };
  run.mockResolvedValue({ id: 'run-ZZRUN-1.spec.ts', status: 'passed', errors: [], original: { id: 'first', failure, originalSelector: '#a', newSelector: '#b', strategy: 's', copy: { originalCode: 'old', healedCode: 'new' } } });
  const store = new JobStore();
  const reviews = new ReviewService();
  const job = new ExecutionJobs(store, reviews).start('tester', ['ZZRUN-1'], STAGE);
  await finish(job);
  expect(job.items[0]).toMatchObject({
    status: 'passed',
    original: { runId: 'first', status: 'failed', failure: { category: 'locator', message: 'fill("[PASSWORD]") failed' } },
    healed: { status: 'passed', originalSelector: '#a', newSelector: '#b' },
  });
  // The run passed, and that says nothing about approval
  expect(reviews.list()).toEqual([
    expect.objectContaining({ id: job.items[0].reviewId, status: 'pending', fileName: 'ZZRUN-1.spec.ts', issueKey: 'ZZRUN-1', jobId: job.id, environment: 'STAGE', originalRunId: 'first', originalCode: 'old', healedCode: 'new' }),
  ]);
  expect(JSON.stringify([store.list(), reviews.list()])).not.toContain('hunter22');
});

it('stops the test in progress and skips the rest when cancelled', async () => {
  ['ZZRUN-1', 'ZZRUN-2'].forEach((key) => write(key));
  run.mockImplementation(({ signal }) => new Promise((resolve) => signal.addEventListener('abort', () => resolve({ id: 'x', status: 'error', errors: [] }))));
  const jobs = new ExecutionJobs();
  const job = jobs.start('tester', ['ZZRUN-1', 'ZZRUN-2'], STAGE);
  while (!run.mock.calls.length) await new Promise((resolve) => setTimeout(resolve, 5));
  jobs.cancel(job);
  expect(await finish(job)).toEqual(['cancelled', 'cancelled']);
  expect(job.status).toBe('cancelled');
  expect(run).toHaveBeenCalledTimes(1);
});

it('asks for no review when the healed copy failed, and says so when a review cannot be saved', async () => {
  write('ZZRUN-1');
  const failure = { category: 'locator', message: 'm', canHeal: true };
  const original = { id: 'first', failure, originalSelector: '#a', newSelector: '#b', strategy: 's', copy: { originalCode: 'old', healedCode: 'new' } };
  const reviews = new ReviewService();
  const create = jest.spyOn(reviews, 'create').mockImplementation(() => {
    throw new Error('disk full');
  });
  run.mockResolvedValueOnce({ id: 'run-ZZRUN-1.spec.ts', status: 'failed', errors: [], failure, original });
  const jobs = new ExecutionJobs(new JobStore(), reviews);
  const failed = jobs.start('tester', ['ZZRUN-1'], STAGE);
  expect(await finish(failed)).toEqual(['failed']);
  expect(create).not.toHaveBeenCalled();

  run.mockResolvedValueOnce({ id: 'run-ZZRUN-1.spec.ts', status: 'passed', errors: [], original });
  const unsaved = jobs.start('tester', ['ZZRUN-1'], STAGE);
  await finish(unsaved);
  expect(unsaved.items[0]).toMatchObject({ status: 'passed', error: expect.stringContaining('disk full') });
  expect(unsaved.items[0].reviewId).toBeUndefined();
});

it('records which version was run, unless it changed during the run', async () => {
  ['ZZRUN-1', 'ZZRUN-2'].forEach((key) => write(key));
  const file = path.join(scripts, 'ZZRUN-1.spec.ts');
  const version = hashScript(fs.readFileSync(file, 'utf-8'));
  run.mockImplementation(async ({ testFile }) => {
    if (testFile === 'ZZRUN-2.spec.ts') fs.appendFileSync(path.join(scripts, testFile), '// edited\n');
    return { id: `run-${testFile}`, status: 'passed', errors: [] };
  });
  const job = new ExecutionJobs().start('tester', ['ZZRUN-1', 'ZZRUN-2'], STAGE);
  expect(await finish(job)).toEqual(['passed', 'passed']);
  expect(job.items.map((item) => item.scriptHash)).toEqual([version, undefined]);
});
