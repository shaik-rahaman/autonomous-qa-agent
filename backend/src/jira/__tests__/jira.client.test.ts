import { JiraApiError, JiraClient } from '../jira.client';
import { JiraMapper } from '../jira.mapper';

const get = jest.fn();
const issue = (n: number, fields = {}) => ({ key: `GEN-${n}`, fields: { summary: `Issue ${n}`, ...fields } });

beforeEach(() => {
  get.mockReset();
  delete process.env.JIRA_ACCEPTANCE_CRITERIA_FIELD;
  Object.assign(JiraClient as any, { instance: { get }, initialized: true });
});

describe('searchIssues', () => {
  it('uses /search/jql and follows pages', async () => {
    get
      .mockResolvedValueOnce({ status: 200, data: { issues: [issue(1), issue(2)], nextPageToken: 'p2' } })
      .mockResolvedValueOnce({ status: 200, data: { issues: [issue(3)] } });

    const found = await JiraClient.searchIssues('project = GEN', 10);

    expect(found.map((i) => i.key)).toEqual(['GEN-1', 'GEN-2', 'GEN-3']);
    expect(get.mock.calls.map((c) => c[0])).toEqual(['/search/jql', '/search/jql']);
    expect(get.mock.calls[0][1].params).not.toHaveProperty('nextPageToken');
    expect(get.mock.calls[1][1].params.nextPageToken).toBe('p2');
  });

  it('stops at maxResults', async () => {
    get.mockResolvedValue({ status: 200, data: { issues: [issue(1), issue(2)], nextPageToken: 'p2' } });
    expect(await JiraClient.searchIssues('project = GEN', 2)).toHaveLength(2);
    expect(get).toHaveBeenCalledTimes(1);
  });

  it('reports an error instead of returning no results', async () => {
    get.mockResolvedValue({ status: 400, data: { errorMessages: ['Bad JQL'] } });
    const error = await JiraClient.searchIssues('nonsense').catch((e) => e);
    expect(error).toBeInstanceOf(JiraApiError);
    expect(error).toMatchObject({ status: 400, message: expect.stringContaining('Bad JQL') });
  });

  it('rejects an unexpected response', async () => {
    get.mockResolvedValue({ status: 200, data: '<html>' });
    await expect(JiraClient.searchIssues('project = GEN')).rejects.toMatchObject({ status: 502 });
  });
});

describe('getIssue', () => {
  it('returns null only for a missing issue', async () => {
    get.mockResolvedValueOnce({ status: 404, data: {} });
    expect(await JiraClient.getIssue('GEN-999')).toBeNull();
    get.mockResolvedValueOnce({ status: 401, data: {} });
    await expect(JiraClient.getIssue('GEN-1')).rejects.toMatchObject({ status: 401 });
  });
});

describe('getIssuesByLabel', () => {
  it('keeps the project filter for every issue type', async () => {
    get.mockResolvedValue({ status: 200, data: { issues: [] } });
    await JiraClient.getIssuesByLabel('GEN', 'smoke');
    expect(get.mock.calls[0][1].params.jql).toBe('project = GEN AND labels = smoke AND type in ("Story", "Task")');
  });
});

describe('acceptance criteria field', () => {
  const data = issue(1, { description: '1. From description', customfield_123: '1. From criteria', customfield_10000: '{}' });
  const steps = async () => (await JiraMapper.mapJiraToTestSteps((await JiraClient.getIssue('GEN-1'))!)).normalizedSteps;

  beforeEach(() => get.mockResolvedValue({ status: 200, data }));

  it('is not read unless configured', async () => {
    expect(await steps()).toContain('From description');
    expect(get.mock.calls[0][1].params.fields).not.toContain('customfield');
  });

  it('is used when configured', async () => {
    process.env.JIRA_ACCEPTANCE_CRITERIA_FIELD = 'customfield_123';
    expect(await steps()).toContain('From criteria');
    expect(get.mock.calls[0][1].params.fields).toContain('customfield_123');
  });
});
