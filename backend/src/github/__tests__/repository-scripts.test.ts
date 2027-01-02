import fs from 'fs';
import os from 'os';
import path from 'path';
import { readRunReport } from '../../execution/run-artifacts';
import { ExecutionJob, ExecutionJobs } from '../../jobs/execution-jobs';
import { runWithLangChain } from '../../orchestrator/langchain.orchestrator';
import { ReviewService } from '../../review/review.service';
import { FakeGitHub } from '../__mocks__/fake-github';
import { GitHubClient } from '../github.client';
import { RepositoryScripts } from '../repository-scripts';

jest.mock('../../orchestrator/langchain.orchestrator', () => ({ runWithLangChain: jest.fn() }));
jest.mock('../../execution/run-artifacts', () => ({ ...jest.requireActual('../../execution/run-artifacts'), readRunReport: jest.fn() }));

const STAGE = { name: 'STAGE' as const, baseUrl: 'https://stage.test/' };
const spec = (title: string, url: string) => `import { test } from "@playwright/test";\ntest("${title}", async ({ page }) => { await page.goto(${url}); });\n`;
const LOGIN = 'pw-ai-agents/tests/ui/login.spec.ts';
const FILES = {
  [LOGIN]: spec('Logs in', '"./login"'),
  'pw-ai-agents/tests/ui/variable.spec.ts': spec('Opens a variable', 'URL_OF_APP'),
  'pw-ai-agents/tests/ui/generated/scripts/GEN-9.spec.ts': spec('GEN-9: Menu', '"https://other.test/"'),
  'pw-ai-agents/tests/ui/generated/scripts/temp-1.spec.ts': spec('Temp', '"./"'),
  'pw-ai-agents/playwright.config.ts': 'export default {};',
  'pw-ai-agents/helpers/a.ts': 'export const a = 1;',
  'pw-ai-agents/src/index.ts': 'not needed',
  'backend/src/x.spec.ts': 'not a script',
};
let github: FakeGitHub;
let folder: string;
let scripts: RepositoryScripts;

beforeEach(async () => {
  github = new FakeGitHub();
  github.push('main', FILES);
  await github.start();
  folder = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'repository-')), 'copies');
  scripts = new RepositoryScripts({ repository: 'owner/repo', token: 'x' }, new GitHubClient('owner/repo', 'x', github.url), folder);
});
afterEach(async () => {
  await github.stop();
  fs.rmSync(path.dirname(folder), { recursive: true, force: true });
});

it('lists the scripts of the base branch, and reads each file once', async () => {
  const { scripts: found, branch, temporaryCount } = await scripts.list();
  expect(branch).toBe('main');
  expect(found.map(({ path: name, kind, issueKey }) => [path.basename(name), kind, issueKey])).toEqual([
    ['GEN-9.spec.ts', 'generated', 'GEN-9'],
    ['login.spec.ts', 'written', undefined],
    ['variable.spec.ts', 'written', undefined],
  ]);
  expect(found[0].addresses).toEqual(['https://other.test/']);
  expect(temporaryCount).toBe(1);
  expect(found[2].problem).toMatch(/variable/);
  const before = github.requests.length;
  await scripts.list();
  expect(github.requests.slice(before).filter(({ path: name }) => name.includes('blobs'))).toEqual([]);
  expect(github.writes).toEqual([]);
});

it('reads only test scripts', async () => {
  expect((await scripts.get(LOGIN))?.code).toBe(FILES[LOGIN]);
  expect(await scripts.get('backend/src/x.spec.ts')).toBeUndefined();
  expect(await scripts.get('pw-ai-agents/tests/../../backend/src/x.spec.ts')).toBeUndefined();
});

it('copies the project once per commit, without links out of the copy except the packages', async () => {
  const { dir, commit } = await scripts.checkOut();
  expect(dir).toBe(path.join(folder, commit));
  expect(fs.readdirSync(dir).sort()).toEqual(['helpers', 'node_modules', 'playwright.config.ts', 'support', 'tests', 'tsconfig.run.json']);
  github.push('main', { [LOGIN]: spec('Changed', '"./"') });
  const next = await scripts.checkOut();
  expect(next.commit).not.toBe(commit);
  expect(fs.existsSync(dir)).toBe(false);
  expect(fs.readFileSync(path.join(next.dir, 'tests/ui/login.spec.ts'), 'utf-8')).toContain('Changed');
});

it('says what is missing without a token', async () => {
  const without = new RepositoryScripts({ repository: 'owner/repo', problem: 'Set GITHUB_TOKEN' }, undefined, folder);
  await expect(without.list()).rejects.toThrow('Set GITHUB_TOKEN');
});

describe('a run', () => {
  const run = runWithLangChain as unknown as jest.Mock;
  const finish = async (job: ExecutionJob) => {
    while (!job.finishedAt) await new Promise((resolve) => setTimeout(resolve, 5));
    return job.items;
  };
  beforeEach(() => {
    run.mockReset().mockResolvedValue({ id: 'run-1', status: 'passed', errors: [] });
    (readRunReport as jest.Mock).mockReturnValue({ errors: [], specs: [{ title: 'Logs in', file: 'f', errors: [] }] });
  });

  it('uses the copy, and refuses scripts that leave the environment', async () => {
    const other = 'pw-ai-agents/tests/ui/generated/scripts/GEN-9.spec.ts';
    const items = await finish(new ExecutionJobs(undefined, undefined, scripts).start('tester', [], STAGE, [LOGIN, other, 'pw-ai-agents/tests/gone.spec.ts']));
    expect(items.map(({ status }) => status)).toEqual(['passed', 'failed', 'failed']);
    expect(items[0]).toMatchObject({ source: 'repository', commit: github.branches.get('main'), summary: 'Logs in' });
    expect(items[1].error).toMatch(/other\.test.*not in STAGE/);
    expect(items[2].error).toMatch(/no longer in the repository/);
    expect(run).toHaveBeenCalledTimes(1);
    expect(run.mock.calls[0][0].project.scriptPath).toBe(path.join(folder, items[0].commit!, 'tests/ui/login.spec.ts'));
  });

  it('shows what healing changed, and offers nothing to approve', async () => {
    const original = { id: 'first', failure: { category: 'locator', message: 'm', canHeal: true }, originalSelector: '#a', newSelector: '#b', strategy: 's', copy: { originalCode: 'old', healedCode: 'new' } };
    run.mockResolvedValue({ id: 'run-1', status: 'passed', errors: [], original });
    const reviews = new ReviewService();
    const [item] = await finish(new ExecutionJobs(undefined, reviews, scripts).start('tester', [], STAGE, [LOGIN]));
    expect(item.healed).toMatchObject({ status: 'passed', newSelector: '#b' });
    expect(item.healedDiff?.flat().map(({ text }) => text)).toEqual(['old', 'new']);
    expect(item.reviewId).toBeUndefined();
    expect(reviews.list()).toEqual([]);
  });
});
