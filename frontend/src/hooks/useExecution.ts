import { create } from 'zustand';
import type { DiffLine } from '@/components/workspace/DiffView';
import { ReviewStatus } from '@/hooks/useReviews';
import { apiService } from '@/utils/api-client';
import { Outcome } from '@/utils/outcome';

export type ExecutionStatus = 'queued' | 'running' | 'passed' | 'failed' | 'cancelled';

export interface RunRecord {
  runId: string;
  status: 'passed' | 'failed';
  failure?: { category: 'locator' | 'assertion' | 'application' | 'script' | 'unknown'; message: string };
  /** Unset when the report is no longer kept */
  reportUrl?: string;
}

export interface ExecutionItem {
  /** Issue key, or the path of a repository script */
  key: string;
  source?: 'repository';
  commit?: string;
  fileName?: string;
  /** What healing changed in the copy of a repository script */
  healedDiff?: DiffLine[][];
  status: ExecutionStatus;
  summary?: string;
  jiraUrl?: string;
  startedAt?: string;
  finishedAt?: string;
  /** Why nothing was run */
  error?: string;
  original?: RunRecord;
  healed?: RunRecord & { originalSelector: string; newSelector: string; strategy?: string; confidence?: number };
  /** Whether a person accepted the healing. Separate from status, which says how the run went */
  reviewId?: string;
  review?: ReviewStatus;
  /** Both together, for showing */
  outcome: Outcome;
}

export interface ExecutionJob {
  id: string;
  type: 'execute';
  environment: string;
  baseUrl: string;
  createdAt: string;
  finishedAt?: string;
  status: 'running' | 'completed' | 'cancelled' | 'interrupted';
  items: ExecutionItem[];
}

interface ExecutionState {
  job: ExecutionJob | null;
  isStarting: boolean;
  error: string | null;
  start: (issueKeys: string[], environment: string, repositoryPaths?: string[]) => Promise<void>;
  retryUnfinished: () => Promise<void>;
  cancel: () => Promise<void>;
  refresh: () => Promise<void>;
  open: (id: string) => Promise<void>;
}

const POLL_MS = 1500;

export const isExecuting = (job: ExecutionJob | null) => !!job && !job.finishedAt;

/** Healed tests are counted by their review, never as plain passes. */
export function summarize(items: ExecutionItem[]) {
  const count = (status: ExecutionStatus) => items.filter((item) => item.status === status).length;
  const outcomes: Record<string, number> = {};
  for (const { outcome } of items) outcomes[outcome] = (outcomes[outcome] || 0) + 1;
  const runs = items.flatMap(({ original, healed }) => [original, healed]).filter((run): run is RunRecord => !!run);
  return {
    outcomes,
    unfinished: count('failed') + count('cancelled'),
    /** What Playwright itself counted, when that differs from the outcomes because of healing */
    raw: items.some(({ healed }) => healed) ? { passed: runs.filter((run) => run.status === 'passed').length, failed: runs.filter((run) => run.status === 'failed').length } : undefined,
  };
}

export const useExecution = create<ExecutionState>((set, get) => {
  let timer: ReturnType<typeof setTimeout> | undefined;
  // Only the newest request may change what is shown
  let latest = 0;

  const request = async (send: () => Promise<ExecutionJob>) => {
    const current = ++latest;
    clearTimeout(timer);
    try {
      const job = await send();
      if (current !== latest) return;
      set({ job, error: null });
      if (isExecuting(job)) timer = setTimeout(() => void get().refresh(), POLL_MS);
    } catch (error) {
      if (current === latest) set({ error: error instanceof Error ? error.message : 'The request failed' });
    }
  };
  const read = (id: string) => request(() => apiService.get<ExecutionJob>(`/jobs/${id}`));

  return {
    job: null,
    isStarting: false,
    error: null,

    start: async (issueKeys, environment, repositoryPaths = []) => {
      set({ isStarting: true, error: null });
      await request(() => apiService.post<ExecutionJob>('/jobs/execute', { issueKeys, environment, ...(repositoryPaths.length ? { repositoryPaths } : {}) }));
      set({ isStarting: false });
    },

    retryUnfinished: async () => {
      const { job, start } = get();
      const again = job?.items.filter(({ status }) => status === 'failed' || status === 'cancelled') || [];
      const keysOf = (source?: 'repository') => again.filter((item) => item.source === source).map(({ key }) => key);
      if (job && again.length) await start(keysOf(), job.environment, keysOf('repository'));
    },

    cancel: async () => {
      const { job } = get();
      if (job) await request(() => apiService.post<ExecutionJob>(`/jobs/${job.id}/cancel`, {}));
    },

    refresh: async () => {
      const { job } = get();
      if (job) await read(job.id);
    },

    open: read,
  };
});
