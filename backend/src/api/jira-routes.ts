/**
 * Jira Integration API Routes
 * Exposes Jira issue transformation endpoints
 */

import { Router, Request, Response } from 'express';
import { logger } from '../utils/logger';
import { JiraApiError, JiraClient } from '../jira/jira.client';
import { JiraMapper } from '../jira/jira.mapper';
import { JiraProvider } from '../providers/jira.provider';
import { TestManagementProvider } from '../providers/test-management.provider';
import { JiraIssue } from '../types';

const router = Router();
const provider: TestManagementProvider = new JiraProvider();
const PROJECT_KEY = /^[A-Z][A-Z0-9_]+$/;

/** 400 for a request Jira rejected as invalid, 503 when unconfigured, 502 for other Jira failures. */
function errorStatus(error: unknown): number {
  if (!(error instanceof JiraApiError)) return 500;
  return error.status === 400 || error.status === 503 ? error.status : 502;
}

/**
 * POST /jira/test-connection
 * Test Jira connection and credentials
 */
router.post('/jira/test-connection', async (req: Request, res: Response) => {
  try {
    logger.section('POST /jira/test-connection');
    const connected = await JiraClient.testConnection();

    res.json({
      success: connected,
      message: connected ? 'Jira connection successful' : 'Jira connection failed',
      timestamp: new Date().toISOString(),
    });
  } catch (error) {
    logger.error('Failed to test Jira connection', error);
    res.status(500).json({
      success: false,
      error: 'Failed to test Jira connection',
      message: error instanceof Error ? error.message : 'Unknown error',
    });
  }
});

/**
 * POST /jira/fetch-issue
 * Fetch and transform a single Jira issue
 */
router.post('/jira/fetch-issue', async (req: Request, res: Response) => {
  try {
    logger.section('POST /jira/fetch-issue');

    const { issueKey } = req.body as { issueKey?: string };

    if (!issueKey) {
      return res.status(400).json({
        error: 'Missing required field: issueKey',
        example: 'Use format like GEN-27, QA-101, etc.',
      });
    }

    // Validate issue key format (should be PROJECT-NUMBER)
    const issueKeyPattern = /^[A-Z][A-Z0-9_]+-\d+$/;
    if (!issueKeyPattern.test(issueKey.trim())) {
      return res.status(400).json({
        error: 'Invalid issue key format',
        received: issueKey,
        format: 'Expected format: PROJECT-NUMBER (e.g., GEN-27, QA-101)',
      });
    }

    logger.info(`Fetching issue: ${issueKey}`);
    const startedAt = Date.now();

    // Fetch issue from Jira
    const issue = await JiraClient.getIssue(issueKey.trim());
    if (!issue) {
      return res.status(404).json({
        success: false,
        error: `Issue ${issueKey} not found`,
        details: 'Check that the issue key exists and that the configured user has permission to see it',
        timestamp: new Date().toISOString(),
      });
    }

    logger.debug(`Issue data:`, {
      key: issue.key,
      summary: issue.summary,
      hasDescription: !!issue.description,
    });

    // Transform to test steps
    const transformed = await JiraMapper.mapJiraToTestSteps(issue);

    // Ensure normalizedSteps is always an array
    let normalizedStepsArray: string[] = [];
    if (typeof transformed.normalizedSteps === 'string') {
      normalizedStepsArray = transformed.normalizedSteps
        .split('\n')
        .map(s => s.trim())
        .filter(s => s.length > 0);
    } else if (Array.isArray(transformed.normalizedSteps)) {
      normalizedStepsArray = transformed.normalizedSteps;
    }

    // Format response for frontend
    const response_data = {
      success: true,
      issue: {
        key: issue.key,
        summary: issue.summary,
        description: issue.description,
      },
      transformed: {
        rawContent: transformed.rawContent || '',
        normalizedSteps: normalizedStepsArray,
        contentSource: transformed.normalizationMethod === 'llm' ? 'LLM Enhanced' : 'Parsed',
        complexityScore: normalizedStepsArray.length || transformed.rawContent.split('\n').length,
        usedLLMNormalization: transformed.normalizationMethod === 'llm',
        processingTime: Date.now() - startedAt,
      },
      timestamp: new Date().toISOString(),
    };

    logger.debug(`Response prepared:`, {
      issueKey: response_data.issue.key,
      stepsCount: response_data.transformed.normalizedSteps.length,
    });

    res.json(response_data);
  } catch (error) {
    logger.error('Failed to fetch and transform Jira issue', error);
    res.status(errorStatus(error)).json({
      success: false,
      error: error instanceof JiraApiError ? error.message : 'Failed to fetch Jira issue',
      message: error instanceof Error ? error.message : 'Unknown error',
      timestamp: new Date().toISOString(),
    });
  }
});

/**
 * POST /jira/fetch-issues
 * Fetch and transform multiple Jira issues
 */
router.post('/jira/fetch-issues', async (req: Request, res: Response) => {
  try {
    logger.section('POST /jira/fetch-issues');

    const { issueKeys } = req.body as { issueKeys?: string[] };

    if (!issueKeys || !Array.isArray(issueKeys) || issueKeys.length === 0) {
      return res.status(400).json({
        error: 'Missing required field: issueKeys (array)',
      });
    }

    logger.info(`Fetching ${issueKeys.length} issues: ${issueKeys.join(', ')}`);

    // Fetch issues from Jira
    const issues = await JiraClient.getIssues(issueKeys);

    if (issues.length === 0) {
      return res.status(404).json({
        error: 'No issues found',
      });
    }

    // Transform all issues
    const transformed = await JiraMapper.mapJiraIssuesToTestSteps(issues);

    // Combine into single test case document
    const combinedSteps = JiraMapper.combineTestSteps(transformed);

    res.json({
      success: true,
      issuesFound: issues.length,
      issues,
      transformed,
      combinedSteps,
      timestamp: new Date().toISOString(),
    });
  } catch (error) {
    logger.error('Failed to fetch and transform Jira issues', error);
    res.status(errorStatus(error)).json({
      success: false,
      error: error instanceof JiraApiError ? error.message : 'Failed to fetch Jira issues',
      message: error instanceof Error ? error.message : 'Unknown error',
    });
  }
});

