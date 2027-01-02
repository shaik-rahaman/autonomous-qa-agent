/**
 * Saved scripts, the scripts of the GitHub repository, and what each run recorded
 */
import { Request, Response, Router } from 'express';
import { ENVIRONMENT_NAMES, getTestData, redactTestData } from '../config/environments';
import { findScreenshot, readRunDetails } from '../execution/run-details';
import { inspectSpec } from '../execution/spec-inspector';
import { assessScript } from '../github/evidence';
import { GitHubApiError } from '../github/github.client';
import { PublicationService } from '../github/publication.service';
import { RepositoryScripts } from '../github/repository-scripts';
import { findCredentialProblem, findSecrets, getKnownSecrets } from '../github/secret-scan';
import { ExecutionItem, ExecutionJob, hashScript } from '../jobs/execution-jobs';
import { readProjectContext } from '../jobs/project-context';
import { findScriptProblems } from '../jobs/script-check';
import { getOutcome } from '../review/outcome';
import { ReviewService } from '../review/review.service';
import { JobStore } from '../store/job-store';
import { FileManager } from '../utils/file-manager';
import { logger } from '../utils/logger';

const ISSUE_KEY = /^[A-Z][A-Z0-9_]+-\d+$/;
const MAX_LENGTH = 90_000;

/** Stands for both files together */
const editVersion = ({ code, gherkin }: { code: string; gherkin: string }) => hashScript(JSON.stringify([code, gherkin]));

interface Services {
  jobs: JobStore;
  reviews: ReviewService;
  publications: PublicationService;
  repository: RepositoryScripts;
}

