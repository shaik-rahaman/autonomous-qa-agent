import { spawnSync } from 'child_process';
import path from 'path';

it('says how to install Chromium when it is missing', () => {
  const setup = path.resolve(__dirname, '../../jest.browser-setup.js');
  const { status, stderr } = spawnSync(process.execPath, ['-e', `require(${JSON.stringify(setup)})().catch((e) => { console.error(e.message); process.exit(3); })`], {
    env: { ...process.env, PLAYWRIGHT_BROWSERS_PATH: path.join(__dirname, 'no-browsers-here') },
    encoding: 'utf-8',
  });
  expect(status).toBe(3);
  expect(stderr).toContain('Browser tests need Chromium');
  expect(stderr).toContain('npx playwright install chromium');
});
