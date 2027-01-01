/**
 * Jira Client Service
 * Handles communication with Jira API
 */

import axios, { AxiosInstance } from 'axios';
import { logger } from '../utils/logger';
import { JiraIssue } from '../types';
import { adfToText } from './adf';

/** A Jira request failed, as opposed to succeeding with no results. */
export class JiraApiError extends Error {
  constructor(message: string, readonly status: number) {
    super(message);
    this.name = 'JiraApiError';
  }
}

export interface JiraField {
  id: string;
  name: string;
  custom: boolean;
  schema?: { type?: string; items?: string };
}

const NOT_CONFIGURED = 'Jira is not configured. Set JIRA_URL, JIRA_API_TOKEN and JIRA_USERNAME in backend/.env';
const SEARCH_PAGE_SIZE = 100;

/** Optional: ID of the custom field that holds acceptance criteria on this Jira site. */
export function getAcceptanceCriteriaField(): string | undefined {
  return process.env.JIRA_ACCEPTANCE_CRITERIA_FIELD?.trim() || undefined;
}

function requestedFields(): string {
  const fields = ['summary', 'description', 'labels', 'priority', 'status', 'assignee'];
  const criteria = getAcceptanceCriteriaField();
  return (criteria ? [...fields, criteria] : fields).join(',');
}

function toApiError(response: { status: number; data?: any }): JiraApiError {
  const messages: string[] = [
    ...(Array.isArray(response.data?.errorMessages) ? response.data.errorMessages : []),
    ...Object.values(response.data?.errors || {}).map(String),
  ];
  const reason =
    response.status === 401
      ? 'Jira authentication failed. Check JIRA_API_TOKEN and JIRA_USERNAME'
      : response.status === 403
        ? 'Jira denied access. Check the permissions of the configured user'
        : `Jira request failed (${response.status})`;
  return new JiraApiError([reason, ...messages].join(': '), response.status);
}

function toJiraIssue(data: any): JiraIssue {
  return {
    key: data.key,
    summary: data.fields?.summary || '',
    description: adfToText(data.fields?.description),
    fields: data.fields || {},
  };
}

export class JiraClient {
  private static instance: AxiosInstance;
  private static initialized = false;

  /**
   * Initialize Jira client with configuration from environment
   */
  static initialize(): void {
    if (this.initialized) return;

    const jiraUrl = process.env.JIRA_URL;
    const jiraToken = process.env.JIRA_API_TOKEN;
    const jiraUsername = process.env.JIRA_USERNAME;

    logger.debug(`Jira Config Check:`);
    logger.debug(`  URL: ${jiraUrl}`);
    logger.debug(`  Username: ${jiraUsername}`);
    logger.debug(`  Token present: ${!!jiraToken}`);
    logger.debug(`  Token length: ${jiraToken?.length || 0}`);

    if (!jiraUrl || !jiraToken || !jiraUsername) {
      logger.warn(
        '⚠️  Jira configuration incomplete. Set JIRA_URL, JIRA_API_TOKEN, JIRA_USERNAME in .env'
      );
      this.initialized = false;
      return;
    }

    // Create axios instance with Jira credentials
    // For Jira Cloud API, use Base64 encoded username:apitoken in Authorization header
    const credentials = Buffer.from(`${jiraUsername}:${jiraToken}`).toString('base64');
    logger.debug(`Credentials encoded length: ${credentials.length}`);
    
    this.instance = axios.create({
      baseURL: `${jiraUrl}/rest/api/3`,
      timeout: 10000,
      headers: {
        'Content-Type': 'application/json',
        'Accept': 'application/json',
        'Authorization': `Basic ${credentials}`,
      },
      validateStatus: function () {
        return true; // Don't throw on any status code
      },
    });

    // Add response interceptor to log responses
    this.instance.interceptors.response.use(
      (response) => {
        logger.debug(`Response Status: ${response.status}`);
        if (response.status >= 400) {
          logger.debug(`Response Data Type: ${typeof response.data}`);
          logger.debug(`Response Data Sample: ${JSON.stringify(response.data).substring(0, 200)}`);
        }
        return response;
      },
      (error) => {
        logger.error(`Axios Error:`, error.message);
        return Promise.reject(error);
      }
    );

    this.initialized = true;
    logger.success('✓ Jira client initialized');
  }

