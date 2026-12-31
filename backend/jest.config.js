// Off by default because they need more than this repository:
//   RUN_BROWSER_TESTS=true  real Chromium against a local page
//   RUN_LIVE_TESTS=true     real LLM (GROQ_API_KEY) and public websites
const browser = process.env.RUN_BROWSER_TESTS === 'true';
const live = process.env.RUN_LIVE_TESTS === 'true';

module.exports = {
  preset: 'ts-jest',
  testEnvironment: 'node',
  roots: ['<rootDir>/src'],
  moduleFileExtensions: ['ts', 'js', 'json', 'node'],
  testPathIgnorePatterns: [
    '/node_modules/',
    ...(browser ? [] : ['\\.browser\\.test\\.ts$']),
    ...(live ? [] : ['healing-integration\\.test\\.ts$', 'orangehrm-selector-generation\\.test\\.ts$']),
  ],
  moduleNameMapper: {
    // ESM-only package
    '^chalk$': '<rootDir>/__mocks__/chalk.js',
    // Unit tests must never call the LLM
    ...(live ? {} : { '^groq-sdk$': '<rootDir>/__mocks__/groq-sdk.js' }),
  },
  setupFiles: ['<rootDir>/jest.setup.js'],
};
