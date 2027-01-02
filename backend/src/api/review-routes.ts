/**
 * Human review of healed scripts
 */
import { Request, Response, Router } from 'express';
import { hasReport } from '../execution/run-artifacts';
import { diffLines } from '../review/line-diff';
import { ReviewError, ReviewService } from '../review/review.service';
import { Review } from '../store/review-store';
import { getActor } from '../auth/guard';
import { logger } from '../utils/logger';

const LISTED_REVIEWS = 200;

const toSummary = ({ originalCode: _original, healedCode: _healed, ...review }: Review) => review;
const reportUrl = (runId: string) => (hasReport(runId) ? `/report/${runId}/` : undefined);

export function createReviewRouter(reviews: ReviewService): Router {
  const router = Router();

  const toDetails = (review: Review) => ({
    ...toSummary(review),
    diff: diffLines(review.originalCode, review.healedCode),
    obstacle: review.status === 'pending' ? reviews.getObstacle(review) : undefined,
    originalReportUrl: reportUrl(review.originalRunId),
    healedReportUrl: reportUrl(review.healedRunId),
  });

  const decide = (decision: (id: string, actor: string, comment: unknown) => Review) => (req: Request, res: Response) => {
    try {
      res.json(toDetails(decision(req.params.id, getActor(res), req.body?.comment)));
    } catch (error) {
      if (error instanceof ReviewError) return res.status(error.status).json({ error: error.message });
      logger.error('Review decision failed', error);
      res.status(500).json({ error: error instanceof Error ? error.message : 'The decision could not be saved' });
    }
  };

  /** GET /reviews - newest first, without scripts. All pending ones are always included */
  router.get('/reviews', (_req: Request, res: Response) => {
    const all = reviews.list();
    const pending = all.filter(({ status }) => status === 'pending');
    const decided = all.filter(({ status }) => status !== 'pending').slice(0, LISTED_REVIEWS);
    res.json({ pending: pending.map(toSummary), decided: decided.map(toSummary) });
  });

  /** GET /reviews/:id - with the changed lines and the audit trail */
  router.get('/reviews/:id', (req: Request, res: Response) => {
    const review = reviews.find(req.params.id);
    if (!review) return res.status(404).json({ error: 'Review not found' });
    res.json(toDetails(review));
  });

  /** POST /reviews/:id/approve { comment? } - backs up and replaces the saved script */
  router.post('/reviews/:id/approve', decide((id, actor, comment) => reviews.approve(id, actor, comment)));

  /** POST /reviews/:id/reject { comment } */
  router.post('/reviews/:id/reject', decide((id, actor, comment) => reviews.reject(id, actor, comment)));

  return router;
}
