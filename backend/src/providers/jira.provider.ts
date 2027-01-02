import { getApplicationField, getTestCaseJql } from '../config/jira-mapping';
import { getAcceptanceCriteriaField, JiraApiError, JiraClient, JiraField } from '../jira/jira.client';
import { JiraMapper } from '../jira/jira.mapper';
import { readTestSteps } from '../jira/test-steps';
import { JiraIssue } from '../types';
import {
  Applications,
  Project,
  TestCaseDetails,
  TestCaseFilter,
  TestCaseList,
  TestCaseSummary,
  TestManagementProvider,
} from './test-management.provider';

const MAX_TEST_CASES = 5000;
const MAX_DESCRIPTION = 2000;
const MAX_ISSUES_SCANNED_FOR_APPLICATIONS = 5000;

const quote = (value: string) => `"${value.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`;

const testCasesIn = (projectKey: string) => {
  const filter = getTestCaseJql();
  return `project = ${quote(projectKey)}${filter ? ` AND (${filter})` : ''}`;
};

export class JiraProvider implements TestManagementProvider {
  async listProjects(): Promise<Project[]> {
    return JiraClient.listProjects();
  }

  async listApplications(projectKey: string): Promise<Applications> {
    const field = await resolveApplicationField();
    if (!field) return { configured: false, values: [] };

    // Values in use on test cases. Listing every option of a field needs Jira admin rights.
    const issues = await JiraClient.searchIssues(
      `${testCasesIn(projectKey)} AND ${clause(field)} IS NOT EMPTY`,
      MAX_ISSUES_SCANNED_FOR_APPLICATIONS,
      [field.id]
    );
    const values = new Set(issues.flatMap((issue) => fieldValues(issue.fields?.[field.id])));
    return { configured: true, values: [...values].sort((a, b) => a.localeCompare(b)) };
  }

  async listModules(projectKey: string): Promise<string[]> {
    return JiraClient.listComponents(projectKey);
  }

  async listTestCases({ projectKey, application, module }: TestCaseFilter): Promise<TestCaseList> {
    const conditions = [testCasesIn(projectKey)];
    const field = await resolveApplicationField();
    if (application) {
      if (!field) throw new JiraApiError('Application is not configured. Set JIRA_APPLICATION_FIELD in backend/.env', 400);
      conditions.push(`${clause(field)} = ${quote(application)}`);
    }
    if (module) conditions.push(`component = ${quote(module)}`);

    const issues = await JiraClient.searchIssues(`${conditions.join(' AND ')} ORDER BY key ASC`, MAX_TEST_CASES + 1, [
      'summary',
      'status',
      'priority',
      'components',
      'issuetype',
      'description',
      ...[getAcceptanceCriteriaField(), field?.id].filter((id): id is string => !!id),
    ]);
    return {
      testCases: issues.slice(0, MAX_TEST_CASES).map((issue) => toTestCase(issue, field)),
      truncated: issues.length > MAX_TEST_CASES,
    };
  }

  async getTestCase(key: string): Promise<TestCaseDetails | null> {
    const issue = await JiraClient.getIssue(key);
    return issue && { key: issue.key, summary: issue.summary, content: JiraMapper.extractRawContent(issue) };
  }
}

async function resolveApplicationField(): Promise<JiraField | undefined> {
  const configured = getApplicationField();
  if (!configured) return undefined;

  const customFields = (await JiraClient.listFields()).filter((field) => field.custom);
  const byId = customFields.filter((field) => field.id === configured);
  const matches = byId.length
    ? byId
    : customFields.filter((field) => field.name.toLowerCase() === configured.toLowerCase());

  if (matches.length === 0) {
    throw new JiraApiError(`JIRA_APPLICATION_FIELD is "${configured}", but Jira has no such custom field`, 503);
  }
  if (matches.length > 1) {
    const ids = matches.map((field) => field.id).join(', ');
    throw new JiraApiError(`JIRA_APPLICATION_FIELD "${configured}" matches several Jira fields. Use one ID: ${ids}`, 503);
  }

  const { type, items } = matches[0].schema || {};
  // Jira can only match these exactly. Free text fields allow fuzzy matching only.
  const supported = type === 'option' || (type === 'array' && (items === 'option' || items === 'string'));
  if (!supported) {
    throw new JiraApiError(`Jira field "${matches[0].name}" cannot be used for Application. Use a select list or labels field`, 503);
  }
  return matches[0];
}

const clause = (field: JiraField) => `cf[${field.id.replace('customfield_', '')}]`;

/** Select lists hold { value }, labels hold strings, and both can be lists. */
function fieldValues(value: unknown): string[] {
  return (Array.isArray(value) ? value : [value])
    .map((item) => (typeof item === 'string' ? item : item?.value))
    .filter((item): item is string => typeof item === 'string' && item !== '');
}

function toTestCase(issue: JiraIssue, application?: JiraField): TestCaseSummary {
  const fields = issue.fields as any;
  const content = JiraMapper.extractRawContent(issue);
  const { steps } = readTestSteps(content);
  const isReady = steps.some((step) => step.kind === 'action');
  const site = process.env.JIRA_URL?.replace(/\/+$/, '');
  return {
    key: issue.key,
    summary: issue.summary,
    status: fields?.status?.name,
    priority: fields?.priority?.name,
    applications: application ? fieldValues(fields?.[application.id]) : [],
    modules: (fields?.components || []).map((component: { name: string }) => component.name),
    type: fields?.issuetype?.name,
    description: content === issue.summary ? '' : content.slice(0, MAX_DESCRIPTION),
    stepCount: steps.length,
    isReady,
    problem: isReady ? undefined : explainMissingSteps(issue, content, steps.length),
    url: site && `${site}/browse/${issue.key}`,
  };
}

function explainMissingSteps(issue: JiraIssue, content: string, expectedResults: number): string {
  if (!content.trim() || content === issue.summary) return 'The description is empty';
  if (expectedResults > 0) return 'It lists expected results, but no steps to do';
  return 'The description has no numbered or bulleted steps';
}
