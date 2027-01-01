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
  modules: string[];
}

interface WorkspaceState {
  projects: Project[];
  applications: string[];
  modules: string[];
  testCases: TestCase[];
  truncated: boolean;

  projectKey: string;
  application: string;
  module: string;
  /** Keys of the selected test cases, always a subset of testCases */
  selected: string[];

  isLoading: boolean;
  error: string | null;

  loadProjects: () => Promise<void>;
  selectProject: (projectKey: string) => Promise<void>;
  selectApplication: (application: string) => Promise<void>;
  selectModule: (module: string) => Promise<void>;
  reload: () => Promise<void>;
  toggle: (key: string) => void;
  toggleAll: () => void;
}

const NO_TEST_CASES = { testCases: [], truncated: false, selected: [] };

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
    ...NO_TEST_CASES,
    projectKey: '',
    application: '',
    module: '',
    isLoading: false,
    error: null,

    loadProjects: () => load({}, () => apiService.get<{ projects: Project[] }>('/jira/projects')),

    selectProject: async (projectKey) => {
      const reset = { projectKey, application: '', module: '', applications: [], modules: [], ...NO_TEST_CASES };
      if (!projectKey) {
        latest++;
        set({ ...reset, isLoading: false, error: null });
        return;
      }
      await load(reset, async () => {
        const path = `/jira/projects/${encodeURIComponent(projectKey)}`;
        const [applications, modules, testCases] = await Promise.all([
          apiService.get<{ values: string[] }>(`${path}/applications`),
          apiService.get<{ values: string[] }>(`${path}/modules`),
          fetchTestCases(),
        ]);
        return { applications: applications.values, modules: modules.values, ...testCases };
      });
    },

    selectApplication: (application) => load({ application, ...NO_TEST_CASES }, fetchTestCases),
    selectModule: (module) => load({ module, ...NO_TEST_CASES }, fetchTestCases),
    reload: () => (get().projectKey ? get().selectProject(get().projectKey) : get().loadProjects()),

    toggle: (key) =>
      set(({ selected }) => ({
        selected: selected.includes(key) ? selected.filter((other) => other !== key) : [...selected, key],
      })),

    toggleAll: () =>
      set(({ selected, testCases }) => ({
        selected: selected.length === testCases.length ? [] : testCases.map((testCase) => testCase.key),
      })),
  };
});
