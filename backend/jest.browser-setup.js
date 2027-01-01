// Checks that Chromium starts before any browser test runs.
// The backend and the tests in pw-ai-agents each have their own Playwright, which may need different browsers.
const path = require('path');

const PACKAGES = [
  ['playwright', __dirname],
  ['@playwright/test', path.join(__dirname, '..', 'pw-ai-agents')],
];

module.exports = async () => {
  for (const [name, folder] of PACKAGES) {
    const project = path.basename(folder);
    let chromium;
    try {
      ({ chromium } = require(require.resolve(name, { paths: [folder] })));
    } catch {
      throw new Error(`Browser tests need the packages of ${project}. Run "npm ci" in ${project}/`);
    }
    try {
      await (await chromium.launch({ headless: true })).close();
    } catch (error) {
      throw new Error(
        `Browser tests need Chromium, and the version for ${project} does not start.\n` +
          `Run "npx playwright install chromium" in ${project}/. On Linux, add --with-deps.\n\n` +
          `Playwright said: ${error.message.split('\n')[0]}`
      );
    }
  }
};
