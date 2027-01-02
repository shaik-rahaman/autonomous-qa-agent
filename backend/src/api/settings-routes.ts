/**
 * How this installation is configured, for administrators. Names and addresses only, never a secret
 */
import { Request, Response, Router } from 'express';
import { PERMISSIONS } from '../auth/permissions';
import { IDLE_MS, MAX_MS } from '../auth/sessions';
import { getTestData, listEnvironments } from '../config/environments';
import { isHealingEnabled } from '../config/healing';
import { getApplicationField, getTestCaseJql } from '../config/jira-mapping';
import { DEFAULT_LLM_MODEL } from '../config/llm';

const HOUR_MS = 60 * 60 * 1000;

export function createSettingsRouter(): Router {
  const router = Router();

  /** GET /settings */
  router.get('/settings', (_req: Request, res: Response) => {
    const { JIRA_URL, JIRA_USERNAME, JIRA_API_TOKEN, GROQ_API_KEY, LLM_MODEL, HOST, APP_ORIGIN } = process.env;
    res.json({
      jira: { url: JIRA_URL || undefined, isConfigured: !!(JIRA_URL && JIRA_USERNAME && JIRA_API_TOKEN), testCaseFilter: getTestCaseJql(), applicationField: getApplicationField() },
      generation: { model: LLM_MODEL || DEFAULT_LLM_MODEL, isConfigured: !!GROQ_API_KEY },
      healing: { isEnabled: isHealingEnabled(), maxRetries: 1 },
      environments: listEnvironments().map((environment) => ({ ...environment, testData: Object.keys(getTestData(environment.name)).sort() })),
      roles: PERMISSIONS,
      security: { idleHours: IDLE_MS / HOUR_MS, sessionHours: MAX_MS / HOUR_MS, signInAttempts: 5, signInWindowMinutes: 15, address: HOST || 'this computer only', origin: APP_ORIGIN || undefined },
    });
  });

  return router;
}
