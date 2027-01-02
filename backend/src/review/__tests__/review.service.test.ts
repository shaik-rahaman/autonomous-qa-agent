import { execFileSync } from 'child_process';
import { createHash } from 'crypto';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { ReviewStore } from '../../store/review-store';
import { FileManager } from '../../utils/file-manager';
import { resolvePwAiAgentsGeneratedDir } from '../../utils/repo-utils';
import { ReviewService } from '../review.service';

const scripts = path.join(resolvePwAiAgentsGeneratedDir(path.join(__dirname, '..')), 'scripts');
const fileName = `ZZREV-${process.pid}.spec.ts`;
const script = path.join(scripts, fileName);
const ORIGINAL = 'await page.locator("#a").click(); // edited by hand\n';
const HEALED = 'await page.locator("#b").click(); // edited by hand\n';
const sum = (text: string) => createHash('sha256').update(text).digest('hex');
const own = () => fs.readdirSync(scripts).filter((name) => name.startsWith(fileName));
const input = { fileName, issueKey: 'ZZREV-1', jobId: 'j', environment: 'STAGE', originalRunId: 'r1', healedRunId: 'r2', failure: 'f', originalSelector: '#a', newSelector: '#b', originalCode: ORIGINAL, healedCode: HEALED };

let folder: string;
let service: ReviewService;
const restart = () => new ReviewService(new ReviewStore(folder));
const saved = () => fs.readFileSync(script, 'utf-8');
const actions = (id: string, from = service) => from.find(id)!.history.map(({ actor, action }) => `${actor} ${action}`);

beforeEach(() => {
  folder = fs.mkdtempSync(path.join(os.tmpdir(), 'reviews-'));
  service = restart();
  fs.writeFileSync(script, ORIGINAL);
});
afterEach(() => {
  jest.restoreAllMocks();
  own().forEach((name) => fs.rmSync(path.join(scripts, name)));
  fs.rmSync(folder, { recursive: true, force: true });
});

it('changes nothing until a person approves', () => {
  const review = service.create(input);
  expect(review.status).toBe('pending');
  expect(saved()).toBe(ORIGINAL);
  expect(own()).toEqual([fileName]);
});

it('replaces the script after approval, keeps a backup and records everything', () => {
  const { id } = service.create(input);
  service.approve(id, 'rita', ' same field ');
  expect(saved()).toBe(HEALED);

  const review = restart().find(id)!;
  expect(review.status).toBe('approved');
  expect(review.history).toEqual([
    { at: expect.any(String), actor: 'system', action: 'created' },
    { at: expect.any(String), actor: 'rita', action: 'approved', comment: 'same field' },
    { at: expect.any(String), actor: 'system', action: 'applied', before: sum(ORIGINAL), after: sum(HEALED), backup: expect.stringMatching(/\.bak$/) },
  ]);
  expect(fs.readFileSync(path.join(scripts, review.history[2].backup!), 'utf-8')).toBe(ORIGINAL);
  expect(own()).toHaveLength(2);
});

it('makes backups and healed copies that Git ignores', () => {
  const { id } = service.create(input);
  const { backup } = service.approve(id, 'rita').history[2];
  for (const name of [backup!, `temp-healed-exec-1-a-${fileName}`]) {
    // Fails when the file is not ignored
    expect(execFileSync('git', ['check-ignore', path.join(scripts, name)], { encoding: 'utf-8' })).toContain(name);
  }
});

it('leaves the script alone when rejected, and needs a reason', () => {
  const { id } = service.create(input);
  expect(() => service.reject(id, 'rita', '  ')).toThrow(/Say why/);
  expect(service.find(id)!.status).toBe('pending');
  service.reject(id, 'rita', 'wrong button');
  expect(restart().find(id)).toMatchObject({ status: 'rejected', history: [{}, { actor: 'rita', action: 'rejected', comment: 'wrong button' }] });
  expect(saved()).toBe(ORIGINAL);
  expect(own()).toEqual([fileName]);
});

