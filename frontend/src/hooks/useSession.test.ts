import { beforeEach, expect, it, vi } from 'vitest';
import { apiService } from '@/utils/api-client';

const user = { id: '1', username: 'rita', name: 'Rita', role: 'reviewer', permissions: ['view', 'review', 'publish'] };
const reload = vi.fn();
let useSession: typeof import('./useSession').useSession;
const get = vi.spyOn(apiService, 'get');
const post = vi.spyOn(apiService, 'post');

beforeEach(async () => {
  vi.resetModules();
  vi.doMock('@/utils/api-client', () => ({ apiService }));
  vi.stubGlobal('window', { location: { reload } });
  reload.mockReset();
  get.mockReset();
  post.mockReset();
  ({ useSession } = await import('./useSession'));
});

it('knows who is signed in, and asks for setup without accounts', async () => {
  get.mockResolvedValueOnce({ user, needsSetup: false }).mockResolvedValueOnce({ needsSetup: true });
  await useSession.getState().load();
  expect(useSession.getState()).toMatchObject({ user, isLoaded: true });
  await useSession.getState().load();
  expect(useSession.getState()).toMatchObject({ user: null, needsSetup: true });
});

it('does not take an unreachable backend for being signed out', async () => {
  get.mockResolvedValueOnce({ user }).mockRejectedValueOnce(new Error('Network Error'));
  await useSession.getState().load();
  await useSession.getState().load();
  expect(useSession.getState()).toMatchObject({ user, error: 'Network Error' });
});

it('shows why signing in failed', async () => {
  post.mockRejectedValueOnce(new Error('The username or password is wrong'));
  await useSession.getState().signIn('rita', 'x');
  expect(useSession.getState()).toMatchObject({ user: null, isBusy: false, error: 'The username or password is wrong' });
});

it('keeps the page for the same person, and clears it for another one', async () => {
  post.mockResolvedValue({ user });
  get.mockResolvedValue({ needsSetup: false });
  await useSession.getState().signIn('rita', 'x');
  await useSession.getState().load();
  await useSession.getState().signIn('rita', 'x');
  expect(reload).not.toHaveBeenCalled();
  await useSession.getState().load();
  post.mockResolvedValue({ user: { ...user, username: 'paul' } });
  await useSession.getState().signIn('paul', 'x');
  expect(reload).toHaveBeenCalledTimes(1);
  expect(useSession.getState().user).toBeNull();
});

it('does not look signed out when signing out failed', async () => {
  post.mockResolvedValueOnce({ user }).mockRejectedValueOnce(new Error('Network Error')).mockResolvedValueOnce({});
  await useSession.getState().signIn('rita', 'x');
  await useSession.getState().signOut();
  expect(reload).not.toHaveBeenCalled();
  expect(useSession.getState()).toMatchObject({ user, error: 'Network Error' });
  await useSession.getState().signOut();
  expect(reload).toHaveBeenCalled();
});
