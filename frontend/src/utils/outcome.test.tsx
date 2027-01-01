import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, expect, it, vi } from 'vitest';
import { ExecutionJobPanel } from '@/components/workspace/ExecutionJobPanel';
import { ExecutionPanel } from '@/components/ExecutionPanel';
import { ReportViewer } from '@/components/ReportViewer';
import { useExecution } from '@/hooks/useExecution';
import { useReviews } from '@/hooks/useReviews';
import { useTestAgent } from '@/hooks/useTestAgent';
import { describeCounts, describeHealedPass, Outcome } from './outcome';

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

const LABELS: [Outcome, string][] = [
  ['passed-awaiting-review', 'Passed – Awaiting Review'],
  ['passed-approved', 'Passed – Approved'],
  ['passed-rejected', 'Passed – Rejected'],
  ['passed-superseded', 'Passed – Superseded'],
  ['passed-not-reviewed', 'Passed – Not Reviewed'],
];
const panels = () => [renderToStaticMarkup(<ExecutionPanel onExecute={() => {}} onRetry={() => {}} />), renderToStaticMarkup(<ReportViewer />)];

afterEach(() => {
  useTestAgent.getState().reset();
  useReviews.setState({ pending: [], decided: [] });
  useExecution.setState({ job: null });
});

it.each(LABELS)('%s is shown as "%s" in the list and in single runs', (outcome, label) => {
  const healed = { runId: 'r', status: 'passed' as const, originalSelector: '#a', newSelector: '#b' };
  useExecution.setState({
    job: { id: 'j', type: 'execute', environment: 'STAGE', baseUrl: '', createdAt: '2027-01-01T10:00:00Z', finishedAt: '2027-01-01T10:01:00Z', status: 'completed', items: [{ key: 'GEN-1', status: 'passed', outcome, healed }] },
  });
  const list = renderToStaticMarkup(<ExecutionJobPanel />);
  expect(list).toContain(`>${label}</span>`);
  expect(list).toContain(`1 ${label}`);
  expect(list).toContain('raw count: 1 passed, 0 failed');

  useTestAgent.setState({ executionStatus: 'passed', healed: true, outcome, executionResults: { passed: 1, failed: 0, skipped: 0, total: 1 } });
  for (const html of panels()) {
    expect(html).toContain(label);
    expect(html).toContain('raw count');
  }
});

it('an ordinary pass stays "Passed"', () => {
  useTestAgent.setState({ executionStatus: 'passed', healed: false, outcome: 'passed' });
  for (const html of panels()) {
    expect(html).toMatch(/passed/i);
    expect(html).not.toContain('Passed –');
    expect(html).not.toContain('raw count');
  }
});

it('a single run follows a decision made after it', () => {
  useTestAgent.setState({ executionStatus: 'passed', healed: true, outcome: 'passed-awaiting-review', reviewId: 'r1' });
  useReviews.setState({ decided: [{ id: 'r1', status: 'rejected' } as any] });
  for (const html of panels()) expect(html).toContain('Passed – Rejected');
});

it('never shows a healed pass from an older version as an ordinary one', () => {
  expect(describeHealedPass({ status: 'passed', healed: true })?.label).toBe('Passed – Not Reviewed');
  expect(describeHealedPass({ status: 'failed', healed: true })).toBeUndefined();
  expect(describeCounts({ failed: 1, 'passed-rejected': 2, passed: 3 })).toBe('3 Passed, 2 Passed – Rejected, 1 Failed');
});
