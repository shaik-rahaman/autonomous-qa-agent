/**
 * Background jobs for one or more test cases, and their history
 */
import { Request, Response, Router } from 'express';
import path from 'path';
import { getActor } from '../auth/guard';
import { Environment, getEnvironment, isEnvironmentName, listEnvironments, toRelativeUrl } from '../config/environments';
import { hasReport } from '../execution/run-artifacts';
import { ExecutionItem, ExecutionJob, ExecutionJobs, RunRecord } from '../jobs/execution-jobs';
import { GenerationItem, GenerationJob, GenerationJobs } from '../jobs/generation-jobs';
import { RepositoryScripts, SCRIPT_PATH } from '../github/repository-scripts';
import { JiraProvider } from '../providers/jira.provider';
import { getOutcome } from '../review/outcome';
import { ReviewService } from '../review/review.service';
import { JobStore, StoredJob } from '../store/job-store';
import { FileManager } from '../utils/file-manager';
import { resolveRepoRootFrom } from '../utils/repo-utils';

const ISSUE_KEY = /^[A-Z][A-Z0-9_]+-\d+$/;
const MAX_TEST_CASES = 500;
const LISTED_JOBS = 200;
const LISTED_HEALINGS = 500;

type Job = GenerationJob | ExecutionJob;

export const dataFolder = (name: string) => path.join(resolveRepoRootFrom(__dirname), 'backend', 'data', name);

/** Progress only. Scripts are fetched one at a time. */
function toGenerationItem({ result, ...item }: GenerationItem) {
  return {
    ...item,
    summary: result?.summary,
    fileName: result?.fileName,
    stepCount: result?.stepCount,
    testData: result?.testData,
    unconfirmedSteps: result?.unconfirmedSteps,
    backups: result?.backups,
  };
}

/** What the run status and the review say together. Generated items have neither healing nor a review. */
function readOutcome(item: ExecutionItem, reviews: ReviewService) {
  const review = item.reviewId ? reviews.find(item.reviewId)?.status : undefined;
  return { review, outcome: getOutcome(item.status, item.healed?.status === 'passed', review) };
}

function toExecutionItem(item: ExecutionItem, reviews: ReviewService) {
  const withReport = <T extends RunRecord>(run?: T) =>
    run && { ...run, reportUrl: hasReport(run.runId) ? `/report/${run.runId}/` : undefined };
  return { ...item, ...readOutcome(item, reviews), original: withReport(item.original), healed: withReport(item.healed) };
}

function toProgress(job: Job, reviews: ReviewService) {
  const jira = process.env.JIRA_URL?.replace(/\/+$/, '');
  const items = job.type === 'generate' ? job.items.map(toGenerationItem) : job.items.map((item) => toExecutionItem(item, reviews));
  return { ...job, items: items.map((item) => ({ ...item, jiraUrl: jira && ISSUE_KEY.test(item.key) ? `${jira}/browse/${item.key}` : undefined })) };
}

function toSummary({ id, type, actor, unverified, createdAt, finishedAt, status, environment, items }: StoredJob, reviews: ReviewService) {
  const counts: Record<string, number> = {};
  const outcomes: Record<string, number> = {};
  for (const item of items) {
    const { outcome } = readOutcome(item as ExecutionItem, reviews);
    counts[item.status] = (counts[item.status] || 0) + 1;
    outcomes[outcome] = (outcomes[outcome] || 0) + 1;
  }
  const healed = items.filter((item) => (item as ExecutionItem).healed?.status === 'passed').length;
  return { id, type, actor, unverified, createdAt, finishedAt, status, environment, total: items.length, counts, outcomes, healed, keys: items.map((item) => item.key) };
}

function isWebUrl(value: unknown): value is string {
  try {
    return typeof value === 'string' && /^https?:$/.test(new URL(value).protocol);
  } catch {
    return false;
  }
}

export function findKeysProblem(issueKeys: unknown): string | undefined {
  if (!Array.isArray(issueKeys) || issueKeys.length === 0 || !issueKeys.every((key) => typeof key === 'string' && ISSUE_KEY.test(key))) {
    return 'issueKeys must be a list of Jira issue keys';
  }
  if (issueKeys.length > MAX_TEST_CASES) return `At most ${MAX_TEST_CASES} test cases can be handled at once`;
  return undefined;
}

function readEnvironment(value: unknown): Environment | { problem: string; baseUrl?: undefined } {
  return isEnvironmentName(value) ? getEnvironment(value) : { problem: 'environment must be STAGE or UAT' };
}

