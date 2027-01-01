import type { ReviewStatus } from '@/hooks/useReviews';

/** What the run status and the review say together, as the backend reports it. */
export type ReviewedOutcome = 'passed-awaiting-review' | 'passed-approved' | 'passed-rejected' | 'passed-superseded' | 'passed-not-reviewed';
export type Outcome = 'queued' | 'running' | 'passed' | 'failed' | 'cancelled' | ReviewedOutcome;

export const OUTCOME: Record<Outcome, { label: string; color: string }> = {
  queued: { label: 'Waiting', color: 'text-gray-400' },
  running: { label: 'Running…', color: 'text-blue-400' },
  passed: { label: 'Passed', color: 'text-green-400' },
  'passed-approved': { label: 'Passed – Approved', color: 'text-green-400' },
  'passed-awaiting-review': { label: 'Passed – Awaiting Review', color: 'text-yellow-400' },
  'passed-rejected': { label: 'Passed – Rejected', color: 'text-red-400' },
  'passed-superseded': { label: 'Passed – Superseded', color: 'text-gray-400' },
  'passed-not-reviewed': { label: 'Passed – Not Reviewed', color: 'text-yellow-400' },
  failed: { label: 'Failed', color: 'text-red-400' },
  cancelled: { label: 'Cancelled', color: 'text-gray-400' },
};

/** Used when a decision is made after the result was read. */
export const REVIEWED: Record<ReviewStatus, ReviewedOutcome> = {
  pending: 'passed-awaiting-review',
  approved: 'passed-approved',
  rejected: 'passed-rejected',
  superseded: 'passed-superseded',
};

interface Result {
  status: string;
  healed?: boolean;
  outcome?: string;
}

/** How to show a healed pass, or undefined for every other result. Results saved by older versions have no outcome. */
export function describeHealedPass({ status, healed, outcome }: Result): { label: string; color: string } | undefined {
  if (status !== 'passed') return undefined;
  const known = outcome || (healed ? 'passed-not-reviewed' : 'passed');
  return known === 'passed' ? undefined : OUTCOME[known as Outcome] || { label: known, color: 'text-yellow-400' };
}

/** "2 Passed, 1 Passed – Awaiting Review", in the order above. */
export function describeCounts(counts: Record<string, number>): string {
  const order = Object.keys(OUTCOME);
  return Object.entries(counts)
    .sort(([a], [b]) => order.indexOf(a) - order.indexOf(b))
    .map(([name, count]) => `${count} ${OUTCOME[name as Outcome]?.label || name}`)
    .join(', ');
}
