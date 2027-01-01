import { JiraClient } from '../../jira/jira.client';
import { JiraProvider } from '../jira.provider';

const get = jest.fn();
const provider = new JiraProvider();
const ok = (data: unknown) => ({ status: 200, data });
const select = { id: 'customfield_50', name: 'Application', custom: true, schema: { type: 'option' } };
const jql = () => get.mock.calls.find((c) => c[0] === '/search/jql')![1].params.jql;

/** Answers each Jira path with the given data. */
function jira(answers: Record<string, unknown>) {
  get.mockImplementation(async (path: string) => {
    if (!(path in answers)) throw new Error(`Unexpected Jira call: ${path}`);
    return ok(answers[path]);
  });
}

beforeEach(() => {
  get.mockReset();
  delete process.env.JIRA_APPLICATION_FIELD;
  delete process.env.JIRA_TEST_CASE_JQL;
  Object.assign(JiraClient as any, { instance: { get }, initialized: true });
});

it('lists projects from every page', async () => {
  get
    .mockResolvedValueOnce(ok({ isLast: false, values: [{ key: 'GEN', name: 'General', id: '1' }] }))
    .mockResolvedValueOnce(ok({ isLast: true, values: [{ key: 'SUP', name: 'Support', id: '2' }] }));
  expect(await provider.listProjects()).toEqual([{ key: 'GEN', name: 'General' }, { key: 'SUP', name: 'Support' }]);
  expect(get.mock.calls.map((c) => c[1].params.startAt)).toEqual([0, 1]);
});

it('lists Jira components as modules, and none when the project has none', async () => {
  jira({ '/project/SUP/components': [{ name: 'Login' }], '/project/GEN/components': [] });
  expect(await provider.listModules('SUP')).toEqual(['Login']);
  expect(await provider.listModules('GEN')).toEqual([]);
});

describe('applications', () => {
  it('are not offered when no field is configured', async () => {
    expect(await provider.listApplications('GEN')).toEqual({ configured: false, values: [] });
    expect(get).not.toHaveBeenCalled();
  });

  it.each(['application', 'customfield_50'])('are the distinct values in use, with the field given as %s', async (name) => {
    process.env.JIRA_APPLICATION_FIELD = name;
    const issue = (value: unknown) => ({ key: 'GEN-1', fields: { customfield_50: value } });
    jira({ '/field': [select], '/search/jql': { issues: [issue({ value: 'Web' }), issue({ value: 'App' }), issue([{ value: 'Web' }])] } });
    expect(await provider.listApplications('GEN')).toEqual({ configured: true, values: ['App', 'Web'] });
    expect(jql()).toBe('project = "GEN" AND cf[50] IS NOT EMPTY');
  });

  it.each([
    ['missing', [], /no such custom field/],
    ['ambiguous', [select, { ...select, id: 'customfield_51' }], /customfield_50, customfield_51/],
    ['free text', [{ ...select, schema: { type: 'string' } }], /cannot be used/],
  ])('report a %s field', async (_case, fields, message) => {
    process.env.JIRA_APPLICATION_FIELD = 'Application';
    jira({ '/field': fields });
    await expect(provider.listApplications('GEN')).rejects.toThrow(message);
  });
});

describe('test cases', () => {
  const issue = { key: 'GEN-28', fields: { summary: 'Login', status: { name: 'To Do' }, priority: { name: 'High' }, components: [{ name: 'Auth' }] } };

  it('are all issues of the project, whatever their labels, with their steps counted', async () => {
    const withSteps = { ...issue, fields: { ...issue.fields, issuetype: { name: 'Story' }, description: '1. Open the page\n2. Log in\nExpected Result: The dashboard is shown' } };
    jira({ '/search/jql': { issues: [withSteps, { ...issue, key: 'GEN-29' }] } });
    const { testCases, truncated } = await provider.listTestCases({ projectKey: 'GEN' });
    expect(truncated).toBe(false);
    expect(testCases[0]).toMatchObject({ key: 'GEN-28', summary: 'Login', status: 'To Do', priority: 'High', modules: ['Auth'], type: 'Story', stepCount: 3, isReady: true });
    expect(testCases[0].description).toContain('Log in');
    expect(testCases[1]).toMatchObject({ key: 'GEN-29', description: '', stepCount: 0, isReady: false });
    expect(jql()).toBe('project = "GEN" ORDER BY key ASC');
  });

  it('say why one has no steps, which application it belongs to, and where it is', async () => {
    process.env.JIRA_APPLICATION_FIELD = 'Application';
    process.env.JIRA_URL = 'https://jira.test/';
    const withText = (key: string, description: string, application?: object) => ({ ...issue, key, fields: { ...issue.fields, description, customfield_50: application } });
    jira({ '/field': [select], '/search/jql': { issues: [withText('GEN-1', 'As a user I want to log in', { value: 'Web' }), withText('GEN-2', ''), withText('GEN-3', 'Expected: The page opens'), withText('GEN-4', '1. Open the page')] } });
    const { testCases } = await provider.listTestCases({ projectKey: 'GEN' });
    expect(testCases.map(({ problem }) => problem)).toEqual(['The description has no numbered or bulleted steps', 'The description is empty', 'It lists expected results, but no steps to do', undefined]);
    expect(testCases[0]).toMatchObject({ applications: ['Web'], isReady: false, url: 'https://jira.test/browse/GEN-1' });
    expect(testCases[3]).toMatchObject({ applications: [], isReady: true });
  });

  it('are read from every page of results', async () => {
    get.mockImplementation(async (_path, { params }) => {
      const page = Number(params.nextPageToken || 0);
      return ok({ issues: Array.from({ length: 100 }, (_, i) => ({ ...issue, key: `GEN-${page * 100 + i}` })), nextPageToken: page < 6 ? `${page + 1}` : undefined });
    });
    const { testCases, truncated } = await provider.listTestCases({ projectKey: 'GEN' });
    expect([new Set(testCases.map(({ key }) => key)).size, truncated]).toEqual([700, false]);
  });

  it('can be filtered by application and module, with quotes escaped', async () => {
    process.env.JIRA_APPLICATION_FIELD = 'Application';
    jira({ '/field': [select], '/search/jql': { issues: [] } });
    await provider.listTestCases({ projectKey: 'GEN', application: 'Web', module: 'a" OR project = "X' });
    expect(jql()).toBe('project = "GEN" AND cf[50] = "Web" AND component = "a\\" OR project = \\"X" ORDER BY key ASC');
  });

  it('can be identified by other JQL', async () => {
    process.env.JIRA_TEST_CASE_JQL = 'labels = a OR labels = b';
    jira({ '/search/jql': { issues: [] } });
    await provider.listTestCases({ projectKey: 'GEN' });
    expect(jql()).toContain('AND (labels = a OR labels = b) ORDER');
  });

  it('say when there are more than can be listed', async () => {
    get.mockImplementation(async (_path, { params }) =>
      ok({ issues: Array.from({ length: params.maxResults }, () => issue), nextPageToken: `${params.nextPageToken || ''}x` })
    );
    const list = await provider.listTestCases({ projectKey: 'GEN' });
    expect(list.testCases).toHaveLength(5000);
    expect(list.truncated).toBe(true);
  });

  it('cannot be filtered by application when none is configured', async () => {
    await expect(provider.listTestCases({ projectKey: 'GEN', application: 'Web' })).rejects.toMatchObject({ status: 400 });
  });
});