export function createScriptRouter({ jobs, reviews, publications, repository }: Services): Router {
  const router = Router();

  const fail = (res: Response, error: unknown) => {
    if (error instanceof GitHubApiError) return res.status(error.status === 503 ? 503 : 502).json({ error: error.message });
    logger.error('Script request failed', error instanceof Error ? error.message : error);
    res.status(500).json({ error: 'The scripts could not be read' });
  };

  const describeRun = (job: ExecutionJob, item: ExecutionItem) => ({
    jobId: job.id,
    at: item.finishedAt || item.startedAt,
    environment: job.environment,
    outcome: getOutcome(item.status, item.healed?.status === 'passed', item.reviewId ? reviews.find(item.reviewId)?.status : undefined),
  });

  /** The latest run of each script of the repository, by path */
  const listRepositoryRuns = () => {
    const runs: Record<string, ReturnType<typeof describeRun> & { commit?: string }> = {};
    for (const job of jobs.list().filter((entry): entry is ExecutionJob => entry.type === 'execute')) {
      for (const item of job.items) if (item.source === 'repository' && item.status !== 'queued') runs[item.key] ??= { ...describeRun(job, item), commit: item.commit };
    }
    return runs;
  };

  const describe = (key: string, modifiedAt?: string) => {
    const saved = FileManager.readCheckedTest(key);
    if (!saved) return undefined;
    const version = hashScript(saved.code);
    const [title = ''] = inspectSpec(saved.code).titles;
    const all = jobs.list();
    const generation = all.find((job) => job.type === 'generate' && job.items.some((item) => item.key === key && item.status === 'generated'));
    const run = all.find((job) => job.type === 'execute' && job.items.some((item) => item.key === key && !(item as ExecutionItem).source && item.status !== 'queued'));
    const item = run?.items.find((entry) => entry.key === key) as ExecutionItem | undefined;
    const isRunning = all.some((job) => job.type === 'execute' && job.items.some((entry) => entry.key === key && ['queued', 'running'].includes(entry.status)));
    const assessment = assessScript(key, saved.code, jobs, reviews);
    const problem = findCredentialProblem([saved.code, saved.gherkin || ''], getKnownSecrets()) || assessment.problem;
    const publication = publications.list().find(({ tests, status }) => status === 'created' && tests.some(({ issueKey }) => issueKey === key));
    return {
      key,
      summary: title.slice(key.length + 1).trim(),
      fileName: saved.fileName,
      version,
      modifiedAt,
      generatedAt: generation?.items.find((entry) => entry.key === key)?.finishedAt as string | undefined,
      environment: generation?.environment,
      isEdited: !FileManager.isAsGenerated(saved.code),
      latestRun: run && item && {
        ...describeRun(run as ExecutionJob, item),
        /** Whether it ran the script as it is now */
        isCurrent: item.scriptHash === version,
      },
      isRunning,
      publishing: { canPublish: !problem, outcome: assessment.evidence?.outcome, problem: problem && (isRunning ? 'It is being run now' : problem) },
      pullRequest: publication && { ...publication.pullRequest, createdAt: publication.createdAt, isCurrent: publication.tests.some((test) => test.issueKey === key && test.evidence?.scriptHash === version) },
    };
  };

  /** GET /scripts - newest first */
  router.get('/scripts', (_req: Request, res: Response) => {
    const scripts = FileManager.listIssueScripts().sort((a, b) => b.modifiedAt.localeCompare(a.modifiedAt)).map(({ key, modifiedAt }) => describe(key, modifiedAt));
    res.json({ scripts: scripts.filter(Boolean), repositoryRuns: listRepositoryRuns() });
  });

  /** GET /scripts/:key - with both files */
  router.get('/scripts/:key', (req: Request, res: Response) => {
    const { key } = req.params;
    const saved = ISSUE_KEY.test(key) ? FileManager.readCheckedTest(key) : undefined;
    if (!saved) return res.status(404).json({ error: 'No script has been generated' });
    res.json({ ...describe(key), editVersion: editVersion(saved), code: saved.code, gherkin: saved.gherkin });
  });

  /** POST /scripts/:key { code, gherkin, version } - saves an edit. version is the editVersion the person started from */
  router.post('/scripts/:key', (req: Request, res: Response) => {
    const { key } = req.params;
    const { code, gherkin, version } = req.body || {};
    const saved = ISSUE_KEY.test(key) ? FileManager.readCheckedTest(key) : undefined;
    if (!saved) return res.status(404).json({ error: 'No script has been generated' });
    if (typeof code !== 'string' || typeof gherkin !== 'string') return res.status(400).json({ error: 'code and gherkin must be text' });
    if (code.length > MAX_LENGTH || gherkin.length > MAX_LENGTH) return res.status(400).json({ error: 'The script is too long' });
    if (version !== editVersion(saved)) return res.status(409).json({ error: 'The script was changed in the meantime. Copy your changes, then load it again' });
    if (jobs.list().some((job) => job.status === 'running' && job.items.some((item) => item.key === key && ['queued', 'running'].includes(item.status)))) {
      return res.status(409).json({ error: 'A job is using this script. Wait until it is done' });
    }
    const secrets = [...findSecrets(code, getKnownSecrets()), ...findSecrets(gherkin, getKnownSecrets())];
    const problems = secrets.length ? secrets.map(({ line, kind }) => `Line ${line}: contains ${kind}. Use testData("NAME") instead`) : code === saved.code ? [] : findScriptProblems(key, code);
    if (problems.length) return res.status(422).json({ error: 'The script was not saved', problems: problems.slice(0, 20) });
    try {
      const { backups } = FileManager.saveEdit(key, code, gherkin);
      res.json({ ...describe(key), editVersion: editVersion({ code, gherkin }), code, gherkin, backups });
    } catch (error) {
      fail(res, error);
    }
  });

  /** GET /project-context - what generated scripts reuse of the Playwright project */
  router.get('/project-context', (_req: Request, res: Response) => {
    res.json(readProjectContext());
  });

  /** GET /repository/scripts - scripts on the base branch */
  router.get('/repository/scripts', async (_req: Request, res: Response) => {
    try {
      res.json(await repository.list());
    } catch (error) {
      fail(res, error);
    }
  });

  /** GET /repository/script?path=pw-ai-agents/tests/... */
  router.get('/repository/script', async (req: Request, res: Response) => {
    try {
      const script = await repository.get(String(req.query.path || ''));
      if (!script) return res.status(404).json({ error: 'The repository has no such script' });
      res.json(script);
    } catch (error) {
      fail(res, error);
    }
  });

  /** GET /runs/:id - steps, errors and logs of one run */
  router.get('/runs/:id', (req: Request, res: Response) => {
    try {
      const redact = (text: string) => ENVIRONMENT_NAMES.reduce((result, name) => redactTestData(result, getTestData(name)), text);
      const details = readRunDetails(req.params.id, redact);
      if (!details) return res.status(404).json({ error: 'The details of this run are no longer kept' });
      res.json(details);
    } catch (error) {
      fail(res, error);
    }
  });

  /** GET /runs/:id/screenshots/:index */
  router.get('/runs/:id/screenshots/:index', (req: Request, res: Response) => {
    const file = /^\d+$/.test(req.params.index) ? findScreenshot(req.params.id, Number(req.params.index)) : undefined;
    if (!file) return res.status(404).json({ error: 'Screenshot not found' });
    res.sendFile(file, { dotfiles: 'allow' });
  });

  return router;
}
