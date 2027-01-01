import { execFileSync, spawnSync } from 'child_process';
import { parse } from 'dotenv';
import fs from 'fs';
import path from 'path';
import { getEnvironment } from '../environments';
import { takeGitHubSettings } from '../github';

const BACKEND = path.resolve(__dirname, '../../..');
const text = fs.readFileSync(path.join(BACKEND, '.env.example'), 'utf-8');
const example = parse(text);

it('lists every setting a person must fill in, without values', () => {
  const toFillIn = ['GROQ_API_KEY', 'JIRA_URL', 'JIRA_USERNAME', 'JIRA_API_TOKEN', 'GITHUB_TOKEN', ...['STAGE', 'UAT'].flatMap((name) => [`${name}_BASE_URL`, `${name}_TEST_DATA_USERNAME`, `${name}_TEST_DATA_PASSWORD`])];
  for (const name of toFillIn) expect([name, example[name]]).toEqual([name, '']);
});

it('a copy that is not filled in says what is missing', () => {
  const before = process.env;
  process.env = { ...example };
  try {
    for (const name of ['STAGE', 'UAT'] as const) expect(getEnvironment(name)).toEqual({ name, problem: expect.stringContaining(`Set ${name}_BASE_URL`) });
    expect(takeGitHubSettings()).toEqual({ repository: expect.any(String), problem: expect.stringContaining('Set GITHUB_TOKEN') });
  } finally {
    process.env = before;
  }
});

it('Git ignores .env, but not the example', () => {
  const isIgnored = (file: string) => spawnSync('git', ['check-ignore', '-q', file], { cwd: BACKEND }).status === 0;
  expect([isIgnored('.env'), isIgnored('.env.local'), isIgnored('.env.example')]).toEqual([true, true, false]);
  expect(execFileSync('git', ['ls-files', '.env'], { cwd: BACKEND, encoding: 'utf-8' })).toBe('');
});
