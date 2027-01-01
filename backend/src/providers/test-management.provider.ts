/** What the workspace needs from a test management tool. Jira is the only implementation today. */
export interface TestManagementProvider {
  listProjects(): Promise<Project[]>;
  listApplications(projectKey: string): Promise<Applications>;
  listModules(projectKey: string): Promise<string[]>;
  listTestCases(filter: TestCaseFilter): Promise<TestCaseList>;
  /** Null when there is no such test case. */
  getTestCase(key: string): Promise<TestCaseDetails | null>;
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
  applications: string[];
  modules: string[];
  /** Such as "Story" or "Bug" */
  type?: string;
  description: string;
  /** Steps and expected results found in the issue. Without an action there is nothing to automate */
  stepCount: number;
  isReady: boolean;
  /** Why it is not ready */
  problem?: string;
  /** The issue in the test management tool */
  url?: string;
}

export interface TestCaseDetails {
  key: string;
  summary: string;
  /** The text that holds the steps and expected results */
  content: string;
}

export interface TestCaseList {
  testCases: TestCaseSummary[];
  /** True when more test cases match than were returned. */
  truncated: boolean;
}
