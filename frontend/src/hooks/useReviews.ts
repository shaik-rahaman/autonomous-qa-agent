import { create } from 'zustand';
import { apiService } from '@/utils/api-client';

export type ReviewStatus = 'pending' | 'approved' | 'rejected' | 'superseded';

export interface ReviewEvent {
  at: string;
  actor: string;
  action: 'created' | 'approved' | 'applied' | 'not-applied' | 'rejected' | 'superseded';
  comment?: string;
  before?: string;
  after?: string;
  backup?: string;
}

export interface ReviewSummary {
  id: string;
  status: ReviewStatus;
  createdAt: string;
  fileName: string;
  issueKey?: string;
  environment?: string;
  failure: string;
  originalSelector: string;
  newSelector: string;
  strategy?: string;
  confidence?: number;
  unverified?: boolean;
  history: ReviewEvent[];
}

export interface ReviewDetails extends ReviewSummary {
  diff: { type: 'same' | 'removed' | 'added'; text: string; line: number }[][];
  /** Why it cannot be approved now */
  obstacle?: string;
  originalReportUrl?: string;
  healedReportUrl?: string;
}

interface ReviewsState {
  pending: ReviewSummary[];
  decided: ReviewSummary[];
  current: ReviewDetails | null;
  isDeciding: boolean;
  error: string | null;
  load: () => Promise<void>;
  open: (id: string) => Promise<void>;
  close: () => void;
  /** Returns whether the decision was saved */
  decide: (decision: 'approve' | 'reject', comment: string) => Promise<boolean>;
}

const messageOf = (error: unknown) => (error instanceof Error ? error.message : 'The request failed');

export const useReviews = create<ReviewsState>((set, get) => {
  // Only the newest request may change what is open
  let latest = 0;

  return {
    pending: [],
    decided: [],
    current: null,
    isDeciding: false,
    error: null,

    load: async () => {
      try {
        set(await apiService.get<{ pending: ReviewSummary[]; decided: ReviewSummary[] }>('/reviews'));
      } catch (error) {
        set({ error: messageOf(error) });
      }
    },

    open: async (id) => {
      const request = ++latest;
      set({ error: null });
      try {
        const current = await apiService.get<ReviewDetails>(`/reviews/${id}`);
        if (request === latest) set({ current });
      } catch (error) {
        if (request === latest) set({ error: messageOf(error) });
      }
    },

    close: () => {
      latest++;
      set({ current: null, error: null });
    },

    decide: async (decision, comment) => {
      const { current, isDeciding } = get();
      if (!current || isDeciding) return false;
      set({ isDeciding: true, error: null });
      try {
        const decided = await apiService.post<ReviewDetails>(`/reviews/${current.id}/${decision}`, { comment: comment.trim() || undefined });
        if (get().current?.id === decided.id) set({ current: decided });
        return true;
      } catch (error) {
        const message = messageOf(error);
        // The script may have changed since the review was opened
        if (get().current?.id === current.id) await get().open(current.id);
        set({ error: message });
        return false;
      } finally {
        set({ isDeciding: false });
        await get().load();
      }
    },
  };
});
