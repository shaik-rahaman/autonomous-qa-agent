/** Runs real specs in Chromium against a local site: the failing field exists only on the second page. */
import fs from 'fs';
import { createServer, Server } from 'http';
import { AddressInfo } from 'net';
import path from 'path';
import { executorService } from '../../execution/executor-service';
import { getRunArtifacts, readFailurePage } from '../../execution/run-artifacts';
import { scriptExecutor } from '../../services/script-executor';
import { runWithLangChain } from '../langchain.orchestrator';

jest.setTimeout(240000);

const dir = scriptExecutor.getGeneratedScriptsDirectory();
const files: string[] = [];
const runs: string[] = [];
let server: Server;
let base: string;

const spec = (name: string, body: string) => {
  const file = `browser-test-${name}-${process.pid}.spec.ts`;
  files.push(file);
  fs.writeFileSync(path.join(dir, file), `import { test, expect } from '@playwright/test';\n\ntest('${name}', async ({ page }) => {\n${body}\n});\n`);
  return file;
};

beforeAll(async () => {
  process.env.HEADLESS = 'true';
  server = createServer((req, res) => {
    res.setHeader('Content-Type', 'text/html');
    res.end(req.url === '/form' ? '<h1>Form</h1><input name="username"><button id="save">Save</button>' : '<h1>Home</h1><a href="/form">Next</a>');
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

afterAll(async () => {
  for (const name of fs.readdirSync(dir)) {
    if (files.some((f) => name.includes(f.replace('.spec.ts', '')))) fs.rmSync(path.join(dir, name));
  }
  for (const id of runs) fs.rmSync(getRunArtifacts(id)!.dir, { recursive: true, force: true });
  await new Promise((resolve) => server.close(resolve));
});

it('reports a passing test as passed, with its own report', async () => {
  const result = await executorService.executeTest(spec('pass', `  await page.goto('${base}/');\n  await expect(page.getByText('Home')).toBeVisible();`));
  runs.push(result.id);
  expect(result).toMatchObject({ status: 'passed', passed: 1, failed: 0 });
  expect(fs.existsSync(path.join(getRunArtifacts(result.id)!.reportDir, 'index.html'))).toBe(true);
});

it('records the page a test failed on', async () => {
  const result = await executorService.executeTest(
    spec('fail', `  await page.goto('${base}/');\n  await page.getByText('Next').click();\n  await page.locator('#missing').click({ timeout: 2000 });`),
  );
  runs.push(result.id);
  expect(result).toMatchObject({ status: 'failed', failed: 1 });
  expect(readFailurePage(result.id)?.url).toBe(`${base}/form`);
});

it('heals a wrong selector on a later page and passes on retry, without a URL from the caller', async () => {
  const file = spec('heal', `  await page.goto('${base}/');\n  await page.getByText('Next').click();\n  await page.locator("[name='usernam']").fill('x', { timeout: 2000 });`);
  const before = fs.readFileSync(path.join(dir, file), 'utf-8');
  const result = await runWithLangChain({ testFile: file });
  runs.push(result.id);
  expect(result).toMatchObject({ status: 'passed', healed: true });
  expect(result.healingDetails?.newSelector).toContain('username');
  expect(fs.readFileSync(path.join(dir, file), 'utf-8')).toBe(before);
  expect(result.original?.copy?.originalCode).toBe(before);
  expect(result.original?.copy?.healedCode).toContain('username');
  expect(fs.readdirSync(dir).filter((name) => name.startsWith('temp-healed-') && name.includes(file))).toEqual([]);
});
