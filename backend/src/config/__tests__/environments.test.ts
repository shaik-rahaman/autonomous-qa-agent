import { getEnvironment, getRunVariables, getTestData, listEnvironments, redactTestData, toRelativeUrl } from '../environments';

const before = { ...process.env };
afterEach(() => {
  process.env = { ...before };
});

it('reads the address of an environment', () => {
  process.env.STAGE_BASE_URL = ' https://stage.test/app ';
  expect(getEnvironment('STAGE')).toEqual({ name: 'STAGE', baseUrl: 'https://stage.test/app/' });
});

it.each([undefined, '', 'stage.test', 'file:///etc', 'https://bob:secret@stage.test'])('explains why %s cannot be used, without repeating it', (value) => {
  if (value === undefined) delete process.env.UAT_BASE_URL;
  else process.env.UAT_BASE_URL = value;
  const environment = getEnvironment('UAT');
  expect(environment.baseUrl).toBeUndefined();
  expect(environment.problem).toContain('UAT_BASE_URL');
  expect(environment.problem).not.toContain('secret');
});

it('names every setting that is missing, and never a value', () => {
  for (const name of Object.keys(process.env)) if (/^(STAGE_|UAT_)?TEST_DATA_|_BASE_URL$/.test(name)) delete process.env[name];
  Object.assign(process.env, { STAGE_BASE_URL: 'https://stage.test', STAGE_TEST_DATA_USERNAME: 'stage-user', STAGE_TEST_DATA_PASSWORD: 'stage-pass', UAT_TEST_DATA_USERNAME: 'uat-user' });
  const [stage, uat] = listEnvironments();
  expect(stage).toEqual({ name: 'STAGE', baseUrl: 'https://stage.test/', status: 'ready', missing: [] });
  expect(uat).toEqual({ name: 'UAT', status: 'not-set-up', problem: expect.any(String), missing: ['UAT_BASE_URL', 'UAT_TEST_DATA_PASSWORD'] });
  process.env.UAT_BASE_URL = 'https://uat.test';
  expect(listEnvironments()[1]).toEqual({ name: 'UAT', baseUrl: 'https://uat.test/', status: 'incomplete', missing: ['UAT_TEST_DATA_PASSWORD'] });
  expect(JSON.stringify(listEnvironments())).not.toMatch(/stage-user|stage-pass|uat-user/);
});

it.each([
  ['https://a.test/app/login?x=1#top', './login?x=1#top'],
  ['https://a.test/app', './'],
  ['https://a.test/app/', './'],
  ['https://a.test/application', undefined],
  ['https://a.test.evil/app/login', undefined],
  ['http://a.test/app/login', undefined],
  ['https://user@a.test/app/login', undefined],
  ['./login', undefined],
])('%s relative to https://a.test/app/ is %s', (address, expected) => {
  expect(toRelativeUrl(address, 'https://a.test/app/')).toBe(expected);
});

it('prefers the test data of the environment and never mixes in that of another', () => {
  Object.assign(process.env, { TEST_DATA_USERNAME: 'shared', TEST_DATA_CITY: 'Rome', STAGE_TEST_DATA_USERNAME: 'stage-user', UAT_TEST_DATA_USERNAME: 'uat-user' });
  expect(getTestData('STAGE')).toMatchObject({ USERNAME: 'stage-user', CITY: 'Rome' });
  expect(getTestData('UAT')).toMatchObject({ USERNAME: 'uat-user' });
});

it('gives a test its own data, but no secrets of the backend or of another environment', () => {
  Object.assign(process.env, { GROQ_API_KEY: 'k', JIRA_API_TOKEN: 't', DB_PASSWORD: 'd', TEST_DATA_PASSWORD: 'shared', UAT_TEST_DATA_PASSWORD: 'uat' });
  const env = { ...process.env, ...getRunVariables({ name: 'STAGE', baseUrl: 'https://stage.test/' }) };
  expect(env).toMatchObject({ BASE_URL: 'https://stage.test/', TEST_DATA_PASSWORD: 'shared' });
  for (const name of ['GROQ_API_KEY', 'JIRA_API_TOKEN', 'DB_PASSWORD', 'UAT_TEST_DATA_PASSWORD']) expect(env[name]).toBeUndefined();
});

it('hides test data in text, longest value first', () => {
  const data = { USER: 'bob', PASSWORD: 'bob"s key' };
  expect(redactTestData('fill("bob\\"s key") for bob, bob%22s%20key', data)).toBe('fill("[PASSWORD]") for [USER], [PASSWORD]');
});
