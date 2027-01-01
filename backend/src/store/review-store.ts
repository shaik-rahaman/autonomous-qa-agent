/** Keeps reviews on disk, one JSON file each. They are the audit trail, so none is ever removed. */
import fs from 'fs';
import path from 'path';
import { writeFileAtomically } from '../utils/atomic-write';
import { logger } from '../utils/logger';

export type ReviewStatus = 'pending' | 'approved' | 'rejected' | 'superseded';

export interface ReviewEvent {
  at: string;
  /** "system" for what happened without a person */
  actor: string;
  action: 'created' | 'approved' | 'applied' | 'not-applied' | 'rejected' | 'superseded';
  comment?: string;
  /** Checksums of the saved script around its replacement */
  before?: string;
  after?: string;
  backup?: string;
}

export interface Review {
  id: string;
  status: ReviewStatus;
  createdAt: string;
  fileName: string;
  issueKey?: string;
  jobId?: string;
  environment?: string;
  originalRunId: string;
  healedRunId: string;
  /** Why the saved script failed */
  failure: string;
  originalSelector: string;
  newSelector: string;
  /** The saved script as it was when it failed, and the copy that passed */
  originalCode: string;
  healedCode: string;
  history: ReviewEvent[];
}

const REVIEW_FILE = /^[0-9a-f-]{36}\.json$/;

export class ReviewStore {
  private reviews?: Map<string, Review>;

  /** Without a folder, reviews are kept in memory only. */
  constructor(private folder?: string) {}

  /** Throws when the review cannot be written, because a decision without a record must not take effect. */
  save(review: Review): void {
    const reviews = this.load();
    if (this.folder) writeFileAtomically(path.join(this.folder, `${review.id}.json`), JSON.stringify(review, null, 1), 0o600);
    reviews.set(review.id, review);
  }

  get(id: string): Review | undefined {
    return this.load().get(id);
  }

  /** Newest first */
  list(): Review[] {
    return [...this.load().values()].reverse();
  }

  private load(): Map<string, Review> {
    if (this.reviews) return this.reviews;
    const found: Review[] = [];
    if (this.folder) {
      fs.mkdirSync(this.folder, { recursive: true });
      for (const name of fs.readdirSync(this.folder).filter((file) => REVIEW_FILE.test(file))) {
        try {
          const review = JSON.parse(fs.readFileSync(path.join(this.folder, name), 'utf-8')) as Review;
          if (!Array.isArray(review.history) || `${review.id}.json` !== name) throw new Error('unexpected content');
          found.push(review);
        } catch (error) {
          logger.error(`Review ${name} could not be read and was skipped`, error instanceof Error ? error.message : error);
        }
      }
    }
    found.sort((a, b) => a.createdAt.localeCompare(b.createdAt));
    return (this.reviews = new Map(found.map((review) => [review.id, review])));
  }
}
