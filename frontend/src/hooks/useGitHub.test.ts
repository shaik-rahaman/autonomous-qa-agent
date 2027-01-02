import { beforeEach, expect, it, vi } from 'vitest';
import { apiService } from '@/utils/api-client';
import { Preview, PreviewItem, useGitHub } from './useGitHub';

vi.mock('@/utils/api-client', () => ({ apiService: { get: vi.fn(), post: vi.fn() } }));

const get = vi.mocked(apiService.get);
const post = vi.mocked(apiService.post);
const initial = useGitHub.getState();
const state = () => useGitHub.getState();
const item = (issueKey: string, problem?: string): PreviewItem => ({ issueKey, problem, files: [] });
const preview = (id: string | undefined, ...items: PreviewItem[]): Preview => ({ id, repository: 'o/r', baseBranch: 'main', items });

beforeEach(() => {
  get.mockReset().mockImplementation(async (path) => (path === '/github' ? { repository: 'o/r', isReady: true } : { publications: [] }));
  post.mockReset();
  useGitHub.setState(initial, true);
});

it('publishes only what the preview allows, with its ID and the confirmation', async () => {
  post.mockResolvedValueOnce(preview('p1', item('GEN-1'), item('GEN-2', 'Passed – Rejected'))).mockResolvedValueOnce({ id: 'x', status: 'created' });
  await state().open(['GEN-1', 'GEN-2']);
  expect(await state().publish()).toMatchObject({ status: 'created' });
  expect(post).toHaveBeenLastCalledWith('/github/pull-requests', { issueKeys: ['GEN-1'], previewId: 'p1', confirmed: true });
  expect(state()).toMatchObject({ preview: null, isPublishing: false, error: null });
  expect(get).toHaveBeenCalledWith('/github/pull-requests');
});

it('asks for a new preview when a test is left out or added again', async () => {
  post.mockResolvedValueOnce(preview('p1', item('GEN-1'), item('GEN-2'))).mockResolvedValueOnce(preview('p2', item('GEN-1'))).mockResolvedValueOnce(preview('p1', item('GEN-1'), item('GEN-2')));
  await state().open(['GEN-1', 'GEN-2']);
  await state().toggle('GEN-2');
  expect(post).toHaveBeenLastCalledWith('/github/preview', { issueKeys: ['GEN-1'] });
  expect(state()).toMatchObject({ preview: { id: 'p2' }, excluded: [{ issueKey: 'GEN-2' }] });
  await state().toggle('GEN-1');
  expect(post).toHaveBeenCalledTimes(2);
  await state().toggle('GEN-2');
  expect(state()).toMatchObject({ preview: { id: 'p1' }, excluded: [] });
});

it('keeps the reason of a refusal and shows the current preview', async () => {
  post.mockResolvedValueOnce(preview('p1', item('GEN-1'))).mockRejectedValueOnce(new Error('Something changed after this preview')).mockResolvedValueOnce(preview('p2', item('GEN-1')));
  await state().open(['GEN-1']);
  expect(await state().publish()).toBeUndefined();
  expect(state()).toMatchObject({ preview: { id: 'p2' }, error: 'Something changed after this preview', isPublishing: false });
});

it.each([['nothing can be published', preview(undefined, item('GEN-1', 'x'))], ['a pull request is in the way', { ...preview('p1', item('GEN-1')), problem: 'Pull request #1' }]])('sends nothing when %s', async (_, shown) => {
  post.mockResolvedValueOnce(shown);
  await state().open(['GEN-1']);
  await state().publish();
  expect(post).toHaveBeenCalledTimes(1);
});

it('publishes once when asked twice, and a slow preview does not reopen a closed dialog', async () => {
  let answer: (value: unknown) => void = () => {};
  post.mockResolvedValueOnce(preview('p1', item('GEN-1'))).mockReturnValueOnce(new Promise((resolve) => (answer = resolve)));
  await state().open(['GEN-1']);
  const first = state().publish();
  await state().publish();
  answer({ id: 'x' });
  await first;
  expect(post).toHaveBeenCalledTimes(2);

  post.mockReturnValueOnce(new Promise((resolve) => (answer = resolve)));
  const slow = state().open(['GEN-1']);
  state().close();
  answer(preview('p3', item('GEN-1')));
  await slow;
  expect(state()).toMatchObject({ preview: null, isLoading: false });
});

it('shows the answer of the access check, or why it failed', async () => {
  post.mockResolvedValueOnce({ repository: 'o/r', isReady: true }).mockRejectedValueOnce(new Error('GitHub did not accept the token'));
  await state().checkAccess();
  expect(post).toHaveBeenCalledWith('/github/check', {});
  expect(state()).toMatchObject({ access: { isReady: true }, isCheckingAccess: false });
  await state().checkAccess();
  expect(state()).toMatchObject({ access: { isReady: false, problem: 'GitHub did not accept the token' }, isCheckingAccess: false });
});

it('asks GitHub for the status only on request, and keeps the list when that fails', async () => {
  const merged = { id: 'a', status: 'created', pullRequest: { number: 9, url: 'u', state: 'merged' } };
  await state().load();
  expect(post).not.toHaveBeenCalled();
  post.mockResolvedValueOnce({ publications: [merged] }).mockRejectedValueOnce(new Error('GitHub did not answer'));
  expect(await state().refresh()).toBe(true);
  expect(await state().refresh()).toBe(false);
  expect(state()).toMatchObject({ publications: [merged], error: 'GitHub did not answer', isRefreshing: false });
});
