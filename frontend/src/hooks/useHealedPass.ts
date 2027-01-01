import { useReviews } from '@/hooks/useReviews';
import { useTestAgent } from '@/hooks/useTestAgent';
import { describeHealedPass, REVIEWED } from '@/utils/outcome';

/** How to show the single run if it is a healed pass. Follows a decision made after the run. */
export function useHealedPass() {
  const { executionStatus: status, healed, outcome, reviewId } = useTestAgent();
  const review = useReviews(({ pending, decided }) => [...pending, ...decided].find(({ id }) => id === reviewId)?.status);
  return describeHealedPass({ status, healed, outcome: status === 'passed' && review ? REVIEWED[review] : outcome });
}
