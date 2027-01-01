/**
 * Background jobs for one or more test cases
 */
import { Request, Response, Router } from 'express';
import { GenerationJob, GenerationJobs } from '../jobs/generation-jobs';
import { JiraProvider } from '../providers/jira.provider';

const router = Router();
const jobs = new GenerationJobs(new JiraProvider());

const ISSUE_KEY = /^[A-Z][A-Z0-9_]+-\d+$/;
const MAX_TEST_CASES = 500;

/** Progress only. Scripts are fetched one at a time. */
function toProgress({ items, ...job }: GenerationJob) {
  return {
    ...job,
    items: items.map(({ key, status, error, result }) => ({
      key,
      status,
      error,
      fileName: result?.fileName,
      stepCount: result?.stepCount,
      testData: result?.testData,
      unconfirmedSteps: result?.unconfirmedSteps,
      backups: result?.backups,
    })),
  };
}

function isWebUrl(value: unknown): value is string {
  try {
    return typeof value === 'string' && /^https?:$/.test(new URL(value).protocol);
  } catch {
    return false;
  }
}

/**
 * POST /jobs/generate { issueKeys, url }
 */
router.post('/jobs/generate', (req: Request, res: Response) => {
  const { issueKeys, url } = req.body || {};
  if (!Array.isArray(issueKeys) || issueKeys.length === 0 || !issueKeys.every((key) => typeof key === 'string' && ISSUE_KEY.test(key))) {
    return res.status(400).json({ error: 'issueKeys must be a list of Jira issue keys' });
  }
  if (issueKeys.length > MAX_TEST_CASES) {
    return res.status(400).json({ error: `At most ${MAX_TEST_CASES} test cases can be generated at once` });
  }
  if (!isWebUrl(url)) return res.status(400).json({ error: 'url must be a full http or https address' });
  res.status(202).json(toProgress(jobs.start(issueKeys, url)));
});

/**
 * GET /jobs/:id
 */
router.get('/jobs/:id', (req: Request, res: Response) => {
  const job = jobs.get(req.params.id);
  if (!job) return res.status(404).json({ error: 'Job not found. Jobs are lost when the backend restarts' });
  res.json(toProgress(job));
});

/**
 * POST /jobs/:id/cancel
 */
router.post('/jobs/:id/cancel', (req: Request, res: Response) => {
  const job = jobs.cancel(req.params.id);
  if (!job) return res.status(404).json({ error: 'Job not found' });
  res.json(toProgress(job));
});

/**
 * GET /jobs/:id/scripts/:key
 */
router.get('/jobs/:id/scripts/:key', (req: Request, res: Response) => {
  const result = jobs.get(req.params.id)?.items.find((item) => item.key === req.params.key)?.result;
  if (!result) return res.status(404).json({ error: 'Script not found' });
  res.json({ fileName: result.fileName, code: result.code, gherkin: result.gherkin });
});

export default router;
