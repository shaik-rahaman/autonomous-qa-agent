import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, expect, it, vi } from 'vitest';
import { RunResults } from '@/components/workspace/RunResults';
import { readRoute, toHash } from '@/hooks/useRoute';
import { useScripts } from '@/hooks/useScripts';
import { useSession } from '@/hooks/useSession';
import { compareRuns } from '@/utils/compare-runs';
import { ExecutionPage } from './ExecutionPage';
import { GitHubPage } from './GitHubPage';
import { Totals } from './ReportsPage';
import { filterTestCases } from './TestCasesPage';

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

const script = (key: string, changes = {}) => ({ key, summary: `About ${key}`, fileName: `${key}.spec.ts`, version: 'v', isEdited: false, publishing: { canPublish: false, problem: 'Run it first' }, ...changes });
beforeEach(() => useSession.setState({ user: { permissions: ['view', 'run-tests', 'publish'] } as any }));

it('filters by text, status and steps', () => {
  const testCases = [
    { key: 'GEN-2', summary: 'Search', modules: [], status: 'To Do', isReady: false },
    { key: 'GEN-1', summary: 'Sign in', modules: [], description: 'With a password', status: 'Done', isReady: true },
  ];
  const keys = (filter: object) => filterTestCases(testCases, { text: '', status: '', readiness: 'all', ...filter }).map(({ key }) => key);
  expect(keys({})).toEqual(['GEN-1', 'GEN-2']);
  expect(keys({ text: ' PASSWORD ' })).toEqual(['GEN-1']);
  expect(keys({ text: 'gen-2' })).toEqual(['GEN-2']);
  expect(keys({ status: 'To Do' })).toEqual(['GEN-2']);
  expect(keys({ readiness: 'ready' })).toEqual(['GEN-1']);
  expect(keys({ readiness: 'without-steps' })).toEqual(['GEN-2']);
});

it('keeps local scripts and GitHub scripts apart, and says why one cannot run', () => {
  useScripts.setState({
    scripts: [script('GEN-1')],
    repository: { repository: 'o/r', branch: 'main', commit: 'abcdef1234', scripts: [{ path: 'tests/a.spec.ts', titles: ['Signs in'], kind: 'written', addresses: ['https://other.test'], problem: 'it opens another address' }] },
  });
  const html = renderToStaticMarkup(<ExecutionPage />);
  const [local, github] = html.split('Existing automation scripts');
  expect(local).toContain('GEN-1.spec.ts');
  expect(local).not.toContain('tests/a.spec.ts');
  expect(github).toMatch(/abcdef1.*tests\/a\.spec\.ts.*Cannot be run here: it opens another address/s);
  expect(github).toMatch(/aria-label="Select tests\/a\.spec\.ts" disabled=""/);
});

it('lets only publishable scripts be chosen', () => {
  useScripts.setState({ scripts: [script('GEN-1'), script('GEN-2', { publishing: { canPublish: true, outcome: 'passed-approved' } })] });
  const html = renderToStaticMarkup(<GitHubPage />);
  expect(html).toMatch(/aria-label="Select GEN-1" disabled=""/);
  expect(html).not.toMatch(/aria-label="Select GEN-2" disabled=""/);
  expect(html).toMatch(/Run it first.*Healing approved.*Ready/s);
});

it('counts healed passes apart from plain ones', () => {
  const html = renderToStaticMarkup(<Totals total={6} job={{ createdAt: '2027-01-01T10:00:00Z', finishedAt: '2027-01-01T10:01:30Z' }} outcomes={{ passed: 1, failed: 2, 'passed-awaiting-review': 2, 'passed-rejected': 1 }} />);
  const value = (label: string) => html.match(new RegExp(`>${label}</dt><dd[^>]*>([^<]*)<`))?.[1];
  expect(['Scripts', 'Passed', 'Passed after healing', 'Failed', 'Pending', 'Approved', 'Rejected', 'Duration'].map(value)).toEqual(['6', '1', '3', '2', '2', '0', '1', '1 min 30 s']);
});

it('shows both locators, the retry and that the GitHub script was not changed', () => {
  const run = { runId: 'r1', status: 'failed' as const, failure: { category: 'locator' as const, message: 'not found' } };
  const html = renderToStaticMarkup(<RunResults items={[{ key: 'tests/a.spec.ts', source: 'repository', commit: 'abcdef1234', status: 'passed', outcome: 'passed-not-reviewed', original: run, healed: { runId: 'r2', status: 'passed', originalSelector: '#old', newSelector: '#new' } }]} />);
  expect(html).toMatch(/From GitHub, commit abcdef1.*Locator failure.*1 attempt, 1 retry.*#old.*#new.*script in GitHub was not changed/s);
  expect(html).not.toContain('Review healing');
});

it('compares two runs script by script', () => {
  const item = (key: string, outcome: string, source?: 'repository') => ({ key, source, outcome, status: outcome === 'failed' ? 'failed' : 'passed' }) as any;
  const before = [item('A', 'failed'), item('B', 'passed'), item('C', 'passed'), item('D', 'passed'), item('E', 'passed')];
  const after = [item('A', 'passed'), item('B', 'failed'), item('C', 'passed'), item('D', 'passed-awaiting-review'), item('E', 'passed', 'repository')];
  expect(compareRuns(before, after).map(({ key, change }) => `${key}: ${change}`)).toEqual(['A: Now passes', 'B: Now fails', 'C: Same result', 'D: Different result', 'E: Only in this run', 'E: Only in the other run']);
});

it('reads and writes addresses', () => {
  expect(readRoute(toHash('reports', 'a/b'))).toEqual({ page: 'reports', param: 'a/b' });
  expect(readRoute('')).toEqual({ page: '', param: undefined });
});
