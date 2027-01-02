import { spawn } from 'child_process';
import { EventEmitter } from 'events';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { initializePlaywrightBrowsers } from '../browser-setup';

jest.mock('child_process', () => ({ ...jest.requireActual('child_process'), spawn: jest.fn() }));

let folder: string;
let calls: string[];
beforeEach(() => {
  folder = fs.mkdtempSync(path.join(os.tmpdir(), 'browsers-'));
  calls = [];
  const exists = fs.existsSync;
  jest.spyOn(fs, 'existsSync').mockImplementation((file) => String(file).endsWith('cli.js') || exists(file));
  (spawn as jest.Mock).mockImplementation((_node, [, ...args]: string[]) => {
    calls.push(args.join(' '));
    const child = Object.assign(new EventEmitter(), { stdout: new EventEmitter(), stderr: new EventEmitter() });
    setImmediate(() => {
      if (args.includes('--dry-run')) child.stdout.emit('data', ['one', 'two'].map((name) => `  Install location:    ${path.join(folder, name)}\n`).join(''));
      child.emit('close', 0);
    });
    return child;
  });
});
afterEach(() => {
  jest.restoreAllMocks();
  fs.rmSync(folder, { recursive: true, force: true });
});
const install = (name: string) => {
  fs.mkdirSync(path.join(folder, name));
  fs.writeFileSync(path.join(folder, name, 'INSTALLATION_COMPLETE'), '');
};

it('installs nothing when Chromium is there', async () => {
  ['one', 'two'].forEach(install);
  await initializePlaywrightBrowsers();
  expect(calls).toEqual(['install --dry-run chromium']);
});

it('installs only Chromium when a part is missing', async () => {
  install('one');
  await initializePlaywrightBrowsers();
  expect(calls).toEqual(['install --dry-run chromium', 'install chromium']);
});