/**
 * POST /jira/search
 * Search Jira issues using JQL
 */
router.post('/jira/search', async (req: Request, res: Response) => {
  try {
    logger.section('POST /jira/search');

    const { jql, maxResults } = req.body as { jql?: string; maxResults?: number };

    if (!jql) {
      return res.status(400).json({
        error: 'Missing required field: jql',
      });
    }

    logger.info(`Searching: ${jql}`);

    // Search issues
    const issues = await JiraClient.searchIssues(jql, maxResults);

    if (issues.length === 0) {
      return res.json({
        success: true,
        issues: [],
        message: 'No issues found matching JQL',
      });
    }

    // Transform all found issues
    const transformed = await JiraMapper.mapJiraIssuesToTestSteps(issues);

    // Combine into single test case document
    const combinedSteps = JiraMapper.combineTestSteps(transformed);

    res.json({
      success: true,
      issuesFound: issues.length,
      issues,
      transformed,
      combinedSteps,
      timestamp: new Date().toISOString(),
    });
  } catch (error) {
    logger.error('Failed to search Jira issues', error);
    res.status(errorStatus(error)).json({
      success: false,
      error: error instanceof JiraApiError ? error.message : 'Failed to search Jira',
      message: error instanceof Error ? error.message : 'Unknown error',
    });
  }
});

/**
 * POST /jira/transform
 * Transform already fetched Jira issues into test steps (no Jira call)
 */
router.post('/jira/transform', async (req: Request, res: Response) => {
  try {
    logger.section('POST /jira/transform');

    const { issues } = req.body as { issues?: JiraIssue[] };

    if (!issues || !Array.isArray(issues) || issues.length === 0) {
      return res.status(400).json({
        error: 'Missing required field: issues (array of Jira issues)',
      });
    }

    logger.info(`Transforming ${issues.length} pre-fetched issues`);

    // Transform all issues
    const transformed = await JiraMapper.mapJiraIssuesToTestSteps(issues);

    // Combine into single test case document
    const combinedSteps = JiraMapper.combineTestSteps(transformed);

    res.json({
      success: true,
      issuesTransformed: transformed.length,
      transformed,
      combinedSteps,
      timestamp: new Date().toISOString(),
    });
  } catch (error) {
    logger.error('Failed to transform Jira issues', error);
    res.status(500).json({
      success: false,
      error: 'Failed to transform issues',
      message: error instanceof Error ? error.message : 'Unknown error',
    });
  }
});

/** Runs a workspace lookup for a valid project key and reports Jira failures as errors, never as empty lists. */
async function projectLookup(res: Response, projectKey: unknown, lookup: () => Promise<object>): Promise<void> {
  if (typeof projectKey !== 'string' || !PROJECT_KEY.test(projectKey)) {
    res.status(400).json({ error: 'A valid Jira project key is required' });
    return;
  }
  await sendLookup(res, lookup);
}

async function sendLookup(res: Response, lookup: () => Promise<object>): Promise<void> {
  try {
    res.json(await lookup());
  } catch (error) {
    // The message only: a network error also carries the request, including the Jira credentials
    logger.error(`Jira lookup failed: ${error instanceof Error ? error.message : error}`);
    res.status(errorStatus(error)).json({
      error: error instanceof JiraApiError ? error.message : 'Could not reach Jira',
    });
  }
}

/**
 * GET /jira/projects
 */
router.get('/jira/projects', (_req: Request, res: Response) =>
  sendLookup(res, async () => ({ projects: await provider.listProjects() }))
);

/**
 * GET /jira/projects/:key/applications
 */
router.get('/jira/projects/:key/applications', (req: Request, res: Response) =>
  projectLookup(res, req.params.key, () => provider.listApplications(req.params.key))
);

/**
 * GET /jira/projects/:key/modules
 */
router.get('/jira/projects/:key/modules', (req: Request, res: Response) =>
  projectLookup(res, req.params.key, async () => ({ values: await provider.listModules(req.params.key) }))
);

/**
 * GET /jira/test-cases?project=KEY&application=...&module=...
 */
router.get('/jira/test-cases', (req: Request, res: Response) => {
  const text = (value: unknown) => (typeof value === 'string' && value ? value : undefined);
  const { project, application, module } = req.query;
  return projectLookup(res, project, () =>
    provider.listTestCases({ projectKey: project as string, application: text(application), module: text(module) })
  );
});

/**
 * GET /jira/health
 * Check Jira integration health
 */
router.get('/jira/health', async (req: Request, res: Response) => {
  try {
    const connected = await JiraClient.testConnection();
    res.json({
      status: connected ? 'healthy' : 'unavailable',
      jiraUrl: process.env.JIRA_URL || 'not configured',
      timestamp: new Date().toISOString(),
    });
  } catch (error) {
    res.status(500).json({
      status: 'error',
      error: error instanceof Error ? error.message : 'Unknown error',
    });
  }
});

export default router;
