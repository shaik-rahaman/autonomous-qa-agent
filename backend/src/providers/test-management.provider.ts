/** What the workspace needs from a test management tool. Jira is the only implementation today. */
export interface TestManagementProvider {
  listProjects(): Promise<Project[]>;
  listApplications(projectKey: string): Promise<Applications>;
  listModules(projectKey: string): Promise<string[]>;
  listTestCases(filter: TestCaseFilter): Promise<TestCaseList>;
}

export interface Project {
  key: string;
  name: string;
}

export interface Applications {
  /** False when this installation has no Application level, so the UI must not offer one. */
  configured: boolean;
  values: string[];
}

export interface TestCaseFilter {
  projectKey: string;
  application?: string;
  module?: string;
}

export interface TestCaseSummary {
  key: string;
  summary: string;
  status?: string;
  priority?: string;
  modules: string[];
}

export interface TestCaseList {
  testCases: TestCaseSummary[];
  /** True when more test cases match than were returned. */
  truncated: boolean;
}
