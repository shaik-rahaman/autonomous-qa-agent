/**
 * Pull requests for saved scripts
 */
import { Request, Response, Router } from 'express';
import { GitHubApiError } from '../github/github.client';
import { PublicationError, PublicationService } from '../github/publication.service';
import { logger } from '../utils/logger';
import { findKeysProblem } from './job-routes';
import { requireOwnPage } from './own-page';

const MAX_TESTS = 50;
const LISTED_PUBLICATIONS = 100;

export function createGitHubRouter(publications: PublicationService): Router {
  const router = Router();
  router.use('/github', requireOwnPage);

  const fail = (res: Response, error: unknown) => {
    if (error instanceof PublicationError) return res.status(error.status).json({ error: error.message, existing: error.existing });
    if (error instanceof GitHubApiError) return res.status(502).json({ error: error.message });
    const message = error instanceof Error ? error.message : 'The request failed';
    logger.error('GitHub request failed', message);
    res.status(500).json({ error: message });
  };

  const answer = (action: (keys: string[], req: Request) => Promise<[number, unknown]>) => async (req: Request, res: Response) => {
    const { issueKeys } = req.body || {};
    const problem = findKeysProblem(issueKeys) || (issueKeys.length > MAX_TESTS ? `A pull request can contain at most ${MAX_TESTS} test cases` : undefined);
    if (problem) return res.status(400).json({ error: problem });
    try {
      const [status, body] = await action(issueKeys, req);
      res.status(status).json(body);
    } catch (error) {
      fail(res, error);
    }
  };

  /** GET /github - whether pull requests can be created. Never returns the token */
  router.get('/github', (_req: Request, res: Response) => {
    res.json(publications.getStatus());
  });

  /** POST /github/check - whether GitHub accepts the token and its permissions. Creates nothing */
  router.post('/github/check', async (_req: Request, res: Response) => {
    try {
      res.json(await publications.checkAccess());
    } catch (error) {
      fail(res, error);
    }
  });

  /** POST /github/preview { issueKeys } - what a pull request would contain. Sends nothing */
  router.post('/github/preview', answer(async (keys) => [200, await publications.preview(keys)]));

  /** POST /github/pull-requests { issueKeys, previewId, confirmed: true } */
  router.post(
    '/github/pull-requests',
    answer(async (keys, { body }) => {
      if (body.confirmed !== true || typeof body.previewId !== 'string') throw new PublicationError('Check the preview and confirm it first', 400);
      return [201, await publications.publish(keys, body.previewId)];
    })
  );

  /** GET /github/pull-requests - what was published, by whom and when. Newest first */
  router.get('/github/pull-requests', (_req: Request, res: Response) => {
    res.json({ publications: publications.list().slice(0, LISTED_PUBLICATIONS) });
  });

  return router;
}
