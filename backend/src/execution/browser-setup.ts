/**
 * Installs Chromium at the start of the backend, if the tests cannot find it yet
 */
import { spawn } from 'child_process';
import fs from 'fs';
import path from 'path';
import { logger } from '../utils/logger';
import { resolveRepoRootFrom } from '../utils/repo-utils';

const INSTALL_TIMEOUT_MS = 5 * 60 * 1000;
const FRAMEWORK_DIR = path.join(resolveRepoRootFrom(__dirname), 'pw-ai-agents');

/** Whether the Playwright version of pw-ai-agents has its browser. Both forms of Chromium are needed: the smaller one runs without a window. */
export async function isChromiumInstalled(): Promise<boolean> {
  const output = await runCli(['install', '--dry-run', 'chromium']);
  const folders = [...output.matchAll(/Install location:\s+(.+)/g)].map(([, folder]) => folder.trim());
  return folders.length > 0 && folders.every((folder) => fs.existsSync(path.join(folder, 'INSTALLATION_COMPLETE')));
}

export async function initializePlaywrightBrowsers(): Promise<void> {
  if (await isChromiumInstalled()) return;
  logger.info('Installing Chromium. This is needed once, and takes a few minutes');
  await runCli(['install', 'chromium']);
}

/** Runs beside the server, which keeps answering. */
function runCli(args: string[]): Promise<string> {
  const cli = path.join(FRAMEWORK_DIR, 'node_modules', '@playwright', 'test', 'cli.js');
  if (!fs.existsSync(cli)) throw new Error('Playwright is missing. Run "npm install" in pw-ai-agents/');
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [cli, ...args], { cwd: FRAMEWORK_DIR, timeout: INSTALL_TIMEOUT_MS, stdio: ['ignore', 'pipe', 'pipe'] });
    let output = '';
    let errors = '';
    child.stdout.on('data', (data) => (output += data));
    child.stderr.on('data', (data) => (errors += data));
    child.on('error', reject);
    child.on('close', (code) =>
      code === 0 ? resolve(output) : reject(new Error(`Playwright could not do "${args.join(' ')}". Run "npx playwright install chromium" in pw-ai-agents/. ${errors.trim().split('\n').pop()}`))
    );
  });
}
