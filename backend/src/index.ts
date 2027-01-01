/**
 * Starts the backend
 */

import 'dotenv/config';
import { dataFolder } from './api/job-routes';
import { createApp } from './app';
import { listEnvironments } from './config/environments';
import { takeGitHubSettings } from './config/github';
import { initializePlaywrightBrowsers } from './execution/browser-setup';
import { logger } from './utils/logger';

// Taken before anything can start a child process, which must not inherit the token
const gitHub = takeGitHubSettings();
const PORT = Number(process.env.PORT) || 3333;
// Other computers can reach the backend only when this is changed on purpose
const HOST = process.env.HOST?.trim() || '127.0.0.1';
const app = createApp({ gitHub, dataFolder: dataFolder(''), serveUi: process.env.NODE_ENV === 'production' });

// Start server
async function startServer() {
  app.listen(PORT, HOST, async () => {
    logger.success(`Server running on http://localhost:${PORT}`);
    logger.info('Available endpoints:');
    logger.info('  GET  /                  - API info');
    logger.info('  GET  /api/health        - Health check');
    logger.info('  POST /api/generate-test - Generate test from English');
    logger.info('  GET  /api/tests         - List all generated tests');
    logger.info('  GET  /api/tests/:file   - Get specific test');
    logger.info('  POST /api/execute       - Execute a test file');
    logger.info('  GET  /api/execution/:id - Get execution result');
    logger.info('  GET  /api/execution/:id/logs - Get execution logs');
    logger.info('  GET  /api/executions    - List recent executions');

    if (app.locals.auth.users.list().length === 0) logger.warn('There are no accounts yet. Run "npm run create-admin" in backend/');
    // Names the setting that is missing or wrong, never its value
    for (const { name, problem } of [...listEnvironments(), { name: 'GitHub', problem: gitHub.problem }]) {
      if (problem) logger.warn(`${name} is not available: ${problem}`);
    }

    try {
      await initializePlaywrightBrowsers();
      logger.success('Chromium is ready');
    } catch (err) {
      logger.warn('Tests cannot run until Chromium is installed', err instanceof Error ? err.message : err);
    }
  });
}

startServer();

// If HEALING_ENABLED is explicitly set to 'false' at startup, abort to avoid
// running in a misconfigured release state. This enforces the critical release
// policy that healing must be explicitly enabled or left unset for dev/testing.
if (process.env.HEALING_ENABLED === 'false') {
  logger.error('HEALING_ENABLED explicitly set to false - aborting startup per release policy');
  process.exit(1);
}

export default app;

// Global error handlers to prevent the server from exiting on unhandled rejections
process.on('unhandledRejection', (reason) => {
  logger.error('Unhandled Rejection at process:', reason instanceof Error ? reason.message : String(reason));
});

process.on('uncaughtException', (err) => {
  logger.error('Uncaught Exception thrown:', err instanceof Error ? err.stack || err.message : String(err));
});
