// Playwright refuses to start in a child process that inherits Jest's worker variable
delete process.env.JEST_WORKER_ID;

if (process.env.RUN_LIVE_TESTS === 'true') {
  require('dotenv/config');
} else {
  // Some services create their Groq client on import and need a key to be present
  process.env.GROQ_API_KEY = 'unit-test-key';
}
