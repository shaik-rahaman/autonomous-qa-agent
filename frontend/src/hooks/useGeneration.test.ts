import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { apiService } from '@/utils/api-client';
import { GenerationItem, GenerationJob, useGeneration } from './useGeneration';

vi.mock('@/utils/api-client', () => ({ apiService: { get: vi.fn(), post: vi.fn() } }));

const get = vi.mocked(apiService.get);
const post = vi.mocked(apiService.post);
const initial = useGeneration.getState();
const state = () => useGeneration.getState();
const job = (status: GenerationJob['status'], ...statuses: GenerationItem['status'][]): GenerationJob => ({
  id: 'j1',
  url: 'https://app.test',
  status,
  items: statuses.map((s, i) => ({ key: `GEN-${i + 1}`, status: s })),
});

beforeEach(() => {
  vi.useFakeTimers();
  get.mockReset();
  post.mockReset();
  useGeneration.setState(initial, true);
});
afterEach(() => vi.useRealTimers());

it('follows a job until every test case is done', async () => {
  post.mockResolvedValue(job('running', 'running', 'queued'));
  get.mockResolvedValueOnce(job('running', 'generated', 'running')).mockResolvedValueOnce(job('completed', 'generated', 'failed'));
  await state().start(['GEN-1', 'GEN-2'], ' https://app.test ');
  expect(post).toHaveBeenCalledWith('/jobs/generate', { issueKeys: ['GEN-1', 'GEN-2'], url: 'https://app.test' });
  await vi.advanceTimersByTimeAsync(10_000);
  expect(state().job?.items.map((item) => item.status)).toEqual(['generated', 'failed']);
  expect(get).toHaveBeenCalledTimes(2);
});

it('keeps following a cancelled job while a test case is still running', async () => {
  post.mockResolvedValueOnce(job('running', 'running', 'queued')).mockResolvedValueOnce(job('cancelled', 'running', 'cancelled'));
  get.mockResolvedValue(job('cancelled', 'generated', 'cancelled'));
  await state().start(['GEN-1', 'GEN-2'], 'https://app.test');
  await state().cancel();
  await vi.advanceTimersByTimeAsync(10_000);
  expect(state().job?.items[0].status).toBe('generated');
  expect(get).toHaveBeenCalledTimes(1);
});

it('retries only what was not generated', async () => {
  post.mockResolvedValue(job('completed', 'generated', 'failed', 'cancelled'));
  await state().start(['GEN-1', 'GEN-2', 'GEN-3'], 'https://app.test');
  await state().retryFailed();
  expect(post).toHaveBeenLastCalledWith('/jobs/generate', { issueKeys: ['GEN-2', 'GEN-3'], url: 'https://app.test' });
});

it('shows an error and stops when the job is lost', async () => {
  post.mockResolvedValue(job('running', 'running'));
  get.mockRejectedValue(new Error('Job not found'));
  await state().start(['GEN-1'], 'https://app.test');
  await vi.advanceTimersByTimeAsync(10_000);
  expect(state().error).toBe('Job not found');
  expect(get).toHaveBeenCalledTimes(1);
});

it('retries in the same environment and reopens a job from the history', async () => {
  const stored = { ...job('completed', 'failed'), environment: 'UAT' };
  get.mockResolvedValue(stored);
  post.mockResolvedValue(stored);
  await state().open('j1');
  expect(get).toHaveBeenCalledWith('/jobs/j1');
  await state().retryFailed();
  expect(post).toHaveBeenCalledWith('/jobs/generate', { issueKeys: ['GEN-1'], url: 'https://app.test', environment: 'UAT' });
});
