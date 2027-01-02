import fs from 'fs';
import os from 'os';
import path from 'path';
import { spawnSync } from 'child_process';

// Runs the real command, with its data folder replaced
const run = (folder: string, answers: string[]) =>
  spawnSync(process.execPath, ['-e', `
    require('ts-node').register({ transpileOnly: true });
    const routes = require('./src/utils/repo-utils');
    const real = routes.resolveRepoRootFrom;
    Object.defineProperty(routes, 'resolveRepoRootFrom', { value: () => ${JSON.stringify(folder)} });
    require('./src/create-admin.ts');
  `], { cwd: path.resolve(__dirname, '../..'), input: answers.join('\n') + '\n', encoding: 'utf-8', env: { ...process.env, GROQ_API_KEY: 'x' } });

it('creates an administrator and resets a forgotten password, without showing it', () => {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'admin-'));
  const users = () => JSON.parse(fs.readFileSync(path.join(folder, 'backend/data/users/users.json'), 'utf-8'));
  try {
    const first = run(folder, ['Maria', 'Maria M', 'correct horse battery', 'correct horse battery']);
    expect([first.status, first.stderr]).toEqual([0, '']);
    expect(users()).toEqual([expect.objectContaining({ username: 'maria', role: 'administrator', mustChangePassword: false })]);
    expect(first.stdout).not.toContain('correct horse');

    const { passwordHash } = users()[0];
    expect(run(folder, ['maria', 'a different secret', 'a different secret']).status).toBe(0);
    expect(users()).toHaveLength(1);
    expect(users()[0].passwordHash).not.toBe(passwordHash);

    const wrong = run(folder, ['paul', 'Paul', 'correct horse battery', 'something else 1']);
    expect([wrong.status, wrong.stderr]).toEqual([1, expect.stringContaining('The passwords differ')]);
    expect(users()).toHaveLength(1);
  } finally {
    fs.rmSync(folder, { recursive: true, force: true });
  }
}, 60_000);
