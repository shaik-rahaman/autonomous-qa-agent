import { create } from 'zustand';
import type { DiffLine } from '@/components/workspace/DiffView';
import { apiService } from '@/utils/api-client';

export interface PreviewFile {
  path: string;
  change: 'added' | 'changed' | 'unchanged';
  diff?: DiffLine[][];
  secrets: { line: number; kind: string }[];
}

export interface PreviewItem {
  issueKey: string;
  summary?: string;
  /** Why it cannot be published */
  problem?: string;
  outcome?: string;
  evidence?: { environment?: string; runId: string; ranAt?: string; playwright: { passed: number; failed: number } };
  files: PreviewFile[];
}

export interface Preview {
  id?: string;
  repository: string;
  baseBranch: string;
  items: PreviewItem[];
  branch?: string;
  title?: string;
  body?: string;
  commitMessage?: string;
  problem?: string;
  existing?: { number: number; url: string };
}

export interface Publication {
  id: string;
  createdAt: string;
  status: 'running' | 'created' | 'failed';
  branch: string;
  title: string;
  commit?: string;
  pullRequest?: { number: number; url: string; state?: 'open' | 'merged' | 'closed' };
  tests: { issueKey: string; files: { path: string }[]; evidence: { outcome: string } }[];
  history: { at: string; actor: string; action: string; comment?: string }[];
}

interface GitHubState {
  status: { repository: string; isReady: boolean; problem?: string } | null;
  publications: Publication[];
  /** Everything that was asked for. Items the person left out stay listed */
  preview: Preview | null;
  excluded: PreviewItem[];
  isLoading: boolean;
  isPublishing: boolean;
  error: string | null;
  /** Answer of the last access check */
  access: { isReady: boolean; problem?: string } | null;
  isCheckingAccess: boolean;
  isRefreshing: boolean;
  load: () => Promise<void>;
  checkAccess: () => Promise<void>;
  /** Asks GitHub which pull requests were merged or closed. Returns whether it answered */
  refresh: () => Promise<boolean>;
  open: (issueKeys: string[]) => Promise<void>;
  toggle: (issueKey: string) => Promise<void>;
  publish: () => Promise<Publication | undefined>;
  close: () => void;
}

/** Whether nothing more happens to it: merged, closed or never created. */
export const isFinished = ({ status, pullRequest }: Publication) => status === 'failed' || pullRequest?.state === 'merged' || pullRequest?.state === 'closed';

const messageOf = (error: unknown) => (error instanceof Error ? error.message : 'The request failed');

export const useGitHub = create<GitHubState>((set, get) => {
  // Only the newest request may change the preview
  let latest = 0;

  const read = async (issueKeys: string[], excluded: PreviewItem[]) => {
    const request = ++latest;
    set({ isLoading: true, error: null });
    try {
      const preview = await apiService.post<Preview>('/github/preview', { issueKeys });
      if (request === latest) set({ preview, excluded });
    } catch (error) {
      if (request === latest) set({ error: messageOf(error) });
    } finally {
      if (request === latest) set({ isLoading: false });
    }
  };

  return {
    status: null,
    publications: [],
    preview: null,
    excluded: [],
    isLoading: false,
    isPublishing: false,
    error: null,
    access: null,
    isCheckingAccess: false,
    isRefreshing: false,

    load: async () => {
      try {
        const status = await apiService.get<GitHubState['status']>('/github');
        const { publications } = await apiService.get<{ publications: Publication[] }>('/github/pull-requests');
        set({ status, publications });
      } catch (error) {
        set({ error: messageOf(error) });
      }
    },

    checkAccess: async () => {
      if (get().isCheckingAccess) return;
      set({ access: null, isCheckingAccess: true });
      try {
        set({ access: await apiService.post<{ isReady: boolean; problem?: string }>('/github/check', {}) });
      } catch (error) {
        set({ access: { isReady: false, problem: messageOf(error) } });
      } finally {
        set({ isCheckingAccess: false });
      }
    },

    refresh: async () => {
      if (get().isRefreshing) return false;
      set({ isRefreshing: true, error: null });
      try {
        set(await apiService.post<{ publications: Publication[] }>('/github/pull-requests/refresh', {}));
        return true;
      } catch (error) {
        set({ error: messageOf(error) });
        return false;
      } finally {
        set({ isRefreshing: false });
      }
    },

    open: (issueKeys) => read(issueKeys, []),

    // The branch, text and ID depend on what is included, so the backend works them out again
    toggle: async (issueKey) => {
      const { preview, excluded, isLoading, isPublishing } = get();
      if (!preview || isLoading || isPublishing) return;
      const item = preview.items.find((entry) => entry.issueKey === issueKey);
      const keys = preview.items.map((entry) => entry.issueKey);
      if (!item) return read([...keys, issueKey], excluded.filter((entry) => entry.issueKey !== issueKey));
      // Without a last item there is nothing to preview
      if (keys.length === 1) return;
      await read(keys.filter((key) => key !== issueKey), [...excluded, item]);
    },

    publish: async () => {
      const { preview, isLoading, isPublishing } = get();
      if (!preview?.id || preview.problem || isLoading || isPublishing) return undefined;
      const issueKeys = preview.items.filter(({ problem }) => !problem).map((item) => item.issueKey);
      set({ isPublishing: true, error: null });
      try {
        const created = await apiService.post<Publication>('/github/pull-requests', { issueKeys, previewId: preview.id, confirmed: true });
        latest++;
        set({ preview: null, excluded: [] });
        return created;
      } catch (error) {
        const message = messageOf(error);
        // Show what is true now, such as a changed file or an open pull request
        if (get().preview) await read(get().preview!.items.map((item) => item.issueKey), get().excluded);
        set({ error: message });
        return undefined;
      } finally {
        set({ isPublishing: false });
        const error = get().error;
        await get().load();
        set({ error });
      }
    },

    close: () => {
      latest++;
      set({ preview: null, excluded: [], isLoading: false, error: null });
    },
  };
});
