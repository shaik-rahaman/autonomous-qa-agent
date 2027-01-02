import { randomUUID } from 'crypto';
import { TestManagementProvider } from '../providers/test-management.provider';
import { Environment, getTestData } from '../config/environments';
import { JobStore, StoredJob } from '../store/job-store';
import { logger } from '../utils/logger';
import { PageExplorer } from './page-explorer';
import { GeneratedTestCase, generateTestCase } from './test-case-generator';

export interface GenerationItem {
  key: string;
  status: 'queued' | 'running' | 'generated' | 'failed' | 'cancelled';
  startedAt?: string;
  finishedAt?: string;
  error?: string;
  result?: GeneratedTestCase;
}

export interface GenerationJob extends StoredJob {
  type: 'generate';
  url: string;
  items: GenerationItem[];
}

const now = () => new Date().toISOString();

/** Generates test cases one at a time, so one failure never stops the others. */
export class GenerationJobs {
  private queue: Promise<void> = Promise.resolve();

  constructor(
    private provider: TestManagementProvider,
    private store = new JobStore()
  ) {}

  start(actor: string, keys: string[], url: string, environment?: Environment): GenerationJob {
    const job: GenerationJob = {
      id: randomUUID(),
      type: 'generate',
      actor,
      url,
      environment: environment?.name,
      createdAt: now(),
      status: 'running',
      items: [...new Set(keys)].map((key) => ({ key, status: 'queued' })),
    };
    this.store.save(job);
    this.queue = this.queue.then(() => this.run(job, environment));
    return job;
  }

  /** Stops before the next test case. The one in progress is finished. */
  cancel(job: GenerationJob): void {
    if (job.status !== 'running') return;
    job.status = 'cancelled';
    for (const item of job.items) if (item.status === 'queued') item.status = 'cancelled';
    this.store.save(job);
  }

  private async run(job: GenerationJob, environment?: Environment): Promise<void> {
    // Every test case of a job starts at the same URL, so its pages are read once
    const explorer = new PageExplorer(job.url, environment);
    for (const item of job.items) {
      if (item.status !== 'queued') continue;
      item.status = 'running';
      item.startedAt = now();
      this.store.save(job);
      try {
        const page = await explorer.readStart().catch((error) => {
          const reason = error instanceof Error ? error.message.split('\n')[0] : String(error);
          throw new Error(`Could not read the page at ${job.url}, so no script was generated. ${reason}`);
        });
        item.result = await generateTestCase(item.key, job.url, page, this.provider, environment?.baseUrl, (steps) => explorer.readLater(steps), getTestData(environment?.name));
        item.status = 'generated';
      } catch (error) {
        item.error = describe(error);
        item.status = 'failed';
        logger.warn(`${item.key}: generation failed: ${item.error}`);
      }
      item.finishedAt = now();
      this.store.save(job);
    }
    await explorer.close().catch(() => undefined);
    if (job.status === 'running') job.status = 'completed';
    job.finishedAt = now();
    this.store.save(job);
  }
}

function describe(error: unknown): string {
  const status = (error as { status?: number })?.status;
  // Groq's own messages contain account details
  if (error instanceof Error && 'headers' in error) {
    if (status === 429) return 'The LLM rate limit was reached. Wait a while, then retry';
    if (status === 401) return 'The LLM rejected the API key. Check GROQ_API_KEY in backend/.env';
    return `The LLM request failed${status ? ` (${status})` : ''}`;
  }
  return error instanceof Error ? error.message : String(error);
}
