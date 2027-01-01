/** The run status and the review status stay separate, and every API and report shows both. */
import axios from 'axios';
import { randomUUID } from 'crypto';
import express from 'express';
import fs from 'fs';
import { Server } from 'http';
import { AddressInfo } from 'net';
import os from 'os';
import path from 'path';
import { executorService } from '../../execution/executor-service';
import { getRunArtifacts } from '../../execution/run-artifacts';
import { runWithLangChain } from '../../orchestrator/langchain.orchestrator';
import { ReviewService } from '../../review/review.service';
import { scriptExecutor } from '../../services/script-executor';
import { JobStore } from '../../store/job-store';
import { Review, ReviewStatus, ReviewStore } from '../../store/review-store';
import { createJobRouter } from '../job-routes';
import { createReportRouter } from '../report-routes';
import routes from '../routes';

jest.mock('../../orchestrator/langchain.orchestrator', () => ({ runWithLangChain: jest.fn() }));

// run status, healed, review status, expected outcome, text in the report
const CASES: [string, boolean, ReviewStatus | undefined, string, string | undefined][] = [
  ['passed', false, undefined, 'passed', undefined],
  ['failed', false, undefined, 'failed', undefined],
  ['passed', true, 'pending', 'passed-awaiting-review', 'Passed – Awaiting Review'],
  ['passed', true, 'approved', 'passed-approved', 'Passed – Approved'],
  ['passed', true, 'rejected', 'passed-rejected', 'Passed – Rejected'],
  ['passed', true, 'superseded', 'passed-superseded', 'Passed – Superseded'],
  ['passed', true, undefined, 'passed-not-reviewed', 'Passed – Not Reviewed'],
];

const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'outcomes-'));
const store = new ReviewStore();
const reviews = new ReviewService(store);
const http = axios.create({ validateStatus: () => true });
const runId = (i: number) => `exec-${process.pid}${i}-outcome`;
const jobId = randomUUID();
let server: Server;

const addReview = (healedRunId: string, status: ReviewStatus): Review => {
  const review: Review = {
    id: randomUUID(), status, createdAt: new Date().toISOString(), fileName: `${healedRunId}.spec.ts`, originalRunId: 'r0', healedRunId,
    failure: 'not found', originalSelector: '#a', newSelector: '#b', originalCode: 'a', healedCode: 'b', history: [{ at: '', actor: 'system', action: 'created' }, { at: '', actor: 'system', action: 'applied' }],
  };
  store.save(review);
  return review;
};

