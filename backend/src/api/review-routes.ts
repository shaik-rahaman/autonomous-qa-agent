/**
 * Human review of healed scripts
 */
import { NextFunction, Request, Response, Router } from 'express';
import { hasReport } from '../execution/run-artifacts';
import { diffLines } from '../review/line-diff';
import { ReviewError, ReviewService } from '../review/review.service';
import { Review } from '../store/review-store';
import { logger } from '../utils/logger';

const LISTED_REVIEWS = 200;

const toSummary = ({ originalCode: _original, healedCode: _healed, ...review }: Review) => review;
const reportUrl = (runId: string) => (hasReport(runId) ? `/report/${runId}/` : undefined);

/** Other websites open in the same browser must not be able to decide. Requests without an origin do not come from a page. */
function requireOwnPage(req: Request, res: Response, next: NextFunction) {
  const origin = req.get('origin');
  if (!origin) return next();
  try {
    const { host, hostname } = new URL(origin);
    if (host === req.get('host') || ['localhost', '127.0.0.1', '[::1]'].includes(hostname)) return next();
  } catch {
    // "null" and other values that are not an address
  }
  res.status(403).json({ error: 'Reviews can only be decided in the app itself' });
}

export function createReviewRouter(reviews: ReviewService): Router {
  const router = Router();

  const toDetails = (review: Review) => ({
    ...toSummary(review),
    diff: diffLines(review.originalCode, review.healedCode),
    obstacle: review.status === 'pending' ? reviews.getObstacle(review) : undefined,
    originalReportUrl: reportUrl(review.originalRunId),
    healedReportUrl: reportUrl(review.healedRunId),
  });

  const decide = (decision: (id: string, comment: unknown) => Review) => (req: Request, res: Response) => {
    try {
      res.json(toDetails(decision(req.params.id, req.body?.comment)));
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
  router.post('/reviews/:id/approve', requireOwnPage, decide((id, comment) => reviews.approve(id, comment)));

  /** POST /reviews/:id/reject { comment } */
  router.post('/reviews/:id/reject', requireOwnPage, decide((id, comment) => reviews.reject(id, comment)));

  return router;
}
