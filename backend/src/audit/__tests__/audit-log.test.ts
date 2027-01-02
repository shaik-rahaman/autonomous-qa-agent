import { randomUUID } from 'crypto';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { ReviewService } from '../../review/review.service';
import { JobStore } from '../../store/job-store';
import { ReviewStore } from '../../store/review-store';
import { loadKey, Sealer } from '../../store/seal';
import { AuditLog } from '../audit-log';

let folder: string;
beforeEach(() => (folder = fs.mkdtempSync(path.join(os.tmpdir(), 'audit-'))));
afterEach(() => {
  jest.restoreAllMocks();
  fs.rmSync(folder, { recursive: true, force: true });
});

describe('the activity log', () => {
  const file = () => path.join(folder, 'activity.jsonl');
  const open = () => new AuditLog(new Sealer(loadKey(folder), 'audit'), folder);
  const lines = () => fs.readFileSync(file(), 'utf-8').trim().split('\n');
  const write = (list: string[]) => fs.writeFileSync(file(), list.map((line) => `${line}\n`).join(''));
  beforeEach(() => ['a', 'b', 'c'].forEach((actor) => open().add({ actor, action: 'run-tests' })));

  it('survives a restart, newest first', () => {
    const { entries, total, problem } = open().read(2);
    expect({ actors: entries.map(({ actor }) => actor), total, problem }).toEqual({ actors: ['c', 'b'], total: 3, problem: undefined });
    expect(fs.statSync(file()).mode & 0o777).toBe(0o600);
  });

  it.each<[string, () => void]>([
    ['a changed entry', () => write(lines().map((line) => line.replace('"actor":"b"', '"actor":"x"')))],
    ['a removed entry', () => write(lines().filter((_, i) => i !== 1))],
    ['removed newest entries', () => write(lines().slice(0, 1))],
    ['exchanged entries', () => write([lines()[1], lines()[0], lines()[2]])],
    ['an added entry', () => write([...lines(), JSON.stringify({ number: 4, at: 'x', actor: 'x', action: 'y', previous: '', seal: 'z' })])],
    ['an entry cut off', () => fs.writeFileSync(file(), fs.readFileSync(file(), 'utf-8').slice(0, -20))],
    ['a missing log', () => fs.rmSync(file())],
    ['removed entries without their count', () => (write(lines().slice(0, 1)), fs.rmSync(path.join(folder, 'count.json')))],
  ])('reports %s, and keeps recording', (_name, change) => {
    change();
    expect(open().read(10).problem).toBeTruthy();
    open().add({ actor: 'd', action: 'run-tests' });
    expect(open().read(1).entries[0].actor).toBe('d');
    expect(open().read(10).problem).toBeTruthy();
  });
});

describe('records on disk', () => {
  const sealer = (kind: string) => new Sealer(loadKey(path.join(folder, 'keys')), kind);
  const change = (from: string, to: string) => {
    const name = fs.readdirSync(folder).find((file) => file.endsWith('.json'))!;
    const text = fs.readFileSync(path.join(folder, name), 'utf-8');
    expect(text).toContain(from);
    fs.writeFileSync(path.join(folder, name), text.replace(from, to));
  };
  const review = { fileName: 'ZZ.spec.ts', originalRunId: 'r1', healedRunId: 'r2', failure: 'f', originalSelector: '#a', newSelector: '#b', originalCode: 'a', healedCode: 'b' };

  it('a review that was edited cannot be decided on, and stays marked', () => {
    const open = () => new ReviewService(new ReviewStore(folder, sealer('review')));
    const { id } = open().create(review);
    expect(open().find(id)!.unverified).toBeUndefined();
    change('"healedCode": "b"', '"healedCode": "evil"');
    const service = open();
    expect(service.find(id)!.unverified).toBe(true);
    expect(() => service.approve(id, 'rita')).toThrow(/changed outside the app/);
    expect(() => service.reject(id, 'rita', 'no')).toThrow(/changed outside the app/);
    service.create(review);
    expect(open().find(id)).toMatchObject({ status: 'pending', unverified: true });
  });

  it('a job that was edited or has no seal stays visible but marked, also after it is saved again', () => {
    const job = { id: randomUUID(), type: 'execute' as const, actor: 'paul', createdAt: 'x', status: 'running' as const, items: [{ key: 'GEN-1', status: 'running' }] };
    new JobStore(folder, sealer('job')).save({ ...job, code: 'left out' } as never);
    expect(new JobStore(folder, sealer('job')).get(job.id)!.unverified).toBeUndefined();
    change('"cancelled"', '"passed"');
    expect(new JobStore(folder, sealer('job')).get(job.id)).toMatchObject({ unverified: true });

    new JobStore(folder).save(job);
    // Closing the unfinished job saves it, which must not sign it
    new JobStore(folder, sealer('job')).list();
    expect(new JobStore(folder, sealer('job')).get(job.id)).toMatchObject({ status: 'interrupted', unverified: true });
  });

  it('a record of one kind is not accepted as another', () => {
    const text = '{"id":"1"}';
    expect(sealer('job').isValid(text, sealer('review').sign(text))).toBe(false);
  });

  it('keeps the same key, readable by the owner only, and refuses a damaged one', () => {
    const keys = path.join(folder, 'keys');
    expect(loadKey(keys).equals(loadKey(keys))).toBe(true);
    expect(fs.statSync(path.join(keys, 'record.key')).mode & 0o777).toBe(0o600);
    fs.writeFileSync(path.join(keys, 'record.key'), 'abc');
    expect(() => loadKey(keys)).toThrow(/damaged/);
  });
});
