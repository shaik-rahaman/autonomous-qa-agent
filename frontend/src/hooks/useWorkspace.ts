import { create } from 'zustand';
import { apiService } from '@/utils/api-client';

export interface Project {
  key: string;
  name: string;
}

export interface TestCase {
  key: string;
  summary: string;
  status?: string;
  priority?: string;
  applications?: string[];
  modules: string[];
  type?: string;
  description?: string;
  stepCount?: number;
  /** Has steps, so a script can be generated */
  isReady?: boolean;
  /** Why it is not ready */
  problem?: string;
  url?: string;
}

interface WorkspaceState {
  projects: Project[];
  applications: string[];
  /** Whether Jira has a field for the application */
  hasApplications: boolean;
  modules: string[];
  testCases: TestCase[];
  truncated: boolean;

  projectKey: string;
  application: string;
  module: string;
  /** Keys of the selected test cases. They stay selected while the list is filtered */
  selected: string[];
  /** Titles of selected test cases, for the pages after this one */
  titles: Record<string, string>;

  isLoading: boolean;
  error: string | null;

  loadProjects: () => Promise<void>;
  selectProject: (projectKey: string) => Promise<void>;
  selectApplication: (application: string) => Promise<void>;
  selectModule: (module: string) => Promise<void>;
  reload: () => Promise<void>;
  toggle: (key: string) => void;
  /** Selects these test cases, or clears them when all of them are selected */
  toggleAll: (keys?: string[]) => void;
  clear: () => void;
}

const NO_TEST_CASES = { testCases: [], truncated: false };
const NO_SELECTION = { selected: [], titles: {} };

function withTitles({ testCases, titles }: WorkspaceState, selected: string[]) {
  const known = { ...titles, ...Object.fromEntries(testCases.map(({ key, summary }) => [key, summary])) };
  return { selected, titles: Object.fromEntries(selected.map((key) => [key, known[key] || ''])) };
}

export const useWorkspace = create<WorkspaceState>((set, get) => {
  // Only the newest request may update the state, so a slow answer cannot replace a later choice
  let latest = 0;

  const load = async (changes: Partial<WorkspaceState>, request: () => Promise<Partial<WorkspaceState>>) => {
    const current = ++latest;
    set({ ...changes, isLoading: true, error: null });
    try {
      const result = await request();
      if (current === latest) set({ ...result, isLoading: false });
    } catch (error) {
      if (current === latest) set({ isLoading: false, error: error instanceof Error ? error.message : 'Could not load from Jira' });
    }
  };

  const fetchTestCases = () => {
    const { projectKey, application, module } = get();
    return apiService.get<{ testCases: TestCase[]; truncated: boolean }>('/jira/test-cases', {
      project: projectKey,
      application: application || undefined,
      module: module || undefined,
    });
  };

  return {
    projects: [],
    applications: [],
    modules: [],
    hasApplications: false,
    ...NO_TEST_CASES,
    ...NO_SELECTION,
    projectKey: '',
    application: '',
    module: '',
    isLoading: false,
    error: null,

    loadProjects: () => load({}, () => apiService.get<{ projects: Project[] }>('/jira/projects')),

    selectProject: async (projectKey) => {
      const reset = { projectKey, application: '', module: '', applications: [], hasApplications: false, modules: [], ...NO_TEST_CASES, ...(projectKey === get().projectKey ? {} : NO_SELECTION) };
      if (!projectKey) {
        latest++;
        set({ ...reset, isLoading: false, error: null });
        return;
      }
      await load(reset, async () => {
        const path = `/jira/projects/${encodeURIComponent(projectKey)}`;
        const [applications, modules, testCases] = await Promise.all([
          apiService.get<{ configured: boolean; values: string[] }>(`${path}/applications`),
          apiService.get<{ values: string[] }>(`${path}/modules`),
          fetchTestCases(),
        ]);
        return { applications: applications.values, hasApplications: applications.configured, modules: modules.values, ...testCases };
      });
    },

    selectApplication: (application) => load({ application, ...NO_TEST_CASES }, fetchTestCases),
    selectModule: (module) => load({ module, ...NO_TEST_CASES }, fetchTestCases),
    reload: () => (get().projectKey ? get().selectProject(get().projectKey) : get().loadProjects()),

    toggle: (key) =>
      set((state) => withTitles(state, state.selected.includes(key) ? state.selected.filter((other) => other !== key) : [...state.selected, key])),

    toggleAll: (keys = get().testCases.map(({ key }) => key)) =>
      set((state) => {
        const isAll = keys.every((key) => state.selected.includes(key));
        const others = state.selected.filter((key) => !keys.includes(key));
        return withTitles(state, isAll ? others : [...others, ...keys]);
      }),

    clear: () => set(NO_SELECTION),
  };
});

const STORAGE_KEY = 'qa-selection';

/** Keeps the selection of one person over a reload of this browser tab. */
export function keepSelection(username: string): void {
  try {
    const saved = JSON.parse(window.sessionStorage.getItem(STORAGE_KEY) || '{}');
    if (saved.username === username && saved.projectKey && !useWorkspace.getState().projectKey) {
      useWorkspace.setState({ projectKey: saved.projectKey, selected: saved.selected, titles: saved.titles });
    }
  } catch {
    // Nothing usable was saved
  }
  useWorkspace.subscribe(({ projectKey, selected, titles }) => window.sessionStorage.setItem(STORAGE_KEY, JSON.stringify({ username, projectKey, selected, titles })));
}