it('accepts one decision only', () => {
  const { id } = service.create(input);
  service.reject(id, 'rita', 'no');
  expect(() => service.approve(id, 'rita')).toThrow(/already rejected/);
  expect(() => service.approve('unknown', 'rita')).toThrow(/not found/);
  expect(saved()).toBe(ORIGINAL);
});

it.each([['edited', () => fs.writeFileSync(script, `${ORIGINAL}// my later edit\n`)], ['deleted', () => fs.rmSync(script)]])(
  'refuses approval when the script was %s after the run',
  (_name, change) => {
    const { id } = service.create(input);
    change();
    const files = own().map((name) => fs.readFileSync(path.join(scripts, name), 'utf-8'));
    expect(() => service.approve(id, 'rita')).toThrow(/changed after this run|no longer exists/);
    expect(own().map((name) => fs.readFileSync(path.join(scripts, name), 'utf-8'))).toEqual(files);
    expect(actions(id)).toEqual(['system created']);
    service.reject(id, 'rita', 'outdated');
  }
);

it('keeps only the newest healed copy of a script open', () => {
  const first = service.create(input);
  const other = service.create({ ...input, fileName: 'other.spec.ts' });
  const second = service.create(input);
  expect(service.find(first.id)!.status).toBe('superseded');
  expect(service.list('pending').map(({ id }) => id).sort()).toEqual([other.id, second.id].sort());
  expect(() => service.approve(first.id, 'rita')).toThrow(/already superseded/);
});

it('does not touch the script when the decision cannot be recorded', () => {
  const store = new ReviewStore(folder);
  service = new ReviewService(store);
  const { id } = service.create(input);
  jest.spyOn(store, 'save').mockImplementation(() => {
    throw new Error('disk full');
  });
  expect(() => service.approve(id, 'rita')).toThrow('disk full');
  expect(saved()).toBe(ORIGINAL);
  expect(service.find(id)!.status).toBe('pending');
});

it('opens the review again when the script cannot be replaced', () => {
  const { id } = service.create(input);
  jest.spyOn(FileManager, 'replaceScript').mockImplementation(() => {
    throw new Error('read-only');
  });
  expect(() => service.approve(id, 'rita')).toThrow(/was not changed: read-only/);
  expect(service.find(id)!.status).toBe('pending');
  expect(actions(id)).toEqual(['system created', 'rita approved', 'system not-applied']);
});

it.each([[HEALED, 'approved', 'applied'], [ORIGINAL, 'pending', 'not-applied']])('settles an approval cut off by a crash (script %j: %s)', (content, status, action) => {
  const review = service.create(input);
  new ReviewStore(folder).save({ ...review, status: 'approved', history: [...review.history, { at: 'x', actor: 'rita', action: 'approved' }] });
  fs.writeFileSync(script, content);
  const after = restart();
  expect(after.find(review.id)!.status).toBe(status);
  expect(actions(review.id, after).pop()).toBe(`system ${action}`);
});

it('makes a later generation back up the approved script instead of silently replacing it', () => {
  const key = fileName.replace('.spec.ts', '');
  const { code } = FileManager.saveCheckedTest(key, ORIGINAL, 'Feature: x');
  // Both backups get the same time
  jest.spyOn(Date.prototype, 'toISOString').mockReturnValue('2027-01-01T00:00:00.000Z');
  try {
    const { id } = service.create({ ...input, originalCode: code, healedCode: code.replace('#a', '#b') });
    service.approve(id, 'rita');
    const { backups } = FileManager.saveCheckedTest(key, ORIGINAL, 'Feature: x');
    expect(backups).toHaveLength(1);
    expect(fs.readFileSync(path.join(scripts, backups[0]), 'utf-8')).toContain('#b');
  } finally {
    jest.restoreAllMocks();
    fs.rmSync(path.join(scripts, '..', 'gherkin', `${key}.feature`));
  }
});
