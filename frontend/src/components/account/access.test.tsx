import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, expect, it, vi } from 'vitest';
import { ExecutionJobPanel } from '@/components/workspace/ExecutionJobPanel';
import { GenerationPanel } from '@/components/workspace/GenerationPanel';
import { PullRequestPanel } from '@/components/workspace/PullRequestPanel';
import { ReviewView } from '@/components/workspace/ReviewView';
import { Permission, useSession } from '@/hooks/useSession';
import { useWorkspace } from '@/hooks/useWorkspace';
import { ActivityView } from './AdministrationPanel';
import { SignInGate } from './SignInGate';

vi.mock('@/utils/api-client', () => ({ apiService: { get: vi.fn(), post: vi.fn() } }));
// Server rendering reads the initial state of a store, so the tests give it the current one
vi.mock('zustand', async (load) => {
  const zustand = await load<typeof import('zustand')>();
  const create = (init: any) => {
    const store = zustand.createStore(init);
    return Object.assign((select = (state: any) => state) => select(store.getState()), store);
  };
  return { ...zustand, create: (init?: any) => (init ? create(init) : create) };
});

const signIn = (permissions: Permission[], mustChangePassword = false) => useSession.setState({ isLoaded: true, needsSetup: false, error: null, user: { permissions, mustChangePassword } as any });
const gate = () => renderToStaticMarkup(<SignInGate>the app</SignInGate>);
beforeEach(() => {
  useWorkspace.setState({ selected: ['GEN-1'] });
  useSession.setState({ isLoaded: true, needsSetup: false, error: null, user: null });
});

it('shows the app only after signing in with a password of one’s own', () => {
  expect(gate()).toContain('Sign in');
  expect(gate()).not.toContain('the app');
  useSession.setState({ needsSetup: true });
  expect(gate()).toContain('npm run create-admin');
  signIn(['view'], true);
  expect(gate()).toContain('Choose your own password');
  expect(gate()).not.toContain('the app');
  signIn(['view']);
  expect(gate()).toBe('the app');
});

it('says when the backend does not answer', () => {
  useSession.setState({ isLoaded: false, error: 'Network Error' });
  expect(gate()).toContain('The backend does not answer');
});

it('offers each role only what it may do', () => {
  const html = () => [<GenerationPanel />, <ExecutionJobPanel />, <PullRequestPanel />].map((panel) => renderToStaticMarkup(panel)).join('');
  signIn(['view', 'run-tests']);
  expect(html()).toMatch(/Generate 1 script.*Run 1 test/s);
  expect(html()).not.toContain('Preview pull request');
  signIn(['view', 'review', 'publish']);
  expect(html()).not.toMatch(/Generate 1 script|Run 1 test/);
  expect(html()).toContain('Preview pull request');
});

it('shows a healing to everyone, but the decision only to a reviewer', () => {
  const review = { id: 'r', status: 'pending', createdAt: '2027-01-01T10:00:00Z', fileName: 'GEN-1.spec.ts', failure: '', history: [], diff: [] } as any;
  const html = (canDecide: boolean) => renderToStaticMarkup(<ReviewView review={review} canDecide={canDecide} isDeciding={false} error={null} onDecide={() => {}} onClose={() => {}} />);
  expect(html(true)).toContain('Approve and replace script');
  expect(html(false)).not.toContain('Approve and replace script');
  expect(html(false)).toContain('A reviewer or an administrator decides');
});

it('warns when the activity log was changed', () => {
  const activity = { total: 1, entries: [{ at: '2027-01-01T10:00:00Z', actor: 'rita', action: 'approve-healing', target: 'r1' }] };
  expect(renderToStaticMarkup(<ActivityView activity={activity} />)).toMatch(/No changed or missing entries.*rita.*Approve healing/s);
  expect(renderToStaticMarkup(<ActivityView activity={{ ...activity, problem: '2 entries are missing at the end' }} />)).toContain('does not pass its check. 2 entries are missing');
});
