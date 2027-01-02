/**
 * Serves the Playwright report of a run, including its traces and screenshots
 */
import express, { Router } from 'express';
import fs from 'fs';
import path from 'path';
import { executorService } from '../execution/executor-service';
import { getRunArtifacts } from '../execution/run-artifacts';
import { getOutcome, getOutcomeLabel } from '../review/outcome';
import { ReviewService } from '../review/review.service';

/** Playwright only knows that a healed copy passed, so its report needs the review status added. */
function getNotice(runId: string, reviews: ReviewService): string | undefined {
  const review = reviews.findByRun(runId);
  if (!review && !executorService.getExecution(runId)?.healed) return undefined;
  const label = getOutcomeLabel(getOutcome('passed', true, review?.status));
  return `<div role="status" style="padding:12px 16px;background:#3b2f00;color:#ffe08a;font:14px/1.5 sans-serif"><strong>Review outcome: ${label}</strong><br>The counts below are Playwright's raw result of running a healed copy of the script. They do not show whether the healing was approved.</div>`;
}

export function createReportRouter(reviews: ReviewService): Router {
  const router = Router();
  router.use('/:id', (req, res, next) => {
    const reportDir = getRunArtifacts(req.params.id)?.reportDir;
    const index = reportDir && path.join(reportDir, 'index.html');
    if (!index || !fs.existsSync(index)) return next();
    // The report loads its data with relative links, which need the trailing slash
    if (req.path === '/' && !req.originalUrl.split('?')[0].endsWith('/')) {
      return res.redirect(`/report/${req.params.id}/`);
    }
    // Copies of tested pages are not part of the report, and must not act as this app
    if (/^\/data\/.*\.html?$/i.test(req.path)) res.set('Content-Security-Policy', 'sandbox');
    const notice = ['/', '/index.html'].includes(req.path) ? getNotice(req.params.id, reviews) : undefined;
    if (!notice) return express.static(reportDir)(req, res, next);
    // The review can change at any time, so this page must not be cached
    res.set('Cache-Control', 'no-store').type('html').send(fs.readFileSync(index, 'utf-8').replace(/<body[^>]*>/, (body) => body + notice));
  });
  return router;
}
