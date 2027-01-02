import { beforeEach, expect, it, vi } from 'vitest';
import { apiService } from '@/utils/api-client';
import { keepSelection, useWorkspace } from './useWorkspace';

vi.mock('@/utils/api-client', () => ({ apiService: { get: vi.fn() } }));

const get = vi.mocked(apiService.get);
const initial = useWorkspace.getState();
const state = () => useWorkspace.getState();
const testCase = (key: string) => ({ key, summary: key, modules: [] });

/** Answers by path. A missing path is an error, so nothing is invented. */
function api(answers: Record<string, unknown>) {
  get.mockImplementation(async (path) => {
    if (!(path in answers)) throw new Error(`No answer for ${path}`);
    return answers[path] as never;
  });
}

const project = (key: string, keys: string[], modules: string[] = [], applications: string[] = []) => ({
  [`/jira/projects/${key}/applications`]: { configured: applications.length > 0, values: applications },
  [`/jira/projects/${key}/modules`]: { values: modules },
  '/jira/test-cases': { testCases: keys.map(testCase), truncated: false },
});

beforeEach(() => {
  get.mockReset();
  useWorkspace.setState(initial, true);
});

it('selects one, several, all and no test cases', async () => {
  api(project('GEN', ['GEN-1', 'GEN-2', 'GEN-3']));
  await state().selectProject('GEN');
  expect(state().selected).toEqual([]);
  state().toggle('GEN-2');
  expect(state().selected).toEqual(['GEN-2']);
  state().toggle('GEN-1');
  expect(state().selected).toEqual(['GEN-2', 'GEN-1']);
  state().toggle('GEN-2');
  expect(state().selected).toEqual(['GEN-1']);
  state().toggleAll();
  expect(state().selected).toEqual(['GEN-1', 'GEN-2', 'GEN-3']);
  state().toggleAll();
  expect(state().selected).toEqual([]);
});

it('has no applications or modules when Jira has none', async () => {
  api(project('GEN', []));
  await state().selectProject('GEN');
  expect(state()).toMatchObject({ applications: [], modules: [], testCases: [], error: null });
});

it('keeps the selection while filtering, and clears it for another project', async () => {
  api(project('GEN', ['GEN-1'], ['Login'], ['Web']));
  await state().selectProject('GEN');
  state().toggle('GEN-1');
  await state().selectApplication('Web');
  expect(state()).toMatchObject({ selected: ['GEN-1'], titles: { 'GEN-1': 'GEN-1' } });
  await state().selectModule('Login');
  expect(get).toHaveBeenLastCalledWith('/jira/test-cases', { project: 'GEN', application: 'Web', module: 'Login' });
  api(project('NEW', ['NEW-1']));
  await state().selectProject('NEW');
  expect(state()).toMatchObject({ selected: [], titles: {} });
});

it('selects what is shown without losing what is not', async () => {
  api(project('GEN', ['GEN-1', 'GEN-2', 'GEN-3']));
  await state().selectProject('GEN');
  state().toggle('GEN-3');
  state().toggleAll(['GEN-1', 'GEN-2']);
  expect(state().selected).toEqual(['GEN-3', 'GEN-1', 'GEN-2']);
  state().toggleAll(['GEN-1', 'GEN-2']);
  expect(state().selected).toEqual(['GEN-3']);
});

it('ignores a slow answer for a project that is no longer chosen', async () => {
  let answerSlow = () => {};
  const slow = new Promise<void>((resolve) => (answerSlow = resolve));
  const old = project('OLD', ['OLD-1']);
  const recent = project('NEW', ['NEW-1']);
  get.mockImplementation(async (path, params) => {
    const isOld = path.includes('OLD') || params?.project === 'OLD';
    if (isOld) await slow;
    return (isOld ? old : recent)[path as keyof typeof old] as never;
  });
  const first = state().selectProject('OLD');
  await state().selectProject('NEW');
  answerSlow();
  await first;
  expect(state()).toMatchObject({ projectKey: 'NEW', testCases: [testCase('NEW-1')], isLoading: false });
});

it('shows an error and no test cases when Jira fails', async () => {
  get.mockRejectedValue(new Error('Jira authentication failed'));
  await state().selectProject('GEN');
  expect(state()).toMatchObject({ error: 'Jira authentication failed', testCases: [], isLoading: false });
});

it('stays cleared after a reload, and after Jira is read again', async () => {
  const saved = new Map<string, string>();
  vi.stubGlobal('window', { sessionStorage: { getItem: (key: string) => saved.get(key) ?? null, setItem: (key: string, value: string) => saved.set(key, value) } });
  api(project('GEN', ['GEN-1', 'GEN-2']));
  keepSelection('quinn');
  await state().selectProject('GEN');
  state().toggleAll();
  expect(JSON.parse(saved.get('qa-selection')!).selected).toEqual(['GEN-1', 'GEN-2']);
  state().clear();
  await state().reload();
  expect(state().selected).toEqual([]);
  const stored = saved.get('qa-selection')!;
  useWorkspace.setState(initial, true);
  saved.set('qa-selection', stored);
  keepSelection('quinn');
  expect(state()).toMatchObject({ projectKey: 'GEN', selected: [], titles: {} });
  vi.unstubAllGlobals();
});
