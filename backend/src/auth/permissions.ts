/** What each role may do, and what each request needs. */
export const ROLES = ['administrator', 'qa-engineer', 'reviewer'] as const;
export type Role = (typeof ROLES)[number];

export type Permission =
  | 'view'
  /** Generate and run tests */
  | 'run-tests'
  /** Pasted scripts run as code on this machine with the rights of the backend */
  | 'run-pasted-scripts'
  /** Approve or reject healed scripts */
  | 'review'
  /** Create pull requests */
  | 'publish'
  /** Accounts, activity log and diagnostics */
  | 'administer';

/** Who runs a test does not also approve its healing or publish it. Only an administrator can do everything. */
export const PERMISSIONS: Record<Role, Permission[]> = {
  administrator: ['view', 'run-tests', 'run-pasted-scripts', 'review', 'publish', 'administer'],
  'qa-engineer': ['view', 'run-tests'],
  reviewer: ['view', 'review', 'publish'],
};

export const isRole = (value: unknown): value is Role => ROLES.includes(value as Role);

/** Requests that change something, start something or reveal internals, with their name in the activity log. */
const RULES: [method: string, path: RegExp, permission: Permission, action: string][] = [
  ['POST', /^\/auth\/(password|logout)$/, 'view', ''],
  ['POST', /^\/generate-test$/, 'run-tests', 'generate-from-steps'],
  ['POST', /^\/execute$/, 'run-tests', 'run-script'],
  ['POST', /^\/jobs\/generate$/, 'run-tests', 'generate'],
  ['POST', /^\/jobs\/execute$/, 'run-tests', 'run-tests'],
  ['POST', /^\/jobs\/[^/]+\/cancel$/, 'run-tests', 'cancel-job'],
  ['POST', /^\/jira\/test-connection$/, 'view', ''],
  ['POST', /^\/jira\/(fetch-issue|fetch-issues|search|transform)$/, 'run-tests', ''],
  ['POST', /^\/scripts\/execute$/, 'run-pasted-scripts', 'run-pasted-script'],
  ['POST', /^\/scripts\/[^/]+$/, 'run-tests', 'edit-script'],
  ['POST', /^\/healing-lab\/run$/, 'run-pasted-scripts', 'run-healing-lab'],
  ['POST', /^\/reviews\/[^/]+\/approve$/, 'review', 'approve-healing'],
  ['POST', /^\/reviews\/[^/]+\/reject$/, 'review', 'reject-healing'],
  ['POST', /^\/github\/(check|preview)$/, 'publish', ''],
  ['POST', /^\/github\/pull-requests$/, 'publish', 'create-pull-request'],
  ['POST', /^\/github\/pull-requests\/refresh$/, 'view', ''],
  ['POST', /^\/executions$/, 'administer', 'add-result'],
  ['GET', /^\/(debug\/.*|playwright-health)$/, 'administer', ''],
  ['GET', /^\/(users|audit|settings)$/, 'administer', ''],
  ['POST', /^\/users$/, 'administer', 'create-user'],
  ['PATCH', /^\/users\/[^/]+$/, 'administer', 'change-user'],
];

/** A request that is not listed may be read by everyone signed in, and otherwise needs an administrator. */
export function findRule(method: string, path: string): { permission: Permission; action?: string; isListed: boolean } {
  const wanted = method === 'HEAD' ? 'GET' : method;
  // Express ignores case and a slash at the end as well
  const normalized = path.toLowerCase().replace(/\/+$/, '') || '/';
  const rule = RULES.find(([ruleMethod, pattern]) => ruleMethod === wanted && pattern.test(normalized));
  if (rule) return { permission: rule[2], action: rule[3] || undefined, isListed: true };
  return wanted === 'GET' ? { permission: 'view', isListed: false } : { permission: 'administer', action: 'other', isListed: false };
}
