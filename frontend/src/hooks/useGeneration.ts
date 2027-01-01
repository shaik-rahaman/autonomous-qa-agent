import { create } from 'zustand';
import { apiService } from '@/utils/api-client';

export interface GenerationItem {
  key: string;
  status: 'queued' | 'running' | 'generated' | 'failed' | 'cancelled';
  error?: string;
  fileName?: string;
  stepCount?: number;
  testData?: string[];
  unconfirmedSteps?: number[];
  backups?: string[];
}

export interface GenerationJob {
  id: string;
  url: string;
  status: 'running' | 'completed' | 'cancelled';
  items: GenerationItem[];
}

interface GenerationState {
  job: GenerationJob | null;
  isStarting: boolean;
  error: string | null;
  start: (issueKeys: string[], url: string) => Promise<void>;
  retryFailed: () => Promise<void>;
  cancel: () => Promise<void>;
  refresh: () => Promise<void>;
}

const POLL_MS = 1500;

/** A cancelled job still finishes the test case in progress. */
export const isActive = (job: GenerationJob | null) =>
  !!job && (job.status === 'running' || job.items.some((item) => item.status === 'running'));

export const useGeneration = create<GenerationState>((set, get) => {
  let timer: ReturnType<typeof setTimeout> | undefined;

  const show = (job: GenerationJob) => {
    clearTimeout(timer);
    set({ job, error: null });
    if (isActive(job)) timer = setTimeout(() => void get().refresh(), POLL_MS);
  };
  const fail = (error: unknown) => set({ error: error instanceof Error ? error.message : 'Generation request failed' });

  return {
    job: null,
    isStarting: false,
    error: null,

    start: async (issueKeys, url) => {
      set({ isStarting: true, error: null });
      try {
        show(await apiService.post<GenerationJob>('/jobs/generate', { issueKeys, url: url.trim() }));
      } catch (error) {
        fail(error);
      } finally {
        set({ isStarting: false });
      }
    },

    retryFailed: async () => {
      const { job, start } = get();
      const keys = job?.items.filter((item) => item.status === 'failed' || item.status === 'cancelled').map((item) => item.key) || [];
      if (job && keys.length) await start(keys, job.url);
    },

    cancel: async () => {
      const { job } = get();
      if (!job) return;
      try {
        show(await apiService.post<GenerationJob>(`/jobs/${job.id}/cancel`, {}));
      } catch (error) {
        fail(error);
      }
    },

    refresh: async () => {
      const { job } = get();
      if (!job) return;
      try {
        const latest = await apiService.get<GenerationJob>(`/jobs/${job.id}`);
        // A newer job may have been started while this one was being read
        if (get().job?.id === job.id) show(latest);
      } catch (error) {
        if (get().job?.id === job.id) fail(error);
      }
    },
  };
});
