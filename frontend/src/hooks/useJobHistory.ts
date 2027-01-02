import { create } from 'zustand';
import { apiService } from '@/utils/api-client';

export interface JobSummary {
  id: string;
  type: 'generate' | 'execute';
  actor?: string;
  unverified?: boolean;
  createdAt: string;
  finishedAt?: string;
  status: 'running' | 'completed' | 'cancelled' | 'interrupted';
  environment?: string;
  total: number;
  counts: Record<string, number>;
  /** The same items, with healed passes counted by their review */
  outcomes: Record<string, number>;
  healed: number;
  keys: string[];
}

interface JobHistoryState {
  jobs: JobSummary[];
  error: string | null;
  load: (issueKey?: string) => Promise<void>;
}

export const useJobHistory = create<JobHistoryState>((set) => {
  let latest = 0;
  return {
    jobs: [],
    error: null,
    load: async (issueKey) => {
      const current = ++latest;
      try {
        const { jobs } = await apiService.get<{ jobs: JobSummary[] }>('/jobs', { issueKey });
        if (current === latest) set({ jobs, error: null });
      } catch (error) {
        if (current === latest) set({ error: error instanceof Error ? error.message : 'Could not load the history' });
      }
    },
  };
});