  /**
   * Fetch a single Jira issue by key. Returns null only when the issue does not exist.
   */
  static async getIssue(issueKey: string): Promise<JiraIssue | null> {
    this.initialize();
    if (!this.instance) throw new JiraApiError(NOT_CONFIGURED, 503);

    logger.info(`📥 Fetching Jira issue: ${issueKey}`);
    const response = await this.instance.get<any>(`/issue/${encodeURIComponent(issueKey)}`, {
      params: { expand: 'changelog', fields: requestedFields() },
    });

    if (response.status === 404) {
      logger.warn(`⚠️  Issue ${issueKey} not found`);
      return null;
    }
    if (response.status >= 400) throw toApiError(response);
    if (!response.data?.key || !response.data?.fields) {
      throw new JiraApiError(`Unexpected Jira response for ${issueKey}`, 502);
    }

    logger.success(`✓ Fetched issue ${issueKey}`);
    return toJiraIssue(response.data);
  }

  /**
   * Search for Jira issues using JQL, following pages until maxResults is reached.
   */
  static async searchIssues(jql: string, maxResults?: number, fields?: string[]): Promise<JiraIssue[]> {
    this.initialize();
    if (!this.instance) throw new JiraApiError(NOT_CONFIGURED, 503);

    const limit = maxResults || parseInt(process.env.JIRA_MAX_RESULTS || '100', 10);
    logger.info(`🔍 Searching Jira issues: ${jql}`);

    const issues: JiraIssue[] = [];
    let nextPageToken: string | undefined;

    do {
      const response = await this.instance.get<any>('/search/jql', {
        params: {
          jql,
          maxResults: Math.min(limit - issues.length, SEARCH_PAGE_SIZE),
          fields: fields?.join(',') || requestedFields(),
          ...(nextPageToken ? { nextPageToken } : {}),
        },
      });

      if (response.status >= 400) throw toApiError(response);
      if (!Array.isArray(response.data?.issues)) {
        throw new JiraApiError('Unexpected Jira search response', 502);
      }

      issues.push(...response.data.issues.map(toJiraIssue));

      const next: string | undefined = response.data.nextPageToken;
      if (next === nextPageToken) break;
      nextPageToken = next;
    } while (nextPageToken && issues.length < limit);

    logger.success(`✓ Found ${issues.length} issues`);
    return issues.slice(0, limit);
  }

  /**
   * List every project the configured user can see
   */
  static async listProjects(): Promise<{ key: string; name: string }[]> {
    const projects: { key: string; name: string }[] = [];
    let isLast = false;
    while (!isLast) {
      const page = await this.getData('/project/search', { startAt: projects.length, orderBy: 'name' });
      if (!Array.isArray(page?.values)) throw new JiraApiError('Unexpected Jira projects response', 502);
      projects.push(...page.values.map(({ key, name }: any) => ({ key, name })));
      isLast = page.isLast !== false || page.values.length === 0;
    }
    return projects;
  }

  /**
   * List the names of a project's components
   */
  static async listComponents(projectKey: string): Promise<string[]> {
    const components = await this.getData(`/project/${encodeURIComponent(projectKey)}/components`);
    if (!Array.isArray(components)) throw new JiraApiError('Unexpected Jira components response', 502);
    return components.map((component) => component.name);
  }

  /**
   * List the fields defined on this Jira site
   */
  static async listFields(): Promise<JiraField[]> {
    const fields = await this.getData('/field');
    if (!Array.isArray(fields)) throw new JiraApiError('Unexpected Jira fields response', 502);
    return fields;
  }