beforeAll(async () => {
  const items: any[] = CASES.map(([status, healed, review], i) => {
    const id = runId(i);
    const { reportDir } = getRunArtifacts(id)!;
    fs.mkdirSync(reportDir, { recursive: true });
    fs.writeFileSync(path.join(reportDir, 'index.html'), '<html><body class="x"><div id="root"></div></body></html>');
    executorService.saveExecution(id, { id, testFile: 'x.spec.ts', status, healed, errors: [] } as any);
    const reviewId = review && addReview(id, review).id;
    const run = { runId: id, status };
    return { key: `GEN-${i}`, status, reviewId, original: healed ? { runId: 'r0', status: 'failed' } : run, healed: healed ? run : undefined };
  });
  items[1].original = { runId: runId(1), status: 'failed', failure: { category: 'assertion', message: 'Expected 2' } };
  items[2].original.failure = { category: 'locator', message: 'waiting for #a' };
  Object.assign(items[2].healed, { originalSelector: '#a', newSelector: '#b', strategy: 'fast_path', confidence: 0.9 });
  new JobStore(folder).save({ id: jobId, type: 'execute', actor: 'local', createdAt: new Date().toISOString(), finishedAt: new Date().toISOString(), status: 'completed', environment: 'STAGE', items } as any);

  const app = express().use(express.json()).use('/report', createReportRouter(reviews)).use('/api', routes).use('/api', createJobRouter(new JobStore(folder), reviews));
  app.locals.reviews = reviews;
  await new Promise<void>((resolve) => (server = app.listen(0, '127.0.0.1', resolve)));
  http.defaults.baseURL = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterAll(async () => {
  await new Promise((resolve) => server.close(resolve));
  CASES.forEach((_, i) => fs.rmSync(getRunArtifacts(runId(i))!.dir, { recursive: true, force: true }));
  fs.rmSync(folder, { recursive: true, force: true });
});

describe.each(CASES.map((entry, i) => [i, ...entry] as const))('%i: %s, healed %s, review %s', (i, status, healed, review, outcome, notice) => {
  const expected = { status, outcome, ...(review && { review }) };

  it('is the same in the job, the single run and the list of runs', async () => {
    const job = (await http.get(`/api/jobs/${jobId}`)).data;
    const single = (await http.get(`/api/execution/${runId(i)}`)).data;
    const listed = (await http.get('/api/executions')).data.executions.find(({ id }: any) => id === runId(i));
    for (const result of [job.items[i], single, listed]) {
      expect(result).toMatchObject(expected);
      expect(result.review).toBe(review);
    }
  });

  it('is shown in the report, and only for a healed pass', async () => {
    const page = (await http.get(`/report/${runId(i)}/`)).data;
    expect(page).toContain('<div id="root">');
    if (notice) {
      expect(page).toContain(`Review outcome: ${notice}`);
      expect(page).toContain("Playwright's raw result");
    }
    else expect(page).not.toContain('role="status"');
  });
});

it('counts run statuses and reviews apart in the history', async () => {
  const [job] = (await http.get('/api/jobs')).data.jobs;
  expect(job.counts).toEqual({ passed: 6, failed: 1 });
  expect(job.outcomes).toEqual(Object.fromEntries(CASES.map(([, , , outcome]) => [outcome, 1])));
});

it('lists what healing did, and leaves a failed check alone', async () => {
  const { withoutHealing, healings } = (await http.get('/api/healings')).data;
  expect(withoutHealing).toBe(1);
  expect(healings).toHaveLength(6);
  expect(healings[0]).toMatchObject({ key: 'GEN-1', category: 'assertion', retries: 0, outcome: 'failed' });
  expect(healings[0].newSelector).toBeUndefined();
  expect(healings[1]).toMatchObject({ key: 'GEN-2', category: 'locator', originalSelector: '#a', newSelector: '#b', confidence: 0.9, retries: 1, result: 'passed', outcome: 'passed-awaiting-review', jobId });
});

it('follows a decision at once, without changing the run status', async () => {
  const i = 2;
  const { reviewId } = (await http.get(`/api/execution/${runId(i)}`)).data;
  reviews.reject(reviewId, 'rita', 'wrong element');
  expect((await http.get(`/api/execution/${runId(i)}`)).data).toMatchObject({ status: 'passed', review: 'rejected', outcome: 'passed-rejected' });
  expect((await http.get(`/api/jobs/${jobId}`)).data.items[i]).toMatchObject({ status: 'passed', review: 'rejected', outcome: 'passed-rejected' });
  const report = await http.get(`/report/${runId(i)}/`);
  expect(report.data).toContain('Passed – Rejected');
  expect(report.headers['cache-control']).toBe('no-store');
});

it.each([['/api/execute', 'passed-awaiting-review'], ['/api/scripts/execute', 'passed-not-reviewed']])('POST %s answers %s for a healed pass', async (url, outcome) => {
  const scripts = scriptExecutor.getGeneratedScriptsDirectory();
  const fileName = `zz-outcome-${process.pid}.spec.ts`;
  const script = 'import { test } from "@playwright/test";\ntest("x", async ({ page }) => { await page.goto("https://a.test"); await page.click("#a"); });\n';
  jest.spyOn(scriptExecutor, 'executeScript').mockResolvedValue({ success: true, fileName: 'temp-1-pasted.spec.ts' } as any);
  fs.writeFileSync(path.join(scripts, fileName), script);
  jest.mocked(runWithLangChain).mockResolvedValue({
    id: `exec-${process.pid}${url.length}-post`, status: 'passed', healed: true, errors: [],
    original: { id: 'r1', failure: { category: 'locator', message: 'x', canHeal: true }, originalSelector: '#a', newSelector: '#b', strategy: 's', copy: { originalCode: script, healedCode: script } },
  } as any);
  try {
    const { data } = await http.post(url, { fileName, script });
    expect(data).toMatchObject({ status: 'passed', healed: true, outcome });
  } finally {
    fs.rmSync(path.join(scripts, fileName));
  }
});
