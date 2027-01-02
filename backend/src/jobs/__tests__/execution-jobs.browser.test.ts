/** Runs saved scripts in Chromium against two local sites that stand for STAGE and UAT. */
import fs from 'fs';
import { createServer, Server } from 'http';
import { AddressInfo } from 'net';
import path from 'path';
import { Environment } from '../../config/environments';
import { executorService } from '../../execution/executor-service';
import { getRunArtifacts } from '../../execution/run-artifacts';
import { scriptExecutor } from '../../services/script-executor';
import { ReviewService } from '../../review/review.service';
import { ExecutionItem, ExecutionJob, ExecutionJobs } from '../execution-jobs';

jest.setTimeout(240000);

const dir = scriptExecutor.getGeneratedScriptsDirectory();
const servers: Server[] = [];
const runs: string[] = [];
const environments: Record<string, Environment> = {};
const reviews = new ReviewService();
const jobs = new ExecutionJobs(undefined, reviews);

const page = (site: string, url = '') => {
  if (url.startsWith('/app/broken')) return '<h1>Oops</h1>';
  return `<h1>${site}</h1><input name="username"><button id="off" disabled>Off</button><a href="/app/next">Next</a>`;
};

beforeAll(async () => {
  process.env.HEADLESS = 'true';
  for (const name of ['STAGE', 'UAT'] as const) {
    const server = createServer((req, res) => {
      res.writeHead(req.url?.startsWith('/app/broken') ? 500 : 200, { 'Content-Type': 'text/html' });
      res.end(page(name, req.url));
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    servers.push(server);
    environments[name] = { name, baseUrl: `http://127.0.0.1:${(server.address() as AddressInfo).port}/app/` };
  }
});

afterAll(async () => {
  for (const name of fs.readdirSync(dir)) if (name.includes('ZZWEB-')) fs.rmSync(path.join(dir, name));
  for (const id of runs) fs.rmSync(getRunArtifacts(id)!.dir, { recursive: true, force: true });
  await Promise.all(servers.map((server) => new Promise((resolve) => server.close(resolve))));
});

const write = (key: string, body: string) =>
  fs.writeFileSync(path.join(dir, `${key}.spec.ts`), `import { test, expect } from "@playwright/test";\n\ntest("${key}: Test", async ({ page }) => {\n  page.setDefaultTimeout(2000);\n${body}\n});\n`);

async function finish(job: ExecutionJob): Promise<ExecutionItem[]> {
  while (!job.finishedAt) await new Promise((resolve) => setTimeout(resolve, 50));
  for (const item of job.items) for (const run of [item.original, item.healed]) if (run) runs.push(run.runId);
  return job.items;
}

it('runs the same script in STAGE and in UAT', async () => {
  write('ZZWEB-1', '  await page.goto("./home");\n  await page.getByText("Next").click();\n  await expect(page).toHaveURL("./next");\n  await expect(page.getByRole("heading")).toHaveText("UAT");');
  const [stage] = await finish(jobs.start('tester', ['ZZWEB-1'], environments.STAGE));
  const [uat] = await finish(jobs.start('tester', ['ZZWEB-1'], environments.UAT));
  expect(uat).toMatchObject({ status: 'passed', original: { status: 'passed' } });
  // The heading differs, which is a failed check and must stay one
  expect(stage).toMatchObject({ status: 'failed', original: { failure: { category: 'assertion' } } });
  expect(stage.healed).toBeUndefined();
});

it('tells failures apart, and heals only the locator', async () => {
  const bodies = {
    'ZZWEB-2': '  await page.goto("./");\n  await page.locator("[name=\'usernam\']").fill("x");',
    'ZZWEB-3': '  await page.goto("./");\n  await page.locator("[name=\'usernam\']").fill("x");\n  await expect(page.locator("[name=\'usernam\']")).toHaveValue("x");',
    'ZZWEB-4': '  await page.goto("./");\n  await page.locator("#off").click();',
    'ZZWEB-5': '  await page.goto("./broken");\n  await page.locator("[name=\'username\']").fill("x");',
  };
  Object.entries(bodies).forEach(([key, body]) => write(key, body));
  const [healed, shared, disabled, broken] = await finish(jobs.start('tester', Object.keys(bodies), environments.STAGE));

  expect(healed).toMatchObject({ status: 'passed', original: { status: 'failed', failure: { category: 'locator' } }, healed: { status: 'passed', originalSelector: "[name='usernam']" } });
  expect(healed.healed!.runId).not.toBe(healed.original!.runId);
  expect(fs.readFileSync(path.join(dir, 'ZZWEB-2.spec.ts'), 'utf-8')).toContain("[name='usernam']");

  expect(shared).toMatchObject({ status: 'failed', original: { failure: { category: 'locator', message: expect.stringContaining('a check in this test uses the same locator') } } });
  expect(disabled).toMatchObject({ status: 'failed', original: { failure: { category: 'application' } } });
  expect(broken).toMatchObject({ status: 'failed', original: { failure: { category: 'application', message: expect.stringContaining('HTTP 500') } } });
  for (const item of [shared, disabled, broken]) expect(item.healed).toBeUndefined();

  // Nothing is left behind that could be committed
  expect(fs.readdirSync(dir).filter((name) => name.startsWith('temp-healed-') && name.includes('ZZWEB-'))).toEqual([]);
  expect(reviews.list('pending').map(({ id }) => id)).toEqual([healed.reviewId]);
});

it('passes without healing once the healing is approved', async () => {
  const [review] = reviews.list('pending');
  reviews.approve(review.id, 'rita');
  const [item] = await finish(jobs.start('tester', ['ZZWEB-2'], environments.STAGE));
  expect(item).toMatchObject({ status: 'passed', original: { status: 'passed' } });
  expect(item.healed).toBeUndefined();
});

it('stops a running test when cancelled', async () => {
  write('ZZWEB-6', '  await page.goto("./");\n  await page.waitForTimeout(25000);');
  const job = jobs.start('tester', ['ZZWEB-6'], environments.STAGE);
  await new Promise((resolve) => setTimeout(resolve, 4000));
  const cancelledAt = Date.now();
  jobs.cancel(job);
  const [item] = await finish(job);
  expect(item.status).toBe('cancelled');
  expect(Date.now() - cancelledAt).toBeLessThan(11000);
});

it('a run without an environment does not receive the keys of the backend either', async () => {
  Object.assign(process.env, { GROQ_API_KEY: 'backend-key', ZZWEB_TOKEN: 'backend-token' });
  write('ZZWEB-9', '  expect([process.env.GROQ_API_KEY, process.env.ZZWEB_TOKEN].join("")).toBe("");');
  const { id, status } = await executorService.executeTest('ZZWEB-9.spec.ts');
  runs.push(id);
  expect(status).toBe('passed');
});
