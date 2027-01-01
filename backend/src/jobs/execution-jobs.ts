import { createHash, randomUUID } from 'crypto';
import fs from 'fs';
import path from 'path';
import { Environment, EnvironmentName, getRunVariables, getTestData, redactTestData, toRelativeUrl } from '../config/environments';
import { Failure } from '../execution/failure-classifier';
import { readRunReport } from '../execution/run-artifacts';
import { inspectSpec } from '../execution/spec-inspector';
import { LangChainOrchestrationResult, runWithLangChain } from '../orchestrator/langchain.orchestrator';
import { RepositoryScripts } from '../github/repository-scripts';
import { DiffLine, diffLines } from '../review/line-diff';
import { ReviewService } from '../review/review.service';
import { scriptExecutor } from '../services/script-executor';
import { JobStore, StoredJob } from '../store/job-store';
import { FileManager } from '../utils/file-manager';
import { logger } from '../utils/logger';

/** One run of a script. Its report is found by runId. */
export interface RunRecord {
  runId: string;
  status: 'passed' | 'failed';
  failure?: Pick<Failure, 'category' | 'message'>;
}

export interface ExecutionItem {
  /** Jira issue key, or the path of a script in the GitHub repository */
  key: string;
  /** Unset for a script generated on this computer */
  source?: 'repository';
  /** Commit that a repository script was read from */
  commit?: string;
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
  healed?: RunRecord & { originalSelector: string; newSelector: string; strategy?: string; confidence?: number };
  /** Review of the healed copy. The status of this item says how the run went, never whether a person approved it */
  reviewId?: string;
  /** What healing changed in the copy of a repository script, which has no review */
  healedDiff?: DiffLine[][];
}

export interface ExecutionJob extends StoredJob {
  type: 'execute';
  environment: EnvironmentName;
  baseUrl: string;
  items: ExecutionItem[];
}

/** Folder of the Playwright project in the repository */
export const PROJECT_FOLDER = 'pw-ai-agents';

export const hashScript = (code: string) => createHash('sha256').update(code).digest('hex');
const now = () => new Date().toISOString();

/** Runs scripts one at a time, so one failure never stops the others. */
export class ExecutionJobs {
  private queue: Promise<void> = Promise.resolve();
  private controllers = new Map<string, AbortController>();

  constructor(
    private store = new JobStore(),
    private reviews = new ReviewService(),
    private repository?: RepositoryScripts
  ) {}

  /** @param paths scripts of the GitHub repository. They run from a copy, so neither the repository nor local files change */
  start(actor: string, keys: string[], environment: Environment, paths: string[] = []): ExecutionJob {
    if (!environment.baseUrl) throw new Error(environment.problem);
    const job: ExecutionJob = {
      id: randomUUID(),
      type: 'execute',
      actor,
      environment: environment.name,
      baseUrl: environment.baseUrl,
      createdAt: now(),
      status: 'running',
      items: [
        ...[...new Set(keys)].map((key): ExecutionItem => ({ key, status: 'queued' })),
        ...[...new Set(paths)].map((key): ExecutionItem => ({ key, source: 'repository', status: 'queued' })),
      ],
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
        result = await runItem(item, environment, signal, this.repository);
      } catch (error) {
        item.status = signal.aborted ? 'cancelled' : 'failed';
        item.error = error instanceof Error ? error.message : String(error);
        logger.warn(`${item.key}: ${redactTestData(item.error, data)}`);
      }
      redactItem(item, data);
      if (result && item.healed?.status === 'passed') {
        const copy = result.original?.copy;
        if (item.source !== 'repository') this.requestReview(job, item, result);
        else if (copy) item.healedDiff = diffLines(copy.originalCode, copy.healedCode);
      }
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
        strategy: original.strategy,
        confidence: original.confidence,
        originalCode: original.copy.originalCode,
        healedCode: original.copy.healedCode,
      }).id;
    } catch (error) {
      item.error = `The healed copy could not be put up for review: ${error instanceof Error ? error.message : error}`;
      logger.error(`${item.key}: ${item.error}`);
    }
  }
}

