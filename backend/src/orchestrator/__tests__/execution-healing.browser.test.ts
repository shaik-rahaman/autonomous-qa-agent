/** Runs real specs in Chromium against a local site: the failing field exists only on the second page. */
import fs from 'fs';
import { createServer, Server } from 'http';
import { AddressInfo } from 'net';
import os from 'os';
import path from 'path';
import { executorService } from '../../execution/executor-service';
import { getRunArtifacts, readFailurePage } from '../../execution/run-artifacts';
import { findScreenshot, readRunDetails } from '../../execution/run-details';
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

it('heals a wrong role locator in a project of its own, and records the run', async () => {
  const project = fs.mkdtempSync(path.join(os.tmpdir(), 'qa-project-'));
  const source = path.resolve(dir, '../../../..');
  for (const name of ['playwright.config.ts', 'tsconfig.json', 'tsconfig.run.json', 'support', 'helpers']) fs.cpSync(path.join(source, name), path.join(project, name), { recursive: true });
  fs.symlinkSync(path.join(source, 'node_modules'), path.join(project, 'node_modules'));
  fs.mkdirSync(path.join(project, 'tests/ui'), { recursive: true });
  const scriptPath = path.join(project, 'tests/ui/menu.spec.ts');
  const code = `import { test, expect } from '@playwright/test';\n\ntest('saves', async ({ page }) => {\n  await page.goto('${base}/form');\n  await page.getByRole('button', { name: 'Savve' }).click({ timeout: 2000 });\n  await expect(page.getByText('Form')).toBeVisible();\n});\n`;
  fs.writeFileSync(scriptPath, code);
  const result = await runWithLangChain({ testFile: 'menu.spec.ts', targetUrl: base, project: { dir: project, scriptPath } });
  runs.push(result.id, result.original?.id || result.id);
  const files = fs.readdirSync(path.dirname(scriptPath));
  const saved = fs.readFileSync(scriptPath, 'utf-8');
  fs.rmSync(project, { recursive: true, force: true });
  expect(result).toMatchObject({ status: 'passed', healed: true, original: { originalSelector: "getByRole('button', { name: 'Savve' })", newSelector: 'getByRole("button", { name: "Save" })' } });
  expect([files, saved]).toEqual([['menu.spec.ts'], code]);
  const details = readRunDetails(result.id, (text) => text)!;
  expect(details.tests[0]).toMatchObject({ title: 'saves', status: 'passed' });
  expect(fs.existsSync(findScreenshot(result.id, 0)!)).toBe(true);
});

it('does not heal a wrong role locator that a check uses', async () => {
  const file = spec('asserted', `  await page.goto('${base}/form');\n  const save = page.getByRole('button', { name: 'Savve' });\n  await save.click({ timeout: 2000 });\n  await expect(save).toBeVisible();`);
  const result = await runWithLangChain({ testFile: file });
  runs.push(result.id);
  expect(result).toMatchObject({ status: 'failed', healed: false, failure: { canHeal: false, message: expect.stringMatching(/a check in this test uses/) } });
});
