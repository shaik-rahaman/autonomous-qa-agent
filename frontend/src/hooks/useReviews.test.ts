import { beforeEach, expect, it, vi } from 'vitest';
import { apiService } from '@/utils/api-client';
import { ReviewDetails, useReviews } from './useReviews';

vi.mock('@/utils/api-client', () => ({ apiService: { get: vi.fn(), post: vi.fn() } }));

const get = vi.mocked(apiService.get);
const post = vi.mocked(apiService.post);
const initial = useReviews.getState();
const state = () => useReviews.getState();
const review = (id: string, changes: Partial<ReviewDetails> = {}): ReviewDetails => ({
  id, status: 'pending', createdAt: '2027-01-01T10:00:00Z', fileName: 'GEN-1.spec.ts', failure: 'f', originalSelector: '#a', newSelector: '#b', history: [], diff: [], ...changes,
});

beforeEach(() => {
  get.mockReset();
  post.mockReset();
  useReviews.setState(initial, true);
});

it('approves the open review and reads the lists again', async () => {
  get.mockResolvedValueOnce(review('r1')).mockResolvedValueOnce({ pending: [], decided: [review('r1', { status: 'approved' })] });
  post.mockResolvedValue(review('r1', { status: 'approved' }));
  await state().open('r1');
  expect(await state().decide('approve', '  ')).toBe(true);
  expect(post).toHaveBeenCalledWith('/reviews/r1/approve', { comment: undefined });
  expect(state()).toMatchObject({ current: { status: 'approved' }, pending: [], isDeciding: false, error: null });
  expect(state().decided).toHaveLength(1);
});

it('sends the reason of a rejection', async () => {
  get.mockResolvedValueOnce(review('r1')).mockResolvedValue({ pending: [], decided: [] });
  post.mockResolvedValue(review('r1', { status: 'rejected' }));
  await state().open('r1');
  await state().decide('reject', ' wrong button ');
  expect(post).toHaveBeenCalledWith('/reviews/r1/reject', { comment: 'wrong button' });
  expect(state().current?.status).toBe('rejected');
});

it('shows a refused decision together with what is in the way', async () => {
  get.mockResolvedValueOnce(review('r1')).mockResolvedValueOnce(review('r1', { obstacle: 'changed' })).mockResolvedValue({ pending: [review('r1')], decided: [] });
  post.mockRejectedValue(new Error('The script was changed'));
  await state().open('r1');
  expect(await state().decide('approve', '')).toBe(false);
  expect(state()).toMatchObject({ error: 'The script was changed', current: { status: 'pending', obstacle: 'changed' }, isDeciding: false });
});

it('sends a decision once, and none without an open review', async () => {
  expect(await state().decide('approve', '')).toBe(false);
  get.mockResolvedValueOnce(review('r1')).mockResolvedValue({ pending: [], decided: [] });
  post.mockResolvedValue(review('r1', { status: 'approved' }));
  await state().open('r1');
  const [first, second] = await Promise.all([state().decide('approve', ''), state().decide('approve', '')]);
  expect([first, second]).toEqual([true, false]);
  expect(post).toHaveBeenCalledTimes(1);
});

it('a slow answer does not reopen a closed review', async () => {
  let answer: (value: ReviewDetails) => void = () => {};
  get.mockReturnValueOnce(new Promise((resolve) => (answer = resolve)));
  const opening = state().open('r1');
  state().close();
  answer(review('r1'));
  await opening;
  expect(state().current).toBeNull();
});
