import { createHash, randomUUID } from 'crypto';
import fs from 'fs';
import { Environment, EnvironmentName, getRunVariables, getTestData, redactTestData, toRelativeUrl } from '../config/environments';
import { Failure } from '../execution/failure-classifier';
import { readRunReport } from '../execution/run-artifacts';
import { inspectSpec } from '../execution/spec-inspector';
import { LangChainOrchestrationResult, runWithLangChain } from '../orchestrator/langchain.orchestrator';
import { ReviewService } from '../review/review.service';
import { scriptExecutor } from '../services/script-executor';
import { JobStore, LOCAL_ACTOR, StoredJob } from '../store/job-store';
import { FileManager } from '../utils/file-manager';
import { logger } from '../utils/logger';

/** One run of a script. Its report is found by runId. */
export interface RunRecord {
  runId: string;
  status: 'passed' | 'failed';
  failure?: Pick<Failure, 'category' | 'message'>;
}

export interface ExecutionItem {
  key: string;
  status: 'queued' | 'running' | 'passed' | 'failed' | 'cancelled';
  summary?: string;
  fileName?: string;
  startedAt?: string;
  finishedAt?: string;
  /** Fingerprint of the saved script that was run. Unset when it changed during the run */
  scriptHash?: string;
  /** Why nothing was run */
  error?: string;
  /** The run of the script as saved */
  original?: RunRecord;
  /** The run of a copy with one locator changed. The saved script is never changed */
  healed?: RunRecord & { originalSelector: string; newSelector: string };
  /** Review of the healed copy. The status of this item says how the run went, never whether a person approved it */
  reviewId?: string;
}

export interface ExecutionJob extends StoredJob {
  type: 'execute';
  environment: EnvironmentName;
  baseUrl: string;
  items: ExecutionItem[];
}

export const hashScript = (code: string) => createHash('sha256').update(code).digest('hex');
const now = () => new Date().toISOString();

/** Runs scripts one at a time, so one failure never stops the others. */
export class ExecutionJobs {
  private queue: Promise<void> = Promise.resolve();
  private controllers = new Map<string, AbortController>();

  constructor(
    private store = new JobStore(),
    private reviews = new ReviewService()
  ) {}

  start(keys: string[], environment: Environment): ExecutionJob {
    if (!environment.baseUrl) throw new Error(environment.problem);
    const job: ExecutionJob = {
      id: randomUUID(),
      type: 'execute',
      actor: LOCAL_ACTOR,
      environment: environment.name,
      baseUrl: environment.baseUrl,
      createdAt: now(),
      status: 'running',
      items: [...new Set(keys)].map((key) => ({ key, status: 'queued' })),
    };
    this.controllers.set(job.id, new AbortController());
    this.store.save(job);
    this.queue = this.queue.then(() => this.run(job, environment));
    return job;
  }

  /** Stops the test in progress and skips the rest. */
  cancel(job: ExecutionJob): void {
    if (job.status !== 'running') return;
    job.status = 'cancelled';
    for (const item of job.items) if (item.status === 'queued') item.status = 'cancelled';
    this.store.save(job);
    this.controllers.get(job.id)?.abort();
  }

  private async run(job: ExecutionJob, environment: Environment): Promise<void> {
    const { signal } = this.controllers.get(job.id)!;
    for (const item of job.items) {
      if (item.status !== 'queued') continue;
      item.status = 'running';
      item.startedAt = now();
      this.store.save(job);
      const data = getTestData(environment.name);
      let result: LangChainOrchestrationResult | undefined;
      try {
        result = await runItem(item, environment, signal);
      } catch (error) {
        item.status = signal.aborted ? 'cancelled' : 'failed';
        item.error = error instanceof Error ? error.message : String(error);
        logger.warn(`${item.key}: ${redactTestData(item.error, data)}`);
      }
      redactItem(item, data);
      if (result && item.healed?.status === 'passed') this.requestReview(job, item, result);
      item.finishedAt = now();
      this.store.save(job);
    }
    if (job.status === 'running') job.status = 'completed';
    job.finishedAt = now();
    this.store.save(job);
    this.controllers.delete(job.id);
  }

