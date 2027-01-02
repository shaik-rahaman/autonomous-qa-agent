import { beforeEach, expect, it, vi } from 'vitest';
import { apiService } from '@/utils/api-client';
import { describeProgress, hasChanges, isWaiting, useScripts } from './useScripts';

vi.mock('@/utils/api-client', () => ({ apiService: { get: vi.fn(), post: vi.fn() } }));
const get = vi.mocked(apiService.get);
const post = vi.mocked(apiService.post);
const initial = useScripts.getState();
const state = () => useScripts.getState();
const script = { key: 'GEN-1', code: 'old', gherkin: 'Feature', editVersion: 'v1' };

beforeEach(() => {
  vi.resetAllMocks();
  useScripts.setState(initial, true);
  get.mockImplementation(async (path) => (path === '/scripts' ? { scripts: [] } : script) as never);
});

it('saves an edit together with the version it was made from', async () => {
  await state().open('GEN-1');
  expect(hasChanges(state())).toBe(false);
  state().edit({ code: 'new' });
  expect(hasChanges(state())).toBe(true);
  post.mockResolvedValue({ ...script, code: 'new', editVersion: 'v2', backups: ['GEN-1.bak'] });
  expect((await state().save())?.backups).toEqual(['GEN-1.bak']);
  expect(post).toHaveBeenCalledWith('/scripts/GEN-1', { code: 'new', gherkin: 'Feature', version: 'v1' });
  expect(hasChanges(state())).toBe(false);
});

it('keeps the edit and shows why it was refused', async () => {
  await state().open('GEN-1');
  state().edit({ code: 'bad' });
  post.mockRejectedValue(Object.assign(new Error('Not saved'), { problems: ['Line 1: a password'] }));
  expect(await state().save()).toBeUndefined();
  expect(state()).toMatchObject({ openError: 'Not saved', problems: ['Line 1: a password'], draft: { code: 'bad' } });
  state().revert();
  expect(state()).toMatchObject({ openError: null, draft: { code: 'old' } });
});

it('ignores a slow answer for a script that is no longer open', async () => {
  let answer = (_: unknown) => {};
  get.mockReturnValueOnce(new Promise((resolve) => (answer = resolve)) as never);
  const slow = state().open('GEN-9');
  await state().open('GEN-1');
  answer({ ...script, key: 'GEN-9' });
  await slow;
  expect(state().current?.key).toBe('GEN-1');
});

it('says when GitHub cannot be read', async () => {
  get.mockRejectedValue(new Error('GITHUB_TOKEN is not set'));
  await state().loadRepository();
  expect(state()).toMatchObject({ repositoryError: 'GITHUB_TOKEN is not set', isReadingRepository: false });
});

it('reads the list again when a script finishes or a healing is decided, and while a run goes on', async () => {
  const item = (status: string) => ({ status });
  const before = describeProgress([item('running'), item('queued')], 0);
  expect(describeProgress([item('running'), item('running')], 0)).toBe(before);
  expect(describeProgress([item('passed'), item('running')], 0)).not.toBe(before);
  expect(describeProgress([item('running'), item('queued')], 1)).not.toBe(before);

  const listed = { key: 'GEN-1', isRunning: true } as any;
  expect(isWaiting({ scripts: [listed], repositoryRuns: {} })).toBe(true);
  expect(isWaiting({ scripts: [{ ...listed, isRunning: false }], repositoryRuns: { a: { jobId: 'j', outcome: 'running' } } })).toBe(true);
  expect(isWaiting({ scripts: [{ ...listed, isRunning: false }], repositoryRuns: { a: { jobId: 'j', outcome: 'passed' } } })).toBe(false);

  get.mockResolvedValue({ scripts: [{ key: 'GEN-1', publishing: { canPublish: true } }], repositoryRuns: {} } as never);
  await state().load();
  expect(state().scripts?.[0].publishing.canPublish).toBe(true);
});
