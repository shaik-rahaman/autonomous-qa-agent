/**
 * The Express application. It is started in index.ts
 */
import { randomBytes } from 'crypto';
import express, { Express } from 'express';
import fs from 'fs';
import path from 'path';
import { AuthServices, createAccountRouter, createSignInRouter } from './api/auth-routes';
import { createGitHubRouter } from './api/github-routes';
import jiraRoutes from './api/jira-routes';
import { createJobRouter } from './api/job-routes';
import { getAppOrigins, requireOwnPage } from './api/own-page';
import { createReportRouter } from './api/report-routes';
import { createReviewRouter } from './api/review-routes';
import { createScriptRouter } from './api/script-routes';
import { createSettingsRouter } from './api/settings-routes';
import routes from './api/routes';
import { AuditLog } from './audit/audit-log';
import { Guard } from './auth/guard';
import { Sessions } from './auth/sessions';
import { SignInLimit } from './auth/sign-in-limit';
import { UserStore } from './auth/user-store';
import { GitHubSettings } from './config/github';
import { executorService } from './execution/executor-service';
import { GitHubClient } from './github/github.client';
import { connect, PublicationService } from './github/publication.service';
import { RepositoryScripts } from './github/repository-scripts';
import { getOutcome, getOutcomeLabel } from './review/outcome';
import { ReviewService } from './review/review.service';
import { JobStore } from './store/job-store';
import { RecordStore } from './store/record-store';
import { ReviewStore } from './store/review-store';
import { loadKey, Sealer } from './store/seal';
import { logger } from './utils/logger';

interface AppOptions {
  gitHub: GitHubSettings;
  gitHubClient?: GitHubClient;
  /** Accounts and records. Without it, they are kept in memory only */
  dataFolder?: string;
  serveUi?: boolean;
}

