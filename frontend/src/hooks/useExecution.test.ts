import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { apiService } from '@/utils/api-client';
import { moveUrl, useEnvironments } from './useEnvironments';
import { ExecutionItem, ExecutionJob, summarize, useExecution } from './useExecution';
import { useJobHistory } from './useJobHistory';

vi.mock('@/utils/api-client', () => ({ apiService: { get: vi.fn(), post: vi.fn() } }));

const get = vi.mocked(apiService.get);
const post = vi.mocked(apiService.post);
const initial = useExecution.getState();
const state = () => useExecution.getState();
const job = (id: string, finished: boolean, ...statuses: ExecutionItem['status'][]): ExecutionJob => ({
  id, type: 'execute', environment: 'STAGE', baseUrl: 'https://stage.test/', createdAt: '2027-01-01T10:00:00Z',
  finishedAt: finished ? '2027-01-01T10:01:00Z' : undefined,
  status: finished ? 'completed' : 'running',
  items: statuses.map((status, i) => ({ key: `GEN-${i + 1}`, status, outcome: status })),
});

beforeEach(() => {
  vi.useFakeTimers();
  get.mockReset();
  post.mockReset();
  useExecution.setState(initial, true);
});
afterEach(() => vi.useRealTimers());

it('follows a run until it is finished', async () => {
  post.mockResolvedValue(job('a', false, 'running', 'queued'));
  get.mockResolvedValueOnce(job('a', false, 'passed', 'running')).mockResolvedValueOnce(job('a', true, 'passed', 'failed'));
  await state().start(['GEN-1', 'GEN-2'], 'STAGE');
  expect(post).toHaveBeenCalledWith('/jobs/execute', { issueKeys: ['GEN-1', 'GEN-2'], environment: 'STAGE' });
  await vi.advanceTimersByTimeAsync(10_000);
  expect(state().job?.items.map((item) => item.status)).toEqual(['passed', 'failed']);
  expect(get).toHaveBeenCalledTimes(2);
});

it('runs again only what did not pass, in the same environment', async () => {
  post.mockResolvedValue(job('a', true, 'passed', 'failed', 'cancelled'));
  await state().start(['GEN-1', 'GEN-2', 'GEN-3'], 'STAGE');
  await state().retryUnfinished();
  expect(post).toHaveBeenLastCalledWith('/jobs/execute', { issueKeys: ['GEN-2', 'GEN-3'], environment: 'STAGE' });
});

it('a slow answer about an older job does not replace a newer one', async () => {
  let answer: (value: ExecutionJob) => void = () => {};
  get.mockReturnValueOnce(new Promise((resolve) => (answer = resolve))).mockResolvedValueOnce(job('new', true, 'passed'));
  const slow = state().open('old');
  await state().open('new');
  answer(job('old', true, 'failed'));
  await slow;
  expect(state().job?.id).toBe('new');
});

it('shows a refused run as an error', async () => {
  post.mockRejectedValue(new Error('Set UAT_BASE_URL in backend/.env'));
  await state().start(['GEN-1'], 'UAT');
  expect(state()).toMatchObject({ error: 'Set UAT_BASE_URL in backend/.env', isStarting: false, job: null });
});

it('counts healed tests by their review, and runs again only what failed or was cancelled', () => {
  const items = job('a', true, 'passed', 'failed', 'cancelled', 'passed', 'passed').items;
  items[3].outcome = 'passed-awaiting-review';
  items[4].outcome = 'passed-rejected';
  expect(summarize(items)).toEqual({
    outcomes: { passed: 1, failed: 1, cancelled: 1, 'passed-awaiting-review': 1, 'passed-rejected': 1 },
    unfinished: 2,
  });

  // A healed pass is two runs for Playwright
  items[0].original = { runId: 'a', status: 'passed' };
  items[3].original = { runId: 'b', status: 'failed' };
  items[3].healed = { runId: 'c', status: 'passed', originalSelector: '#a', newSelector: '#b' };
  expect(summarize(items).raw).toEqual({ passed: 2, failed: 1 });
});

it('never selects an environment by itself, and keeps the page when it changes', async () => {
  const environments = [{ name: 'STAGE', baseUrl: 'https://stage.test/' }, { name: 'UAT', baseUrl: 'https://uat.test/app/' }];
  get.mockResolvedValue({ environments });
  await useEnvironments.getState().load();
  expect(useEnvironments.getState()).toMatchObject({ environments, selected: '' });
  expect(moveUrl('', environments, 'STAGE')).toBe('https://stage.test/');
  expect(moveUrl('https://stage.test/login', environments, 'UAT')).toBe('https://uat.test/app/login');
  expect(moveUrl('https://other.test/login', environments, 'UAT')).toBe('https://uat.test/app/');
  expect(moveUrl('https://other.test/login', environments, '')).toBe('https://other.test/login');
});

it('reads the history of one test case', async () => {
  get.mockResolvedValue({ jobs: [] });
  await useJobHistory.getState().load('GEN-1');
  expect(get).toHaveBeenCalledWith('/jobs', { issueKey: 'GEN-1' });
});
