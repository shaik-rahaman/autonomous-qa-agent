import { randomUUID } from 'crypto';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { JobStore, StoredJob } from '../job-store';

let folder: string;
beforeEach(() => (folder = fs.mkdtempSync(path.join(os.tmpdir(), 'jobs-'))));
afterEach(() => fs.rmSync(folder, { recursive: true, force: true }));

const job = (createdAt: string, changes: Partial<StoredJob> = {}): StoredJob => ({
  id: randomUUID(), type: 'execute', actor: 'local', createdAt, status: 'completed', environment: 'STAGE', items: [{ key: 'GEN-1', status: 'passed' }], ...changes,
});

it('reads finished jobs back after a restart, newest first', () => {
  const store = new JobStore(folder);
  const [older, newer] = [job('2027-01-01T10:00:00Z'), job('2027-01-02T10:00:00Z')];
  store.save(newer);
  store.save(older);
  expect(new JobStore(folder).list()).toEqual([newer, older]);
});

it('closes what was unfinished when the backend stopped, and keeps the rest', () => {
  const unfinished = job('2027-01-01T10:00:00Z', {
    status: 'running',
    items: [{ key: 'GEN-1', status: 'passed' }, { key: 'GEN-2', status: 'running' }, { key: 'GEN-3', status: 'queued' }],
  });
  new JobStore(folder).save(unfinished);
  new JobStore(folder).list();
  const read = new JobStore(folder).get(unfinished.id)!;
  expect(read.status).toBe('interrupted');
  expect(read.finishedAt).toBeTruthy();
  expect(read.items.map((item) => item.status)).toEqual(['passed', 'cancelled', 'cancelled']);
  expect(read.items[1].error).toMatch(/while this was running/);
});

it('does not write scripts to the history', () => {
  const stored = job('2027-01-01T10:00:00Z', { items: [{ key: 'GEN-1', status: 'generated', result: { fileName: 'f', code: 'SCRIPT', gherkin: 'FEATURE' } } as any] });
  new JobStore(folder).save(stored);
  const text = fs.readFileSync(path.join(folder, `${stored.id}.json`), 'utf-8');
  expect(text).toContain('"fileName"');
  expect(text).not.toMatch(/SCRIPT|FEATURE/);
});

it('skips a damaged file and keeps the newest 200 jobs', () => {
  fs.writeFileSync(path.join(folder, `${randomUUID()}.json`), '{"id":');
  const store = new JobStore(folder);
  for (let i = 0; i < 202; i++) store.save(job(new Date(i * 1000).toISOString()));
  const kept = new JobStore(folder).list();
  expect(kept).toHaveLength(200);
  expect(kept[199].createdAt).toBe(new Date(2000).toISOString());
});
