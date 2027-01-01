import { execFileSync, spawnSync } from 'child_process';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { findPasswordProblem, hashPassword, isPasswordCorrect } from '../password';
import { findRule } from '../permissions';
import { Sessions } from '../sessions';
import { SignInLimit } from '../sign-in-limit';
import { UserStore } from '../user-store';

// Hashing is slow on purpose, and slower on a busy computer
jest.setTimeout(30_000);

const PASSWORD = 'correct horse battery';
let folder: string;
beforeEach(() => (folder = fs.mkdtempSync(path.join(os.tmpdir(), 'users-'))));
afterEach(() => fs.rmSync(folder, { recursive: true, force: true }));

it('keeps passwords as salted hashes', async () => {
  const [one, two] = await Promise.all([hashPassword(PASSWORD), hashPassword(PASSWORD)]);
  expect(one).not.toBe(two);
  expect(one).not.toContain(PASSWORD);
  expect(await isPasswordCorrect(PASSWORD, one)).toBe(true);
  for (const wrong of ['', `${PASSWORD} `, undefined, { length: 20 }]) expect(await isPasswordCorrect(wrong, one)).toBe(false);
  expect(await isPasswordCorrect(PASSWORD, undefined)).toBe(false);
});

it.each([
  ['short', /at least 12/], ['x'.repeat(129), /at most 128/], ['my-name-is-maria', /contain the username/], ['aaaaaaaaaaaaaa', /5 different/], [undefined, /at least 12/], [PASSWORD, undefined],
])('judges the password %s', (password, problem) => {
  const found = findPasswordProblem(password, 'maria');
  if (problem) expect(found).toMatch(problem);
  else expect(found).toBeUndefined();
});

describe('accounts', () => {
  const add = (store: UserStore, username: string, role = 'administrator') => store.create({ username, name: 'A Name', role, password: PASSWORD });

  it('are kept in a file only the owner can read, without the password', async () => {
    await add(new UserStore(folder), ' Maria ');
    const file = path.join(folder, 'users.json');
    expect(fs.statSync(file).mode & 0o777).toBe(0o600);
    expect(fs.readFileSync(file, 'utf-8')).not.toContain(PASSWORD);
    expect(new UserStore(folder).findByUsername('MARIA')).toMatchObject({ username: 'maria', isActive: true, mustChangePassword: true });
  });

  it.each(['local', 'system', 'unknown', 'a@b.test', 'a', '../x', 'x'.repeat(41)])('refuse the username %s', async (username) => {
    await expect(add(new UserStore(), username)).rejects.toThrow(/username/);
  });

  it('refuse a taken username, even when both are added at once', async () => {
    const store = new UserStore(folder);
    const results = await Promise.allSettled([add(store, 'maria'), add(store, 'Maria')]);
    expect(results.map(({ status }) => status).sort()).toEqual(['fulfilled', 'rejected']);
    expect(store.list()).toHaveLength(1);
  });

  it('always leave one active administrator', async () => {
    const store = new UserStore();
    const admin = await add(store, 'maria');
    await expect(store.change(admin.id, { isActive: false })).rejects.toThrow(/At least one active administrator/);
    await expect(store.change(admin.id, { role: 'reviewer' })).rejects.toThrow(/At least one active administrator/);
    await add(store, 'paul');
    expect((await store.change(admin.id, { role: 'reviewer' })).role).toBe('reviewer');
    await expect(store.change(admin.id, { role: 'owner' })).rejects.toThrow(/role must be/);
    await expect(store.change('nobody', { name: 'x' })).rejects.toThrow(/not found/);
  });
});

it('sessions end after 2 hours without use, after 12 hours, and when asked', () => {
  const HOUR = 60 * 60 * 1000;
  let now = 0;
  const sessions = new Sessions(() => now);
  const idle = sessions.start('u');
  const used = sessions.start('u');
  for (let hour = 1; hour <= 12; hour++) {
    now = hour * HOUR;
    expect(sessions.find(used)).toBe('u');
  }
  expect(sessions.find(idle)).toBeUndefined();
  now += 1;
  expect(sessions.find(used)).toBeUndefined();

  const [one, two, other] = [sessions.start('u'), sessions.start('u'), sessions.start('v')];
  sessions.end(one);
  expect(sessions.find(one)).toBeUndefined();
  sessions.endAllOf('u');
  expect([sessions.find(two), sessions.find(other)]).toEqual([undefined, 'v']);
  expect(sessions.find('made-up')).toBeUndefined();
});

it('failed sign-ins are limited by username and by address', () => {
  let now = 0;
  const limit = new SignInLimit(() => now);
  for (let i = 0; i < 5; i++) limit.count('maria', '1.1.1.1');
  expect(limit.getWait('maria', '2.2.2.2')).toBe(900);
  expect(limit.getWait('paul', '1.1.1.1')).toBe(0);
  for (let i = 0; i < 25; i++) limit.count(`guess-${i}`, '1.1.1.1');
  expect(limit.getWait('paul', '1.1.1.1')).toBeGreaterThan(0);
  now = 15 * 60 * 1000;
  expect(limit.getWait('maria', '1.1.1.1')).toBe(0);

  limit.count('maria', '3.3.3.3');
  limit.clear('maria', '3.3.3.3');
  for (let i = 0; i < 4; i++) limit.count('maria', '3.3.3.3');
  expect(limit.getWait('maria', '3.3.3.3')).toBe(0);
});

it('a request that is not listed can be read, but only an administrator can send it', () => {
  expect(findRule('GET', '/anything')).toMatchObject({ permission: 'view', isListed: false });
  expect(findRule('DELETE', '/anything')).toMatchObject({ permission: 'administer', isListed: false });
  // Express matches these as well
  expect(findRule('POST', '/Jobs/Execute/')).toMatchObject({ permission: 'run-tests' });
  expect(findRule('HEAD', '/debug/env')).toMatchObject({ permission: 'administer' });
});

it('Git ignores accounts, keys and the activity log', () => {
  const data = path.resolve(__dirname, '../../../data');
  for (const file of ['users/users.json', 'keys/record.key', 'audit/activity.jsonl', 'audit/count.json']) {
    expect(spawnSync('git', ['check-ignore', '-q', path.join(data, file)], { cwd: __dirname }).status).toBe(0);
  }
  expect(execFileSync('git', ['ls-files', path.join(data, 'users'), path.join(data, 'keys')], { cwd: __dirname, encoding: 'utf-8' })).toBe('');
});
