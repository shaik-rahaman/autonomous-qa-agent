import { useEnvironments } from '@/hooks/useEnvironments';
import { ExecutionItem, isExecuting, RunRecord, summarize, useExecution } from '@/hooks/useExecution';
import { useReviews } from '@/hooks/useReviews';
import { useWorkspace } from '@/hooks/useWorkspace';
import { REVIEW_STATUS } from './ReviewView';

const STATUS: Record<ExecutionItem['status'], { label: string; color: string }> = {
  queued: { label: 'Waiting', color: 'text-gray-400' },
  running: { label: 'Running…', color: 'text-blue-400' },
  passed: { label: 'Passed', color: 'text-green-400' },
  failed: { label: 'Failed', color: 'text-red-400' },
  cancelled: { label: 'Cancelled', color: 'text-gray-400' },
};

const FAILURE: Record<NonNullable<RunRecord['failure']>['category'], string> = {
  locator: 'Locator failure: an element was not found or not unique',
  assertion: 'Failed check: a possible application defect. It was not healed',
  application: 'Application problem: the page did not respond or blocked the action',
  script: 'Script problem: the test could not run as written',
  unknown: 'Failure of an unknown kind',
};

const seconds = ({ startedAt, finishedAt }: ExecutionItem) =>
  startedAt && finishedAt ? `${Math.max(1, Math.round((Date.parse(finishedAt) - Date.parse(startedAt)) / 1000))} s` : '';

const Run = ({ title, run }: { title: string; run: RunRecord }) => (
  <div className="mt-1.5 text-xs text-gray-400">
    <p>
      {title}: {STATUS[run.status].label.toLowerCase()} ·{' '}
      {run.reportUrl ? (
        <a href={run.reportUrl} target="_blank" rel="noreferrer" className="font-bold text-blue-400 underline">Report</a>
      ) : (
        'report no longer kept'
      )}
    </p>
    {run.failure && (
      <>
        <p className="mt-0.5 text-red-300">{FAILURE[run.failure.category]}</p>
        <details className="mt-0.5">
          <summary className="cursor-pointer">Error details</summary>
          <pre className="mt-1 max-h-40 overflow-auto whitespace-pre-wrap break-words">{run.failure.message}</pre>
        </details>
      </>
    )}
  </div>
);

export const ExecutionJobPanel = () => {
  const selected = useWorkspace((state) => state.selected);
  const environment = useEnvironments((state) => state.selected);
  const { job, isStarting, error, start, retryUnfinished, cancel, refresh } = useExecution();

  const openReview = useReviews((state) => state.open);
  const active = isExecuting(job);
  const summary = summarize(job?.items || []);
  const unfinished = summary.failed + summary.cancelled;
  const results = [
    `${summary.passed} passed`,
    summary.healed && `${summary.healed} passed after healing`,
    summary.failed && `${summary.failed} failed`,
    summary.cancelled && `${summary.cancelled} cancelled`,
    summary.waiting && `${summary.waiting} to go`,
  ].filter(Boolean);

  if (selected.length === 0 && !job) return null;

  return (
    <div className="flex flex-col gap-3 border-t border-gray-700 pt-4">
      <button
        onClick={() => start(selected, environment)}
        disabled={selected.length === 0 || !environment || active || isStarting}
        className="px-4 py-2.5 bg-green-700 hover:bg-green-800 disabled:bg-gray-700 disabled:text-gray-400 disabled:cursor-not-allowed text-white text-sm font-bold rounded-xl"
      >
        {active || isStarting
          ? 'Running…'
          : `Run ${selected.length} ${selected.length === 1 ? 'test' : 'tests'}${environment ? ` in ${environment}` : ''}`}
      </button>
      {!environment && <p className="text-xs text-gray-400">Choose an environment to run tests.</p>}

      {error && (
        <div role="alert" className="p-3 bg-red-900/30 border border-red-700 rounded-xl text-sm text-red-300">
          <p className="break-words">{error}</p>
          {active && <button onClick={refresh} className="mt-2 font-bold underline">Check again</button>}
        </div>
      )}

      {job && (
        <>
          <div className="flex items-start gap-3 text-sm text-gray-300">
            <div>
              <p className="font-bold text-white">
                {job.environment} · {new Date(job.createdAt).toLocaleString()}
              </p>
              <p role="status">
                {results.join(', ')}
                {job.status === 'interrupted' && '. The backend stopped during this run'}
              </p>
            </div>
            {job.status === 'running' && (
              <button onClick={cancel} className="ml-auto font-bold text-gray-300 underline">Cancel</button>
            )}
            {!active && unfinished > 0 && (
              <button onClick={retryUnfinished} disabled={isStarting} className="ml-auto font-bold text-blue-400 underline whitespace-nowrap">
                Run {unfinished} again
              </button>
            )}
          </div>

          <ul className="max-h-96 overflow-y-auto border border-gray-700 rounded-xl divide-y divide-gray-700">
            {job.items.map((item) => (
              <li key={item.key} className="px-3 py-2.5 text-sm">
                <div className="flex items-center gap-2">
                  {item.jiraUrl ? (
                    <a href={item.jiraUrl} target="_blank" rel="noreferrer" className="font-mono text-xs text-blue-400 underline">{item.key}</a>
                  ) : (
                    <span className="font-mono text-xs text-blue-400">{item.key}</span>
                  )}
                  <span className={item.healed?.status === 'passed' ? 'text-yellow-400' : STATUS[item.status].color}>
                    {item.healed?.status === 'passed' ? 'Passed after healing' : STATUS[item.status].label}
                  </span>
                  <span className="ml-auto text-xs text-gray-400">{seconds(item)}</span>
                </div>
                {item.summary && <p className="mt-0.5 text-xs text-gray-300 break-words">{item.summary}</p>}
                {item.error && <p className="mt-1 text-xs text-red-300 break-words">{item.error}</p>}
                {item.original && <Run title={item.healed ? 'Original script' : 'Result'} run={item.original} />}
                {item.healed && (
                  <>
                    <Run title="Healed copy" run={item.healed} />
                    <p className="mt-1 text-xs text-yellow-400 break-words">
                      Changed <code>{item.healed.originalSelector}</code> to <code>{item.healed.newSelector}</code>. {' '}
                      {item.review !== 'approved' && 'The saved script was not changed by this run.'}
                    </p>
                    {item.reviewId && item.review && (
                      <p className={`mt-1 text-xs font-bold ${REVIEW_STATUS[item.review].color}`}>
                        {REVIEW_STATUS[item.review].label}
                        {' · '}
                        <button onClick={() => openReview(item.reviewId!)} className="text-blue-400 underline">
                          {item.review === 'pending' ? 'Review' : 'Details'}
                        </button>
                      </p>
                    )}
                    {item.healed.status === 'passed' && !item.reviewId && !item.error && (
                      <p className="mt-1 text-xs text-gray-400">This run is from before reviews existed. Run the test again to review its healing.</p>
                    )}
                  </>
                )}
              </li>
            ))}
          </ul>
        </>
      )}
    </div>
  );
};