  private requestReview(job: ExecutionJob, item: ExecutionItem, { original }: LangChainOrchestrationResult): void {
    try {
      if (!original?.copy) throw new Error('the healed copy was not kept');
      item.reviewId = this.reviews.create({
        fileName: item.fileName!,
        issueKey: item.key,
        jobId: job.id,
        environment: job.environment,
        originalRunId: original.id,
        healedRunId: item.healed!.runId,
        failure: item.original?.failure?.message || '',
        originalSelector: original.originalSelector,
        newSelector: original.newSelector,
        originalCode: original.copy.originalCode,
        healedCode: original.copy.healedCode,
      }).id;
    } catch (error) {
      item.error = `The healed copy could not be put up for review: ${error instanceof Error ? error.message : error}`;
      logger.error(`${item.key}: ${item.error}`);
    }
  }
}

async function runItem(item: ExecutionItem, environment: Environment, signal: AbortSignal): Promise<LangChainOrchestrationResult> {
  const fileName = `${item.key}.spec.ts`;
  const { code, startUrl } = checkSpec(item, fileName, environment);
  item.fileName = fileName;
  item.scriptHash = hashScript(code);

  const result = await runWithLangChain({
    testFile: fileName,
    targetUrl: startUrl,
    variables: getRunVariables(environment),
    signal,
  });
  // The result says nothing about a version that was saved while the test ran
  if (FileManager.readScript(fileName) !== code) delete item.scriptHash;
  const passed = result.status === 'passed';
  if (signal.aborted && !passed) {
    item.status = 'cancelled';
    return result;
  }

  // The report says what really ran, whatever file was asked for
  const { specs } = readRunReport(result.id);
  if (passed && (specs.length === 0 || specs.some((spec) => !spec.title.startsWith(`${item.key}:`)))) {
    throw new Error(`The report does not show that ${item.key} was run, so its result was not accepted`);
  }

  const run: RunRecord = {
    runId: result.id,
    status: passed ? 'passed' : 'failed',
    failure: passed ? undefined : toRecord(result.failure, result.errors),
  };
  if (result.original) {
    const { id, failure, originalSelector, newSelector } = result.original;
    item.original = { runId: id, status: 'failed', failure: toRecord(failure, []) };
    item.healed = { ...run, originalSelector, newSelector };
  } else {
    item.original = run;
  }
  item.status = run.status;
  return result;
}

/** Refuses a script that is missing, belongs to another test case or would leave the environment. Returns it with its start address. */
function checkSpec(item: ExecutionItem, fileName: string, { name, baseUrl }: Environment): { code: string; startUrl: string } {
  let code: string;
  try {
    code = fs.readFileSync(scriptExecutor.resolveGeneratedTestPath(fileName), 'utf-8');
  } catch {
    throw new Error(`No script has been generated for ${item.key}`);
  }

  const { titles, urls, hasUnknownUrl, testData } = inspectSpec(code);
  const other = titles.find((title) => !title.startsWith(`${item.key}:`));
  if (titles.length === 0) throw new Error(`${fileName} contains no test`);
  if (other !== undefined) throw new Error(`${fileName} contains a test that is not for ${item.key}: "${other}"`);
  item.summary = titles[0].slice(item.key.length + 1).trim();

  if (hasUnknownUrl) throw new Error(`${fileName} opens an address that cannot be checked. Write it as text, such as "./login"`);
  const outside = urls.find((url) => /^[a-z][a-z0-9+.-]*:|^\/\//i.test(url) && toRelativeUrl(url, baseUrl!) === undefined);
  if (outside) throw new Error(`The script uses ${outside}, which is not in ${name}. Generate it again with an environment selected`);

  const available = getTestData(name);
  const missing = [...new Set(testData)].filter((value) => !available[value]);
  if (missing.length) {
    const settings = missing.map((value) => `${name}_TEST_DATA_${value}`).join(', ');
    throw new Error(`Test data is missing. Set ${settings} in backend/.env, then restart the backend`);
  }
  return { code, startUrl: new URL(urls[0] || './', baseUrl).href };
}

function toRecord(failure: Failure | undefined, errors: string[]): RunRecord['failure'] {
  return { category: failure?.category || 'unknown', message: failure?.message || errors[0] || 'The run failed without an error message' };
}

function redactItem(item: ExecutionItem, data: Record<string, string>): void {
  if (item.error) item.error = redactTestData(item.error, data);
  for (const failure of [item.original?.failure, item.healed?.failure]) {
    if (failure) failure.message = redactTestData(failure.message, data);
  }
}
