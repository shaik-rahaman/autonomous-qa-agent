/**
 * Test environments. Each is configured in backend/.env:
 *   STAGE_BASE_URL            address of the application
 *   STAGE_TEST_DATA_USERNAME  value for testData("USERNAME") in this environment only
 *   TEST_DATA_USERNAME        value used by every environment that does not set its own
 */
export const ENVIRONMENT_NAMES = ['STAGE', 'UAT'] as const;
export type EnvironmentName = (typeof ENVIRONMENT_NAMES)[number];

export interface Environment {
  name: EnvironmentName;
  /** Always ends with a slash. Unset when the environment cannot be used */
  baseUrl?: string;
  /** Why the environment cannot be used. Never contains the configured value */
  problem?: string;
}

export function isEnvironmentName(value: unknown): value is EnvironmentName {
  return ENVIRONMENT_NAMES.includes(value as EnvironmentName);
}

export function getEnvironment(name: EnvironmentName): Environment {
  const setting = `${name}_BASE_URL`;
  const value = process.env[setting]?.trim();
  if (!value) return { name, problem: `Set ${setting} in backend/.env, then restart the backend` };
  try {
    const url = new URL(value);
    if (!/^https?:$/.test(url.protocol)) throw new Error();
    if (url.username || url.password) return { name, problem: `${setting} must not contain a username or password` };
    return { name, baseUrl: `${url.origin}${url.pathname.replace(/\/*$/, '/')}` };
  } catch {
    return { name, problem: `${setting} must be a full http or https address` };
  }
}

/** Most applications start with a sign-in, which needs these */
const SIGN_IN_DATA = ['USERNAME', 'PASSWORD'];

export interface EnvironmentStatus extends Environment {
  /** "incomplete" can run scripts that do not sign in. A script that needs a missing value is refused before it runs */
  status: 'ready' | 'incomplete' | 'not-set-up';
  /** Names of settings without a value. Never a value */
  missing: string[];
}

export const listEnvironments = (): EnvironmentStatus[] =>
  ENVIRONMENT_NAMES.map((name) => {
    const environment = getEnvironment(name);
    const data = getTestData(name);
    const missing = [
      ...(process.env[`${name}_BASE_URL`]?.trim() ? [] : [`${name}_BASE_URL`]),
      ...SIGN_IN_DATA.filter((key) => !data[key]?.trim()).map((key) => `${name}_TEST_DATA_${key}`),
    ];
    return { ...environment, status: !environment.baseUrl ? 'not-set-up' : missing.length ? 'incomplete' : 'ready', missing };
  });

/** The address relative to baseUrl, such as "./login", or undefined when it is outside baseUrl. */
export function toRelativeUrl(address: string, baseUrl: string): string | undefined {
  try {
    const url = new URL(address);
    const base = new URL(baseUrl);
    if (url.username || url.password || url.origin !== base.origin) return undefined;
    if (`${url.pathname}/` === base.pathname) return `./${url.search}${url.hash}`;
    if (!url.pathname.startsWith(base.pathname)) return undefined;
    return `./${url.pathname.slice(base.pathname.length)}${url.search}${url.hash}`;
  } catch {
    return undefined;
  }
}

/** Test data by name. Values of the environment come before shared ones. */
export function getTestData(name?: EnvironmentName): Record<string, string> {
  const data: Record<string, string> = {};
  for (const prefix of ['TEST_DATA_', ...(name ? [`${name}_TEST_DATA_`] : [])]) {
    for (const [key, value] of Object.entries(process.env)) {
      if (key.startsWith(prefix) && value) data[key.slice(prefix.length)] = value;
    }
  }
  return data;
}

/** Changes to the environment variables of a test run. Undefined removes a variable. Without an environment, only shared test data is passed on. */
export function getRunVariables({ name, baseUrl }: Partial<Environment> = {}): Record<string, string | undefined> {
  const variables: Record<string, string | undefined> = {};
  for (const key of Object.keys(process.env)) {
    // A test needs neither the backend's own secrets nor the data of other environments
    const isSecret = /^(JIRA|GROQ|OPENAI|GITHUB|GH)_|(_KEY|TOKEN|SECRET|PASSWORD)$/.test(key) && !key.startsWith('TEST_DATA_');
    if (isSecret || ENVIRONMENT_NAMES.some((other) => key.startsWith(`${other}_`))) variables[key] = undefined;
  }
  for (const [key, value] of Object.entries(getTestData(name))) variables[`TEST_DATA_${key}`] = value;
  return baseUrl ? { ...variables, BASE_URL: baseUrl } : variables;
}

const MIN_REDACTED_LENGTH = 3;

/** Replaces test data values, because Playwright prints typed values in its errors. */
export function redactTestData(text: string, data: Record<string, string>): string {
  return Object.entries(data)
    .filter(([, value]) => value.length >= MIN_REDACTED_LENGTH)
    .sort(([, a], [, b]) => b.length - a.length)
    .reduce((result, [name, value]) => {
      const forms = new Set([value, JSON.stringify(value).slice(1, -1), encodeURIComponent(value)]);
      return [...forms].reduce((current, form) => current.split(form).join(`[${name}]`), result);
    }, text);
}
