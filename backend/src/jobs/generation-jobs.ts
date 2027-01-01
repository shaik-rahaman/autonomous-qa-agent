import { randomUUID } from 'crypto';
import { MCPClient } from '../mcp/client';
import { TestManagementProvider } from '../providers/test-management.provider';
import { DOMResponse } from '../types';
import { logger } from '../utils/logger';
import { GeneratedTestCase, generateTestCase } from './test-case-generator';

export interface GenerationItem {
  key: string;
  status: 'queued' | 'running' | 'generated' | 'failed' | 'cancelled';
  error?: string;
  result?: GeneratedTestCase;
}

export interface GenerationJob {
  id: string;
  url: string;
  createdAt: string;
  status: 'running' | 'completed' | 'cancelled';
  items: GenerationItem[];
}

const MAX_JOBS = 20;

/** Generates test cases one at a time, so one failure never stops the others. Jobs are kept in memory. */
export class GenerationJobs {
  private jobs = new Map<string, GenerationJob>();
  private queue: Promise<void> = Promise.resolve();

  constructor(private provider: TestManagementProvider) {}

  start(keys: string[], url: string): GenerationJob {
    const job: GenerationJob = {
      id: randomUUID(),
      url,
      createdAt: new Date().toISOString(),
      status: 'running',
      items: [...new Set(keys)].map((key) => ({ key, status: 'queued' })),
    };
    this.jobs.set(job.id, job);
    for (const old of [...this.jobs.values()].slice(0, -MAX_JOBS)) {
      if (old.status !== 'running') this.jobs.delete(old.id);
    }
    this.queue = this.queue.then(() => this.run(job));
    return job;
  }

  get(id: string): GenerationJob | undefined {
    return this.jobs.get(id);
  }

  /** Stops before the next test case. The one in progress is finished. */
  cancel(id: string): GenerationJob | undefined {
    const job = this.jobs.get(id);
    if (job?.status === 'running') {
      job.status = 'cancelled';
      for (const item of job.items) if (item.status === 'queued') item.status = 'cancelled';
    }
    return job;
  }

  private async run(job: GenerationJob): Promise<void> {
    let page: DOMResponse | undefined;
    for (const item of job.items) {
      if (item.status !== 'queued') continue;
      item.status = 'running';
      try {
        // Every test case of a job starts at the same URL, so its page is read once
        page = page || (await readPage(job.url));
        item.result = await generateTestCase(item.key, job.url, page, this.provider);
        item.status = 'generated';
      } catch (error) {
        item.error = describe(error);
        item.status = 'failed';
        logger.warn(`${item.key}: generation failed: ${item.error}`);
      }
    }
    if (job.status === 'running') job.status = 'completed';
  }
}

async function readPage(url: string): Promise<DOMResponse> {
  const browser = new MCPClient();
  try {
    return await browser.getDomJson(url);
  } catch (error) {
    const reason = error instanceof Error ? error.message.split('\n')[0] : String(error);
    throw new Error(`Could not read the page at ${url}, so no script was generated. ${reason}`);
  } finally {
    await browser.close();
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