export function createApp({ gitHub, gitHubClient, dataFolder, serveUi }: AppOptions): Express {
  const app = express();

  // Middleware
  app.use(express.json());
  app.use(express.urlencoded({ extended: true }));

  app.disable('x-powered-by');
  app.use((req, res, next) => {
    res.set({ 'X-Content-Type-Options': 'nosniff', 'X-Frame-Options': 'SAMEORIGIN', 'Referrer-Policy': 'no-referrer' });
    // Only needed when the UI has its own address. Its requests carry the session cookie
    const origin = req.get('origin');
    if (origin && getAppOrigins().includes(origin)) {
      res.set({ 'Access-Control-Allow-Origin': origin, 'Access-Control-Allow-Credentials': 'true', 'Access-Control-Allow-Headers': 'Content-Type', 'Access-Control-Allow-Methods': 'GET, POST, PATCH', Vary: 'Origin' });
    }
    if (req.method === 'OPTIONS') return res.sendStatus(204);
    next();
  });

  // A proxy on this computer names the address of the visitor, which the sign-in limit needs
  app.set('trust proxy', 'loopback');

  // Request logging
  app.use((req, res, next) => {
    logger.info(`${req.method} ${req.path}`);
    next();
  });

  const key = dataFolder ? loadKey(path.join(dataFolder, 'keys')) : undefined;
  const sealer = (kind: string) => key && new Sealer(key, kind);
  const folder = (name: string) => dataFolder && path.join(dataFolder, name);
  const reviews = new ReviewService(new ReviewStore(folder('reviews'), sealer('review')));
  app.locals.reviews = reviews;
  const jobs = new JobStore(folder('jobs'), sealer('job'));

  const users = new UserStore(folder('users'));
  const sessions = new Sessions();
  const audit = new AuditLog(new Sealer(key || randomBytes(32), 'audit'), folder('audit'));
  const guard = new Guard(users, sessions, audit);
  const auth: AuthServices = { users, sessions, audit, guard, limit: new SignInLimit() };
  app.locals.auth = auth;
  const { problem } = audit.read(1);
  if (problem) logger.error(`The activity log does not pass its check: ${problem}`);

  app.use((req, res, next) => (['GET', 'HEAD'].includes(req.method) ? next() : requireOwnPage(req, res, next)));
  app.get('/api/health', (_req, res) => {
    res.json({ status: 'ok', timestamp: new Date().toISOString() });
  });
  app.use('/api', createSignInRouter(auth));
  app.use('/api', guard.requireUser, guard.requirePermission, createAccountRouter(auth));
  app.use('/report', guard.requireUser, guard.requirePermission);

  app.use('/report', createReportRouter(reviews));

  // Shown when a run has no report
  app.get('/report/:id', (req, res) => {
    try {
      const { id } = req.params;
      if (!/^[A-Za-z0-9_-]+$/.test(id)) return res.status(400).json({ error: 'Invalid execution ID' });
      const execution = executorService.getExecution(id);

        // Return a placeholder HTML with execution summary instead of spinning placeholder
        res.setHeader('Content-Type', 'text/html; charset=utf-8');
        res.send(`
          <!DOCTYPE html>
          <html>
          <head>
            <title>Test Report - Execution ${id}</title>
            <style>
              * { margin: 0; padding: 0; box-sizing: border-box; }
              body { 
                font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Oxygen, Ubuntu, Cantarell, sans-serif; 
                background: linear-gradient(135deg, #1a1a2e 0%, #16213e 100%);
                color: #e0e0e0;
                min-height: 100vh;
                padding: 40px 20px;
              }
              .container { max-width: 800px; margin: 0 auto; }
              .header { text-align: center; margin-bottom: 40px; }
              h1 { font-size: 28px; margin-bottom: 10px; color: #fff; }
              .status-section { 
                background: rgba(30, 41, 59, 0.8);
                border: 1px solid #0f172a;
                border-radius: 8px;
                padding: 30px;
                margin-bottom: 30px;
              }
              .status-row { 
                display: flex; 
                justify-content: space-between; 
                align-items: center; 
                padding: 15px 0;
                border-bottom: 1px solid rgba(15, 23, 42, 0.5);
              }
              .status-row:last-child { border-bottom: none; }
              .label { font-weight: 600; color: #94a3b8; }
              .value { 
                font-weight: 500; 
                font-family: 'Monaco', 'Courier New', monospace;
                color: #e0e0e0;
              }
              .status-badge { 
                display: inline-block;
                padding: 6px 12px;
                border-radius: 4px;
                font-weight: 600;
                font-size: 13px;
              }
              .status-passed { background: rgba(34, 197, 94, 0.2); color: #4ade80; }
              .status-failed { background: rgba(239, 68, 68, 0.2); color: #f87171; }
              .status-generating { background: rgba(59, 130, 246, 0.2); color: #60a5fa; }
              .results-grid {
                display: grid;
                grid-template-columns: repeat(4, 1fr);
                gap: 12px;
                margin-top: 20px;
              }
              .result-card {
                background: rgba(15, 23, 42, 0.5);
                border: 1px solid rgba(51, 65, 85, 0.5);
                border-radius: 6px;
                padding: 15px;
                text-align: center;
              }
              .result-number { font-size: 24px; font-weight: bold; margin-bottom: 5px; }
              .result-label { font-size: 12px; color: #94a3b8; }
              .info-text {
                background: rgba(30, 58, 138, 0.2);
                border-left: 3px solid #3b82f6;
                padding: 15px;
                border-radius: 4px;
                font-size: 14px;
                line-height: 1.5;
                margin-top: 20px;
              }
              .refresh-hint {
                text-align: center;
                margin-top: 20px;
                font-size: 13px;
                color: #64748b;
              }
              .refresh-button {
                background: #3b82f6;
                color: white;
                border: none;
                padding: 10px 20px;
                border-radius: 6px;
                font-size: 14px;
                font-weight: 600;
                cursor: pointer;
                margin-top: 20px;
                transition: background 0.2s;
              }
              .refresh-button:hover {
                background: #2563eb;
              }
            </style>
          </head>
          <body>
            <div class="container">
              <div class="header">
                <h1>Test Execution Report</h1>
                <p style="color: #94a3b8;">Execution ID: <code style="background: rgba(15,23,42,0.8); padding: 4px 8px; border-radius: 3px;">${id}</code></p>
              </div>

              <div class="status-section">
                <div class="status-row">
                  <span class="label">Status</span>
                  <span class="status-badge status-generating">${execution ? 'GENERATING REPORT' : 'PENDING EXECUTION'}</span>
                </div>
                <div class="status-row">
                  <span class="label">Execution ID</span>
                  <span class="value">${id}</span>
                </div>
                ${execution ? `
                <div class="status-row">
                  <span class="label">Test Status</span>
                  <span class="value">${getOutcomeLabel(getOutcome(execution.status, execution.healed, reviews.findByRun(id)?.status)).toUpperCase()}</span>
                </div>
                <div class="status-row">
                  <span class="label">Execution Time</span>
                  <span class="value">${execution.endTime ? new Date(execution.endTime).toLocaleString() : 'In progress'}</span>
                </div>

                <div class="results-grid">
                  <div class="result-card">
                    <div class="result-number" style="color: #4ade80;">${execution.passed}</div>
                    <div class="result-label">PASSED</div>
                  </div>
                  <div class="result-card">
                    <div class="result-number" style="color: #f87171;">${execution.failed}</div>
                    <div class="result-label">FAILED</div>
                  </div>
                  <div class="result-card">
                    <div class="result-number" style="color: #facc15;">${execution.skipped}</div>
                    <div class="result-label">SKIPPED</div>
                  </div>
                  <div class="result-card">
                    <div class="result-number" style="color: #60a5fa;">${execution.passed + execution.failed + execution.skipped}</div>
                    <div class="result-label">TOTAL</div>
                  </div>
                </div>
                ` : ''}
              </div>

              <div class="info-text">
                <strong>${execution ? '📊 Report Generation in Progress' : '⏳ Waiting for Test Execution'}</strong><br>
                ${execution ? 'The detailed HTML report is being generated. Use the refresh button to check for updates.' : 'The test execution has not started yet or the execution ID is invalid. Please run a test first.'}
              </div>

              ${!execution ? '<div class="refresh-hint"><button class="refresh-button" onclick="location.reload()">🔄 Refresh Report</button></div>' : ''}
            </div>
          </body>
          </html>
        `);
    } catch (error) {
      logger.error('Failed to retrieve report', error);
      res.status(500).json({ error: 'Failed to retrieve report' });
    }
  });

  // Routes
  app.use('/api', routes);
  app.use('/api', jiraRoutes);
  const client = gitHubClient || connect(gitHub);
  const publications = new PublicationService(gitHub, jobs, reviews, new RecordStore(folder('publications'), sealer('publication')), client);
  const repository = new RepositoryScripts(gitHub, client, folder('repository'));
  app.use('/api', createScriptRouter({ jobs, reviews, publications, repository }));
  app.use('/api', createSettingsRouter());
  app.use('/api', createJobRouter(jobs, reviews, repository));
  app.use('/api', createReviewRouter(reviews));
  app.use('/api', createGitHubRouter(publications));

  // After "npm run build" in frontend/, the backend can serve the UI itself
  const ui = path.resolve(__dirname, '../../frontend/dist');
  if (serveUi && fs.existsSync(path.join(ui, 'index.html'))) app.use(express.static(ui));

  // Root endpoint
  app.get('/', (req, res) => {
    res.json({
      name: 'Autonomous QA Agent Backend',
      version: '1.0.0',
      description: 'Convert English test cases to Playwright TypeScript scripts with execution',
      endpoints: {
        health: 'GET /api/health',
        generateTest: 'POST /api/generate-test',
        listTests: 'GET /api/tests',
        getTest: 'GET /api/tests/:fileName',
        executeTest: 'POST /api/execute',
        getExecution: 'GET /api/execution/:id',
        getExecutionLogs: 'GET /api/execution/:id/logs',
        listExecutions: 'GET /api/executions',
        jiraTestConnection: 'POST /api/jira/test-connection',
        jiraFetchIssue: 'POST /api/jira/fetch-issue',
        jiraFetchIssues: 'POST /api/jira/fetch-issues',
        jiraSearch: 'POST /api/jira/search',
        jiraTransform: 'POST /api/jira/transform',
        jiraHealth: 'GET /api/jira/health',
      },
    });
  });

  // Error handling middleware
  app.use((err: Error, req: express.Request, res: express.Response, next: express.NextFunction) => {
    logger.error('Unhandled error', err);
    res.status(500).json({
      error: 'Internal server error',
      message: err.message,
    });
  });

  // 404 handler
  app.use((req, res) => {
    res.status(404).json({
      error: 'Not found',
      path: req.path,
    });
  });

  return app;
}