  private static async getData(path: string, params?: Record<string, unknown>): Promise<any> {
    this.initialize();
    if (!this.instance) throw new JiraApiError(NOT_CONFIGURED, 503);
    const response = await this.instance.get<any>(path, { params });
    if (response.status >= 400) throw toApiError(response);
    return response.data;
  }

  /**
   * Fetch multiple issues by keys
   */
  static async getIssues(issueKeys: string[]): Promise<JiraIssue[]> {
    const issues: JiraIssue[] = [];

    logger.info(`📥 Fetching ${issueKeys.length} Jira issues`);

    for (const key of issueKeys) {
      const issue = await this.getIssue(key);
      if (issue) {
        issues.push(issue);
      }
    }

    logger.success(`✓ Fetched ${issues.length}/${issueKeys.length} issues`);
    return issues;
  }

  /**
   * Get issues related to a specific project with a label
   */
  static async getIssuesByLabel(projectKey: string, label: string): Promise<JiraIssue[]> {
    const jql = `project = ${projectKey} AND labels = ${label} AND type in ("Story", "Task")`;
    return this.searchIssues(jql);
  }

  /**
   * Get unresolved QA-related issues
   */
  static async getQAIssues(projectKey: string = 'QA'): Promise<JiraIssue[]> {
    const jql = `project = ${projectKey} AND status != Done AND status != Closed`;
    return this.searchIssues(jql);
  }

  /**
   * Test Jira connection
   */
  static async testConnection(): Promise<boolean> {
    this.initialize();

    if (!this.instance) {
      logger.warn('Jira client not initialized - missing config');
      return false;
    }

    try {
      logger.info('🧪 Testing Jira connection...');
      logger.debug(`Endpoint: ${this.instance.defaults.baseURL}/myself`);
      logger.debug(`Headers:`, {
        'Content-Type': this.instance.defaults.headers?.['Content-Type'],
        'Accept': this.instance.defaults.headers?.['Accept'],
        'Authorization': `Basic ${(this.instance.defaults.headers?.['Authorization'] as string)?.substring(0, 20)}...`,
      });
      
      const response = await this.instance.get('/myself');
      
      logger.debug(`Response Status: ${response.status}`);
      logger.debug(`Response Headers:`, response.headers);

      if (response.status === 200 && response.data && typeof response.data === 'object') {
        logger.success('✓ Jira connection successful');
        const displayName = (response.data as any)?.displayName || (response.data as any)?.name;
        logger.info(`Authenticated as: ${displayName}`);
        return true;
      } else if (response.status === 401) {
        logger.error('❌ Authentication failed (401) - Invalid credentials');
        logger.error('   Check: JIRA_API_TOKEN, JIRA_USERNAME, or token expiry');
        return false;
      } else if (response.status === 403) {
        logger.error('❌ Forbidden (403) - Insufficient permissions');
        logger.error('   The API token may not have required scopes');
        return false;
      } else if (response.status === 404) {
        logger.error('❌ Jira instance not found (404)');
        logger.error(`   Check JIRA_URL: ${process.env.JIRA_URL}`);
        return false;
      } else {
        logger.error(`❌ Unexpected response status: ${response.status}`);
        logger.error(`Response type: ${typeof response.data}`);
        if (typeof response.data === 'string') {
          logger.error(`Response (first 500 chars): ${response.data.substring(0, 500)}`);
        }
        return false;
      }
    } catch (error) {
      const errorMsg = error instanceof Error ? error.message : 'Unknown error';
      logger.error(`❌ Connection error: ${errorMsg}`);
      
      if ((error as any)?.code === 'ENOTFOUND') {
        logger.error('❌ DNS resolution failed - check JIRA_URL');
      } else if ((error as any)?.code === 'ECONNREFUSED') {
        logger.error('❌ Connection refused - Jira server may be down');
      } else if ((error as any)?.code === 'ETIMEDOUT') {
        logger.error('❌ Connection timeout - network issue or server too slow');
      }
      
      return false;
    }
  }
}