async function runItem(item: ExecutionItem, environment: Environment, signal: AbortSignal, repository?: RepositoryScripts): Promise<LangChainOrchestrationResult> {
  const isGenerated = item.source !== 'repository';
  let project: { dir: string; scriptPath: string } | undefined;
  if (!isGenerated) {
    if (!repository) throw new Error('GitHub is not set up');
    const { dir, commit } = await repository.checkOut();
    item.commit = commit;
    project = { dir, scriptPath: path.join(dir, path.posix.relative(PROJECT_FOLDER, item.key)) };
  }
  const fileName = project ? path.basename(item.key) : `${item.key}.spec.ts`;
  const code = readSpec(item, project?.scriptPath ?? fileName);
  const titles = inspectSpec(code).titles;
  if (titles.length === 0) throw new Error(`${fileName} contains no test`);
  const other = isGenerated ? titles.find((title) => !title.startsWith(`${item.key}:`)) : undefined;
  if (other !== undefined) throw new Error(`${fileName} contains a test that is not for ${item.key}: "${other}"`);
  item.summary = isGenerated ? titles[0].slice(item.key.length + 1).trim() : titles.join(', ');
  const startUrl = checkSpec(code, fileName, environment);
  item.fileName = fileName;
  item.scriptHash = hashScript(code);

  const result = await runWithLangChain({
    testFile: fileName,
    targetUrl: startUrl,
    variables: getRunVariables(environment),
    signal,
    project,
  });
  // The result says nothing about a version that was saved while the test ran
  if (isGenerated && FileManager.readScript(fileName) !== code) delete item.scriptHash;
  const passed = result.status === 'passed';
  if (signal.aborted && !passed) {
    item.status = 'cancelled';
    return result;
  }

  // The report says what really ran, whatever file was asked for
  const { specs } = readRunReport(result.id);
  if (passed && (specs.length === 0 || specs.some((spec) => (isGenerated ? !spec.title.startsWith(`${item.key}:`) : !titles.includes(spec.title))))) {
    throw new Error(`The report does not show that ${item.key} was run, so its result was not accepted`);
  }

  const run: RunRecord = {
    runId: result.id,
    status: passed ? 'passed' : 'failed',
    failure: passed ? undefined : toRecord(result.failure, result.errors),
  };
  if (result.original) {
    const { id, failure, originalSelector, newSelector, strategy, confidence } = result.original;
    item.original = { runId: id, status: 'failed', failure: toRecord(failure, []) };
    item.healed = { ...run, originalSelector, newSelector, strategy, confidence };
  } else {
    item.original = run;
  }
  item.status = run.status;
  return result;
}

function readSpec(item: ExecutionItem, file: string): string {
  try {
    return fs.readFileSync(path.isAbsolute(file) ? file : scriptExecutor.resolveGeneratedTestPath(file), 'utf-8');
  } catch {
    throw new Error(item.source === 'repository' ? `${item.key} is no longer in the repository` : `No script has been generated for ${item.key}`);
  }
}

/** Refuses a script that would leave the environment or lacks test data. Returns its start address. */
export function checkSpec(code: string, fileName: string, { name, baseUrl }: Environment): string {
  const { urls, hasUnknownUrl, testData } = inspectSpec(code);

  if (hasUnknownUrl) throw new Error(`${fileName} opens an address that cannot be checked. Write it as text, such as "./login"`);
  const outside = urls.find((url) => /^[a-z][a-z0-9+.-]*:|^\/\//i.test(url) && toRelativeUrl(url, baseUrl!) === undefined);
  if (outside) throw new Error(`The script uses ${outside}, which is not in ${name}. Generate it again with an environment selected`);

  const available = getTestData(name);
  const missing = [...new Set(testData)].filter((value) => !available[value]);
  if (missing.length) {
    const settings = missing.map((value) => `${name}_TEST_DATA_${value}`).join(', ');
    throw new Error(`Test data is missing. Set ${settings} in backend/.env, then restart the backend`);
  }
  return new URL(urls[0] || './', baseUrl).href;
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
