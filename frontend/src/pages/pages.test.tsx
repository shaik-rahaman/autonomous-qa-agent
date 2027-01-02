import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, expect, it, vi } from 'vitest';
import { explainEnvironment } from '@/components/workspace/EnvironmentField';
import { countSteps } from '@/components/workspace/PrepareDialog';
import { RunResults } from '@/components/workspace/RunResults';
import { readRoute, toHash } from '@/hooks/useRoute';
import { useScripts } from '@/hooks/useScripts';
import { useSession } from '@/hooks/useSession';
import { useWorkspace } from '@/hooks/useWorkspace';
import { compareRuns } from '@/utils/compare-runs';
import { ExecutionPage, RepositoryTable } from './ExecutionPage';
import { GitHubPage } from './GitHubPage';
import { Totals } from './ReportsPage';
import { HealingTable, HealingTotals } from './HealingPage';
import { filterTestCases, TestCasesPage } from './TestCasesPage';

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

it('does not offer a version again that is in a pull request, unless that was closed', () => {
  const published = (key: string, state?: string, isCurrent = true) => script(key, { publishing: { canPublish: true }, pullRequest: { number: 9, url: 'u', state, isCurrent } });
  useScripts.setState({ scripts: [published('GEN-1', 'merged'), published('GEN-2'), published('GEN-3', 'closed'), published('GEN-4', 'merged', false)] as any });
  const html = renderToStaticMarkup(<GitHubPage />);
  const isDisabled = (key: string) => new RegExp(`aria-label="Select ${key}" disabled=""`).test(html);
  expect(['GEN-1', 'GEN-2', 'GEN-3', 'GEN-4'].map(isDisabled)).toEqual([true, true, false, false]);
  expect(html).toMatch(/GEN-1.*>Merged<.*GEN-2.*>Waiting to be merged<.*GEN-3.*>Ready<.*Closed without merging.*GEN-4.*>Ready<.*earlier version/s);
});

it('counts the tests of a GitHub script and names the site it runs against', () => {
  const html = renderToStaticMarkup(<RepositoryTable runs={{}} scripts={[{ path: 'tests/api.spec.ts', titles: ['reads', 'writes'], kind: 'written', addresses: ['https://app.test/a', 'https://app.test/b'] }]} />);
  expect(html).toMatch(/api\.spec\.ts<.*2 tests<.*reads.*writes.*>app\.test</s);
});

it('counts healed passes apart from plain ones', () => {
  const html = renderToStaticMarkup(<Totals total={6} time="1 min 30 s" outcomes={{ passed: 1, failed: 2, 'passed-awaiting-review': 2, 'passed-rejected': 1 }} />);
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

it('clears every checkbox and the count, on this page of the list and the others', () => {
  const testCases = Array.from({ length: 30 }, (_, i) => ({ key: `GEN-${i + 1}`, summary: 'S', modules: [], isReady: i !== 1, problem: i === 1 ? 'The description is empty' : undefined }));
  const ready = testCases.filter(({ isReady }) => isReady).map(({ key }) => key);
  useWorkspace.setState({ projectKey: 'GEN', testCases });
  const html = () => renderToStaticMarkup(<TestCasesPage />);
  const checked = () => html().match(/<input[^>]*type="checkbox"[^>]*checked=""/g)?.length || 0;
  useWorkspace.getState().toggleAll(ready);
  expect(html()).toContain('29 selected');
  // The 25 rows of the first page, which are all ready, and the box for all of them
  expect(checked()).toBe(26);
  useWorkspace.getState().clear();
  expect(html()).toContain('0 selected');
  expect(checked()).toBe(0);
  useWorkspace.getState().toggle('GEN-30');
  expect([html().includes('1 selected'), checked()]).toEqual([true, 0]);
  useWorkspace.getState().clear();
  expect(useWorkspace.getState()).toMatchObject({ selected: [], titles: {} });
  useWorkspace.getState().toggleAll(ready);
  expect(checked()).toBe(26);
  useWorkspace.getState().clear();
});

it('shows an issue without steps, why, and how to prepare it', () => {
  useWorkspace.setState({ projectKey: 'GEN', testCases: [{ key: 'GEN-2', summary: 'Search', modules: [], isReady: false, problem: 'The description is empty', url: 'https://jira.test/browse/GEN-2' }] });
  const html = renderToStaticMarkup(<TestCasesPage />);
  expect(html).toMatch(/href="https:\/\/jira\.test\/browse\/GEN-2".*No steps.*The description is empty.*aria-label="Prepare GEN-2"/s);
});

it('counts the steps of a draft, without expected results', () => {
  expect(countSteps('1. Open\n2) Type\n- Save\n\nExpected: Saved\n- Expected result: Shown\nNote')).toBe(3);
  expect(countSteps('As a user I want to search')).toBe(0);
});

it('shows what healing did, and never a made-up confidence', () => {
  const entry = { jobId: 'j', environment: 'STAGE', category: 'locator', retries: 1, result: 'passed', outcome: 'passed-awaiting-review', reviewId: 'r', originalSelector: '#old', newSelector: '#new' } as const;
  const healings = [
    { ...entry, key: 'GEN-1', strategy: 'closest_match', confidence: 0.86 },
    { ...entry, key: 'GEN-2', strategy: 'llm_match', outcome: 'passed-approved' },
    { key: 'GEN-3', jobId: 'j', category: 'assertion', retries: 0, outcome: 'failed' } as const,
  ];
  const rows = renderToStaticMarkup(<HealingTable healings={healings} onReview={() => {}} />).split('<tr>').slice(2);
  expect(rows[0]).toMatch(/#old.*#new.*86% match.*Awaiting Review.*Review healing/s);
  expect(rows[1]).toMatch(/Not measured · Chosen by the language model.*Approved/s);
  expect(rows[2]).toMatch(/possible application defect.*Not healed.*Failed/s);
  const totals = renderToStaticMarkup(<HealingTotals data={{ withoutHealing: 4, healings }} />);
  expect([...totals.matchAll(/<dd[^>]*>(\d+)</g)].map(([, value]) => value)).toEqual(['4', '2', '1', '1', '0', '1']);
});

it('names the settings an environment needs', () => {
  expect(explainEnvironment({ name: 'STAGE', baseUrl: 'https://s.test/', status: 'ready', missing: [] })).toBeUndefined();
  expect(explainEnvironment({ name: 'UAT', problem: 'x', status: 'not-set-up', missing: ['UAT_BASE_URL', 'UAT_TEST_DATA_USERNAME'] })).toBe('Set UAT_BASE_URL, UAT_TEST_DATA_USERNAME in backend/.env, then restart the backend');
  expect(explainEnvironment({ name: 'UAT', baseUrl: 'https://u.test/', status: 'incomplete', missing: ['UAT_TEST_DATA_PASSWORD'] })).toMatch(/^Scripts that sign in cannot run yet.*UAT_TEST_DATA_PASSWORD/);
  expect(explainEnvironment({ name: 'UAT', problem: 'UAT_BASE_URL must be a full http or https address', status: 'not-set-up', missing: [] })).toBe('UAT_BASE_URL must be a full http or https address');
});
