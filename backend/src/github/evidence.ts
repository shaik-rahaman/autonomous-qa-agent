/** Decides whether a saved script may be published, from its runs and reviews. */
import { ExecutionItem, ExecutionJob, hashScript } from '../jobs/execution-jobs';
import { getOutcome, getOutcomeLabel } from '../review/outcome';
import { ReviewService } from '../review/review.service';
import { JobStore } from '../store/job-store';
import { Review } from '../store/review-store';

/** Why this exact version of a script may be published. */
export interface Evidence {
  /** The run status and the review together. Only these two can be published */
  outcome: 'passed' | 'passed-approved';
  scriptHash: string;
  environment?: string;
  /** The run that passed. For an approved healing without a later run, the run of the healed copy */
  runId: string;
  jobId?: string;
  ranAt?: string;
  /** What Playwright itself reported. Says nothing about approval */
  playwright: { passed: number; failed: number };
  /** The decision on the healing this version contains */
  review?: { id: string; approvedAt: string; actor: string; comment?: string; failedRunId: string; healedRunId: string };
}

export type Assessment = { evidence: Evidence; problem?: undefined } | { evidence?: undefined; problem: string; outcome?: string };

export function assessScript(key: string, code: string, jobs: JobStore, reviews: ReviewService): Assessment {
  const scriptHash = hashScript(code);
  const fileName = `${key}.spec.ts`;
  const ofScript = reviews.list().filter((review) => review.fileName === fileName);

  // This version came from healing, or equals a healed copy: a person must have approved exactly this text
  const sameText = ofScript.filter((review) => review.healedCode === code);
  const review = sameText.find(({ status }) => status !== 'superseded') || sameText[0];
  if (sameText.some(({ unverified }) => unverified)) return { problem: 'The review of this version was changed outside the app, so it is not trusted. Generate or edit the script, then run it again' };
  if (review && review.status !== 'approved') return refuse(getOutcome('passed', true, review.status), 'Only an approved healing can be published');

  const run = findLatestRun(key, scriptHash, jobs);
  if (run) {
    const { job, item } = run;
    if (job.unverified) return { problem: 'The history of its latest run was not written by this app, or was changed outside it. Run the test again' };
    const healed = item.healed?.status === 'passed';
    const outcome = getOutcome(item.status, healed, item.reviewId ? reviews.find(item.reviewId)?.status : undefined);
    if (healed) return refuse(outcome, 'The saved script itself failed, and only its healed copy passed');
    if (item.status !== 'passed') return { outcome, problem: 'The latest run of this version did not pass' };
    return {
      evidence: {
        outcome: review ? 'passed-approved' : 'passed',
        scriptHash,
        environment: job.environment,
        runId: item.original!.runId,
        jobId: job.id,
        ranAt: item.finishedAt,
        playwright: { passed: 1, failed: 0 },
        review: review && toDecision(review),
      },
    };
  }

  if (review) {
    return {
      evidence: {
        outcome: 'passed-approved',
        scriptHash,
        environment: review.environment,
        runId: review.healedRunId,
        jobId: review.jobId,
        ranAt: review.createdAt,
        // The saved script failed first, and then its healed copy passed
        playwright: { passed: 1, failed: 1 },
        review: toDecision(review),
      },
    };
  }

  const newest = ofScript.find(({ status }) => status !== 'superseded');
  if (newest?.status === 'approved') return { problem: 'The script was changed after its healing was approved. Run the current version first' };
  return { problem: explainMissingRun(key, scriptHash, jobs) };
}

const refuse = (outcome: string, reason: string): Assessment => ({ outcome, problem: `${getOutcomeLabel(outcome)}. ${reason}` });

function toDecision(review: Review): Evidence['review'] {
  const decision = [...review.history].reverse().find(({ action }) => action === 'approved');
  return { id: review.id, approvedAt: decision?.at || '', actor: decision?.actor || '', comment: decision?.comment, failedRunId: review.originalRunId, healedRunId: review.healedRunId };
}

/** A person may remember a pass that does not count, so the reason names it. */
function explainMissingRun(key: string, scriptHash: string, jobs: JobStore): string {
  const passed = listRuns(key, jobs).find(({ item }) => item.status === 'passed');
  const reason = 'The current version of this script has not been run';
  if (!passed) return `${reason}. Run it first`;
  const at = passed.item.finishedAt ? ` on ${passed.item.finishedAt.slice(0, 10)}` : '';
  if (!passed.item.scriptHash) return `${reason}. It was changed while it ran${at}, so that pass does not count. Run it again`;
  return `${reason}. The pass${at} was of an earlier version${passed.job.unverified ? ', from a run without a signed record' : ''}. Run it again`;
}

/** Finished runs of the script on this computer, newest first. */
function listRuns(key: string, jobs: JobStore): { job: ExecutionJob; item: ExecutionItem }[] {
  return (jobs.list().filter(({ type }) => type === 'execute') as ExecutionJob[]).flatMap((job) =>
    job.items.filter((item) => item.key === key && !item.source && ['passed', 'failed'].includes(item.status)).map((item) => ({ job, item }))
  );
}

/** The newest finished run of exactly this version, whether it passed or failed. */
function findLatestRun(key: string, scriptHash: string, jobs: JobStore): { job: ExecutionJob; item: ExecutionItem } | undefined {
  return listRuns(key, jobs).find(({ item }) => item.scriptHash === scriptHash);
}
