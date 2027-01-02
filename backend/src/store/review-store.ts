/** Reviews of healed scripts */
import { RecordStore } from './record-store';
import { Verifiable } from './seal';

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

export interface Review extends Verifiable {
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
  /** How the replacement was found, and how closely it matches, from 0 to 1. Unset when nothing was measured */
  strategy?: string;
  confidence?: number;
  /** The saved script as it was when it failed, and the copy that passed */
  originalCode: string;
  healedCode: string;
  history: ReviewEvent[];
}

export class ReviewStore extends RecordStore<Review> {}
