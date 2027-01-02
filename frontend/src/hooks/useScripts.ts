import { useEffect } from 'react';
import { create } from 'zustand';
import { useExecution } from '@/hooks/useExecution';
import { useReviews } from '@/hooks/useReviews';
import { apiService } from '@/utils/api-client';

export interface LatestRun {
  jobId: string;
  at?: string;
  environment?: string;
  outcome: string;
}

/** A script generated on this computer. */
export interface ScriptSummary {
  key: string;
  summary: string;
  fileName: string;
  version: string;
  modifiedAt?: string;
  generatedAt?: string;
  environment?: string;
  /** Differs from what was generated, because of an edit or an approved healing */
  isEdited: boolean;
  latestRun?: LatestRun & { isCurrent: boolean };
  /** Waiting or running in any test run, also one that somebody else started */
  isRunning?: boolean;
  publishing: { canPublish: boolean; outcome?: string; problem?: string };
  pullRequest?: { number: number; url: string; state?: 'open' | 'merged' | 'closed'; createdAt: string; isCurrent: boolean };
}
export interface Script extends ScriptSummary {
  editVersion: string;
  code: string;
  gherkin: string;
  backups?: string[];
}

/** A script on the base branch of the GitHub repository. */
export interface RepositoryScript {
  path: string;
  titles: string[];
  kind: 'generated' | 'written' | 'temporary';
  issueKey?: string;
  addresses: string[];
  problem?: string;
}
interface Repository {
  repository: string;
  branch: string;
  commit: string;
  scripts: RepositoryScript[];
  temporaryCount?: number;
}

interface ScriptsState {
  scripts: ScriptSummary[] | null;
  /** Latest run of each script of the GitHub repository, by path */
  repositoryRuns: Record<string, LatestRun>;
  error: string | null;
  repository: Repository | null;
  repositoryError: string | null;
  isReadingRepository: boolean;
  current: Script | null;
  /** The edited text. Equal to current when nothing was edited */
  draft: { code: string; gherkin: string } | null;
  isSaving: boolean;
  openError: string | null;
  problems: string[];
  load: () => Promise<void>;
  loadRepository: () => Promise<void>;
  open: (key: string) => Promise<void>;
  edit: (changes: { code?: string; gherkin?: string }) => void;
  revert: () => void;
  /** Returns the saved script, or nothing when it was refused */
  save: () => Promise<Script | undefined>;
}

const messageOf = (error: unknown) => (error instanceof Error ? error.message : 'The request failed');
export const hasChanges = ({ current, draft }: Pick<ScriptsState, 'current' | 'draft'>) => !!current && !!draft && (draft.code !== current.code || draft.gherkin !== current.gherkin);

export const useScripts = create<ScriptsState>((set, get) => {
  // Only the newest request may change which script is open
  let latest = 0;
  const show = (current: Script) => set({ current, draft: { code: current.code, gherkin: current.gherkin }, openError: null, problems: [] });

  return {
    scripts: null,
    repositoryRuns: {},
    error: null,
    repository: null,
    repositoryError: null,
    isReadingRepository: false,
    current: null,
    draft: null,
    isSaving: false,
    openError: null,
    problems: [],

    load: async () => {
      try {
        const { scripts, repositoryRuns = {} } = await apiService.get<{ scripts: ScriptSummary[]; repositoryRuns?: ScriptsState['repositoryRuns'] }>('/scripts');
        set({ scripts, repositoryRuns, error: null });
      } catch (error) {
        set({ error: messageOf(error) });
      }
    },

    loadRepository: async () => {
      if (get().isReadingRepository) return;
      set({ isReadingRepository: true, repositoryError: null });
      try {
        set({ repository: await apiService.get<Repository>('/repository/scripts') });
      } catch (error) {
        set({ repositoryError: messageOf(error) });
      } finally {
        set({ isReadingRepository: false });
      }
    },

    open: async (key) => {
      const request = ++latest;
      if (get().current?.key !== key) set({ current: null, draft: null });
      set({ openError: null, problems: [] });
      try {
        const script = await apiService.get<Script>(`/scripts/${key}`);
        if (request === latest) show(script);
      } catch (error) {
        if (request === latest) set({ openError: messageOf(error) });
      }
    },

    edit: (changes) => set(({ draft }) => ({ draft: draft && { ...draft, ...changes } })),
    revert: () => {
      const { current } = get();
      if (current) show(current);
    },

    save: async () => {
      const { current, draft, isSaving } = get();
      if (!current || !draft || isSaving) return undefined;
      set({ isSaving: true, openError: null, problems: [] });
      try {
        const saved = await apiService.post<Script>(`/scripts/${current.key}`, { ...draft, version: current.editVersion });
        if (get().current?.key === saved.key) show(saved);
        void get().load();
        return saved;
      } catch (error) {
        set({ openError: messageOf(error), problems: (error as { problems?: string[] }).problems || [] });
        return undefined;
      } finally {
        set({ isSaving: false });
      }
    },
  };
});

const REFRESH_MS = 3000;
/** A run can also be started in another tab or by another person */
const IDLE_REFRESH_MS = 10_000;
const isOpen = (outcome?: string) => outcome === 'queued' || outcome === 'running';

/** What changes the result of a script or whether it can be published: a run, or a decision on a healing. */
export const describeProgress = (items: { status: string }[] = [], decided = 0) => `${items.filter(({ status }) => !isOpen(status)).length} ${decided}`;
/** Whether the list shows a run that has not ended, so that it will soon be out of date. */
export const isWaiting = ({ scripts, repositoryRuns }: Pick<ScriptsState, 'scripts' | 'repositoryRuns'>) => !!scripts?.some(({ isRunning }) => isRunning) || Object.values(repositoryRuns).some(({ outcome }) => isOpen(outcome));

/** Keeps results and publishing status up to date on every page that shows them, whoever started the run. */
export function useFreshScripts() {
  const { scripts, repositoryRuns, load } = useScripts();
  const job = useExecution((state) => state.job);
  const decided = useReviews((state) => state.decided.length);
  const progress = describeProgress(job?.items, decided);
  useEffect(() => void load(), [load, job?.id, job?.status, progress]);

  const waiting = isWaiting({ scripts, repositoryRuns });
  useEffect(() => {
    const timer = setInterval(() => {
      if (!document.hidden) void load();
    }, waiting ? REFRESH_MS : IDLE_REFRESH_MS);
    return () => clearInterval(timer);
  }, [waiting, load]);

  useEffect(() => {
    const refresh = () => void load();
    window.addEventListener('focus', refresh);
    return () => window.removeEventListener('focus', refresh);
  }, [load]);
}