export function createJobRouter(store = new JobStore(), reviews = new ReviewService(), repository?: RepositoryScripts): Router {
  const router = Router();
  const generation = new GenerationJobs(new JiraProvider(), store);
  const execution = new ExecutionJobs(store, reviews, repository);
  const find = (id: string) => store.get(id) as Job | undefined;

  /** GET /environments - names and addresses, never test data */
  router.get('/environments', (_req: Request, res: Response) => {
    res.json({ environments: listEnvironments() });
  });

  /** POST /jobs/generate { issueKeys, url, environment? } */
  router.post('/jobs/generate', (req: Request, res: Response) => {
    const { issueKeys, url, environment: name } = req.body || {};
    const problem = findKeysProblem(issueKeys);
    if (problem) return res.status(400).json({ error: problem });
    if (!isWebUrl(url)) return res.status(400).json({ error: 'url must be a full http or https address' });

    if (!name) return res.status(202).json(toProgress(generation.start(getActor(res), issueKeys, url), reviews));
    const environment = readEnvironment(name);
    if (!environment.baseUrl) return res.status(400).json({ error: (environment as Environment).problem });
    if (toRelativeUrl(url, environment.baseUrl) === undefined) {
      return res.status(400).json({ error: `The start page is not in ${name}. It must begin with ${environment.baseUrl}` });
    }
    res.status(202).json(toProgress(generation.start(getActor(res), issueKeys, url, environment as Environment), reviews));
  });

  /** POST /jobs/execute { issueKeys, repositoryPaths, environment } - at least one of the two lists */
  router.post('/jobs/execute', (req: Request, res: Response) => {
    const { issueKeys = [], repositoryPaths = [], environment: name } = req.body || {};
    const hasPaths = Array.isArray(repositoryPaths) && repositoryPaths.length > 0;
    const isPath = (value: unknown) => typeof value === 'string' && SCRIPT_PATH.test(value) && !value.includes('..');
    const problem =
      (hasPaths && issueKeys.length === 0 ? undefined : findKeysProblem(issueKeys)) ||
      (!Array.isArray(repositoryPaths) || !repositoryPaths.every(isPath) ? 'repositoryPaths must be a list of test scripts in the repository' : undefined) ||
      (issueKeys.length + repositoryPaths.length > MAX_TEST_CASES ? `At most ${MAX_TEST_CASES} scripts can be run at once` : undefined);
    if (problem) return res.status(400).json({ error: problem });
    const environment = readEnvironment(name);
    if (!environment.baseUrl) return res.status(400).json({ error: (environment as Environment).problem });
    res.status(202).json(toProgress(execution.start(getActor(res), issueKeys, environment as Environment, repositoryPaths), reviews));
  });

  /** GET /jobs?issueKey=GEN-1 - newest first */
  router.get('/jobs', (req: Request, res: Response) => {
    const { issueKey } = req.query;
    const jobs = store.list().filter((job) => !issueKey || job.items.some((item) => item.key === issueKey));
    res.json({ jobs: jobs.slice(0, LISTED_JOBS).map((job) => toSummary(job, reviews)) });
  });

  /** GET /healings - every script that failed at first, newest first, with what healing did about it */
  router.get('/healings', (_req: Request, res: Response) => {
    const jobs = store.list().filter((job): job is ExecutionJob => job.type === 'execute');
    const withoutHealing = jobs.reduce((sum, { items }) => sum + items.filter((item) => item.status === 'passed' && !item.healed).length, 0);
    const healings = jobs.flatMap((job) =>
      job.items.filter((item) => item.original?.status === 'failed').map((item) => {
        const { category, message = '' } = item.original!.failure || {};
        const { originalSelector, newSelector, strategy, confidence, status } = item.healed || {};
        return {
          key: item.key, source: item.source, summary: item.summary, jobId: job.id, environment: job.environment, unverified: job.unverified, at: item.finishedAt,
          category: category || 'unknown', originalSelector, newSelector, strategy, confidence, result: status,
          retries: item.healed ? 1 : 0,
          /** Why the retry failed as well */
          retryCategory: item.healed?.failure?.category,
          reason: message.match(/^Not healed, because (.*)$/m)?.[1],
          reviewId: item.reviewId, ...readOutcome(item, reviews),
        };
      })
    );
    res.json({ withoutHealing, healings: healings.slice(0, LISTED_HEALINGS) });
  });

  /** GET /jobs/:id */
  router.get('/jobs/:id', (req: Request, res: Response) => {
    const job = find(req.params.id);
    if (!job) return res.status(404).json({ error: 'Job not found' });
    res.json(toProgress(job, reviews));
  });

  /** POST /jobs/:id/cancel */
  router.post('/jobs/:id/cancel', (req: Request, res: Response) => {
    const job = find(req.params.id);
    if (!job) return res.status(404).json({ error: 'Job not found' });
    if (job.type === 'generate') generation.cancel(job);
    else execution.cancel(job);
    res.json(toProgress(job, reviews));
  });

  /** GET /jobs/:id/scripts/:key - the files as they are now */
  router.get('/jobs/:id/scripts/:key', (req: Request, res: Response) => {
    const job = find(req.params.id);
    const item = job?.type === 'generate' ? job.items.find(({ key }) => key === req.params.key) : undefined;
    const saved = item?.result && FileManager.readCheckedTest(item.key);
    if (!saved) return res.status(404).json({ error: 'Script not found' });
    res.json(saved);
  });

  return router;
}
