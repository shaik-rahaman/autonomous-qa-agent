/**
 * Puts healed scripts up for review. A saved script is replaced only here, and only after a person approved it.
 */
import { createHash, randomUUID } from 'crypto';
import { Review, ReviewEvent, ReviewStatus, ReviewStore } from '../store/review-store';
import { FileManager } from '../utils/file-manager';
import { logger } from '../utils/logger';

export type NewReview = Omit<Review, 'id' | 'status' | 'createdAt' | 'history'>;

/** A decision that cannot be made, with the reason for the person who tried. */
export class ReviewError extends Error {
  constructor(
    message: string,
    public readonly status: 400 | 404 | 409
  ) {
    super(message);
  }
}

const SYSTEM_ACTOR = 'system';
const MAX_COMMENT = 1000;
const UNVERIFIED = 'The record of this review was changed outside the app. Run the test again to get a new one';
const checksum = (text: string) => createHash('sha256').update(text).digest('hex');
const event = (actor: string, action: ReviewEvent['action'], details: Partial<ReviewEvent> = {}): ReviewEvent => ({
  at: new Date().toISOString(),
  actor,
  action,
  ...details,
});

export class ReviewService {
  private isReconciled = false;

  constructor(private store = new ReviewStore()) {}

  create(input: NewReview): Review {
    const review: Review = { ...input, id: randomUUID(), status: 'pending', createdAt: new Date().toISOString(), history: [event(SYSTEM_ACTOR, 'created')] };
    const older = this.list('pending').filter(({ fileName, unverified }) => fileName === input.fileName && !unverified);
    this.store.save(review);
    // Only the newest healed copy of a script can be decided on
    for (const old of older) this.update(old, 'superseded', event(SYSTEM_ACTOR, 'superseded', { comment: 'A newer run of this script was healed' }));
    return review;
  }

  list(status?: ReviewStatus): Review[] {
    this.reconcile();
    return this.store.list().filter((review) => !status || review.status === status);
  }

  find(id: string): Review | undefined {
    this.reconcile();
    return this.store.get(id);
  }

  /** The review of the healed copy that ran under this ID. */
  findByRun(runId: string): Review | undefined {
    return this.list().find(({ healedRunId }) => healedRunId === runId);
  }

  /** Why this review cannot be approved now, or undefined. */
  getObstacle(review: Review): string | undefined {
    if (review.unverified) return UNVERIFIED;
    const saved = FileManager.readScript(review.fileName);
    if (saved === undefined) return `${review.fileName} no longer exists`;
    if (saved !== review.originalCode) return `${review.fileName} was changed after this run. Run the test again to review the current script`;
    return undefined;
  }

  /** Backs up the saved script and replaces it with the healed copy. */
  approve(id: string, actor: string, comment?: unknown): Review {
    const review = this.getPending(id);
    const note = readComment(comment);
    const obstacle = this.getObstacle(review);
    if (obstacle) throw new ReviewError(obstacle, 409);

    // The decision is written first, so a script can never change without a record of who approved it
    const approved = this.update(review, 'approved', event(actor, 'approved', { comment: note }));
    let backup: string;
    try {
      backup = FileManager.replaceScript(review.fileName, review.originalCode, review.healedCode);
    } catch (error) {
      const reason = error instanceof Error ? error.message : String(error);
      this.update(approved, 'pending', event(SYSTEM_ACTOR, 'not-applied', { comment: reason }));
      throw new Error(`${review.fileName} was not changed: ${reason}`);
    }
    logger.info(`${review.fileName} was replaced after approval. Backup: ${backup}`);
    const applied = event(SYSTEM_ACTOR, 'applied', { before: checksum(review.originalCode), after: checksum(review.healedCode), backup });
    try {
      return this.update(approved, 'approved', applied);
    } catch (error) {
      // The approval itself is recorded. This entry is added when the backend starts again
      logger.error(`The replacement of ${review.fileName} could not be added to its review`, error instanceof Error ? error.message : error);
      return { ...approved, history: [...approved.history, applied] };
    }
  }

  /** Leaves the saved script as it is. */
  reject(id: string, actor: string, comment: unknown): Review {
    const review = this.getPending(id);
    const note = readComment(comment);
    if (!note) throw new ReviewError('Say why the healed script is rejected', 400);
    return this.update(review, 'rejected', event(actor, 'rejected', { comment: note }));
  }

  private getPending(id: string): Review {
    const review = this.find(id);
    if (!review) throw new ReviewError('Review not found', 404);
    if (review.unverified) throw new ReviewError(UNVERIFIED, 409);
    if (review.status !== 'pending') throw new ReviewError(`This review is already ${review.status}`, 409);
    return review;
  }

  private update(review: Review, status: ReviewStatus, entry: ReviewEvent): Review {
    const updated = { ...review, status, history: [...review.history, entry] };
    this.store.save(updated);
    return updated;
  }

  /** Completes approvals that were cut off between the decision and its record. */
  private reconcile(): void {
    if (this.isReconciled) return;
    this.isReconciled = true;
    for (const review of this.store.list()) {
      if (review.unverified || review.status !== 'approved' || review.history[review.history.length - 1].action !== 'approved') continue;
      const comment = 'Found after a restart';
      if (FileManager.readScript(review.fileName) === review.healedCode) {
        this.update(review, 'approved', event(SYSTEM_ACTOR, 'applied', { comment, before: checksum(review.originalCode), after: checksum(review.healedCode) }));
      } else {
        this.update(review, 'pending', event(SYSTEM_ACTOR, 'not-applied', { comment }));
      }
    }
  }
}

function readComment(comment: unknown): string | undefined {
  if (comment === undefined || comment === null) return undefined;
  if (typeof comment !== 'string') throw new ReviewError('comment must be text', 400);
  if (comment.length > MAX_COMMENT) throw new ReviewError(`comment can have at most ${MAX_COMMENT} characters`, 400);
  return comment.trim() || undefined;
}
