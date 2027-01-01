/**
 * Keeps jobs on disk, one JSON file each, so that history survives a restart.
 * Test data values and scripts are never written here.
 */
import fs from 'fs';
import path from 'path';
import { logger } from '../utils/logger';

export interface StoredJob {
  id: string;
  type: 'generate' | 'execute';
  /** Who started it. A fixed local user until there are accounts */
  actor: string;
  createdAt: string;
  finishedAt?: string;
  /** "interrupted" means that the backend stopped before the job finished */
  status: 'running' | 'completed' | 'cancelled' | 'interrupted';
  environment?: string;
  items: { key: string; status: string; error?: string; finishedAt?: string }[];
}

export const LOCAL_ACTOR = 'local';
const MAX_JOBS = 200;
const JOB_FILE = /^[0-9a-f-]{36}\.json$/;

export class JobStore {
  private jobs?: Map<string, StoredJob>;

  /** Without a folder, jobs are kept in memory only. */
  constructor(private folder?: string) {}

  save(job: StoredJob): void {
    const jobs = this.load();
    jobs.set(job.id, job);
    if (this.folder) {
      try {
        // Written beside the old file and then renamed, so a crash cannot leave half a file
        const file = this.fileOf(job.id);
        fs.writeFileSync(`${file}.tmp`, JSON.stringify(job, withoutScripts, 1), { mode: 0o600 });
        fs.renameSync(`${file}.tmp`, file);
      } catch (error) {
        logger.error(`Job ${job.id} could not be saved to the history`, error instanceof Error ? error.message : error);
      }
    }
    this.removeOld(jobs);
  }

  get(id: string): StoredJob | undefined {
    return this.load().get(id);
  }

  /** Newest first */
  list(): StoredJob[] {
    return [...this.load().values()].reverse();
  }

  private fileOf(id: string): string {
    return path.join(this.folder!, `${id}.json`);
  }

  /** Reads the history once, on first use, and closes what an earlier backend left unfinished. */
  private load(): Map<string, StoredJob> {
    if (this.jobs) return this.jobs;
    const found: StoredJob[] = [];
    if (this.folder) {
      fs.mkdirSync(this.folder, { recursive: true });
      for (const name of fs.readdirSync(this.folder).filter((file) => JOB_FILE.test(file))) {
        try {
          const job = JSON.parse(fs.readFileSync(path.join(this.folder, name), 'utf-8')) as StoredJob;
          if (!Array.isArray(job.items) || `${job.id}.json` !== name) throw new Error('unexpected content');
          found.push(job);
        } catch (error) {
          logger.warn(`Job history file ${name} could not be read and was skipped`, error instanceof Error ? error.message : error);
        }
      }
    }
    found.sort((a, b) => a.createdAt.localeCompare(b.createdAt));
    this.jobs = new Map(found.map((job) => [job.id, job]));
    found.filter(isUnfinished).forEach((job) => this.save(interrupt(job)));
    return this.jobs;
  }

  private removeOld(jobs: Map<string, StoredJob>): void {
    for (const job of [...jobs.values()].slice(0, -MAX_JOBS)) {
      if (isUnfinished(job)) continue;
      jobs.delete(job.id);
      if (this.folder) fs.rmSync(this.fileOf(job.id), { force: true });
    }
  }
}

/** Scripts are read from their own files. */
const withoutScripts = (key: string, value: unknown) => (key === 'code' || key === 'gherkin' ? undefined : value);

const isOpen = (status: string) => status === 'queued' || status === 'running';
const isUnfinished = (job: StoredJob) => job.status === 'running' || job.items.some((item) => isOpen(item.status));

function interrupt(job: StoredJob): StoredJob {
  const now = new Date().toISOString();
  for (const item of job.items.filter((candidate) => isOpen(candidate.status))) {
    item.error = item.status === 'running' ? 'The backend stopped while this was running' : 'The backend stopped before this started';
    item.status = 'cancelled';
    item.finishedAt = now;
  }
  if (job.status === 'running') job.status = 'interrupted';
  job.finishedAt = job.finishedAt || now;
  return job;
}
