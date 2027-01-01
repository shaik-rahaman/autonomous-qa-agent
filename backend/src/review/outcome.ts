import { ReviewStatus } from '../store/review-store';

/**
 * The run status and the review status together, for showing to people.
 * Both stay stored on their own: the run status never changes because of a review.
 */
const REVIEWED = {
  pending: 'passed-awaiting-review',
  approved: 'passed-approved',
  rejected: 'passed-rejected',
  superseded: 'passed-superseded',
} as const;

const LABEL: Record<string, string> = {
  passed: 'Passed',
  'passed-awaiting-review': 'Passed – Awaiting Review',
  'passed-approved': 'Passed – Approved',
  'passed-rejected': 'Passed – Rejected',
  'passed-superseded': 'Passed – Superseded',
  'passed-not-reviewed': 'Passed – Not Reviewed',
};

/** A healed pass is never plain "passed", even when it has no review. */
export function getOutcome(status: string, healed?: boolean, review?: ReviewStatus): string {
  if (status !== 'passed' || !healed) return status;
  return review ? REVIEWED[review] : 'passed-not-reviewed';
}

export const getOutcomeLabel = (outcome: string) => LABEL[outcome] || outcome;
