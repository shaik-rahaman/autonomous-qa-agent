import { useState } from 'react';
import { LINK, Loading, Note, OutcomeStatus } from '@/components/ui';
import { ExecutionItem, RunRecord } from '@/hooks/useExecution';
import { useLoad } from '@/hooks/useLoad';
import { useReviews } from '@/hooks/useReviews';
import { describeConfidence, describeStrategy } from '@/utils/healing';
import { DiffView } from './DiffView';

export const FAILURE: Record<NonNullable<RunRecord['failure']>['category'], string> = {
  locator: 'Locator failure: an element was not found or not unique',
  assertion: 'Failed check: a possible application defect. It was not healed',
  application: 'Application problem: the page did not respond or blocked the action',
  script: 'Script problem: the test could not run as written',
  unknown: 'Failure of an unknown kind',
};

interface RunDetails {
  errors: string[];
  tests: { title: string; status: string; durationMs: number; steps: { title: string; durationMs: number; failed: boolean }[]; errors: string[]; logs: string[] }[];
  screenshots: { name: string; url: string }[];
}

export const duration = ({ startedAt, finishedAt }: { startedAt?: string; finishedAt?: string }) => {
  if (!startedAt || !finishedAt) return '–';
  const seconds = Math.max(1, Math.round((Date.parse(finishedAt) - Date.parse(startedAt)) / 1000));
  return seconds < 60 ? `${seconds} s` : `${Math.floor(seconds / 60)} min ${seconds % 60} s`;
};

const PRE = 'max-h-60 overflow-auto whitespace-pre-wrap break-words rounded-lg border border-gray-700 bg-gray-900 p-3 text-xs';

const Recording = ({ runId }: { runId: string }) => {
  const { data, error } = useLoad<RunDetails>(`/runs/${runId}`);
  if (error) return <Note>{error}</Note>;
  if (!data) return <Loading text="Reading the recording…" />;
  return (
    <div className="mt-2 flex flex-col gap-4">
      {data.errors.map((text) => <pre key={text} className={`${PRE} text-red-300`}>{text}</pre>)}
      {data.tests.map((test, i) => (
        <div key={i} className="flex flex-col gap-3">
          <p className="text-gray-300">{test.title} · {(test.durationMs / 1000).toFixed(1)} s</p>
          {test.steps.length > 0 && (
            <ol className="divide-y divide-gray-700 rounded-lg border border-gray-700">
              {test.steps.map((step, j) => (
                <li key={j} className={`flex gap-3 px-3 py-1.5 text-xs ${step.failed ? 'text-red-300' : 'text-gray-300'}`}>
                  <span className="min-w-0 flex-1 break-words">{step.title}{step.failed && ' – failed here'}</span>
                  <span className="tabular-nums text-gray-400">{(step.durationMs / 1000).toFixed(1)} s</span>
                </li>
              ))}
            </ol>
          )}
          {test.errors.map((text) => <pre key={text} className={`${PRE} text-red-300`}>{text}</pre>)}
          {test.logs.length > 0 && <div><p className="text-xs text-gray-400">Log</p><pre className={`${PRE} mt-1 text-gray-300`}>{test.logs.join('')}</pre></div>}
        </div>
      ))}
      {data.screenshots.length > 0 && (
        <div className="grid gap-3 sm:grid-cols-2">
          {data.screenshots.map(({ name, url }) => (
            <a key={url} href={url} target="_blank" rel="noreferrer" className="text-xs text-gray-400">
              <img src={url} alt={`Screenshot: ${name}`} loading="lazy" className="w-full rounded-lg border border-gray-700" />{name}
            </a>
          ))}
        </div>
      )}
    </div>
  );
};

const Run = ({ title, run }: { title: string; run: RunRecord }) => {
  const [isOpen, setIsOpen] = useState(false);
  const notHealed = run.failure?.message.match(/^Not healed, because .*$/m)?.[0];
  return (
    <div className="text-sm text-gray-300">
      <p className="flex flex-wrap items-center gap-x-4 gap-y-1">
        <span className="w-32 text-gray-400">{title}</span>
        <OutcomeStatus outcome={run.status} />
        <button type="button" aria-expanded={isOpen} onClick={() => setIsOpen(!isOpen)} className={LINK}>{isOpen ? 'Hide' : 'Show'} steps, log and screenshots</button>
        {run.reportUrl ? <a href={run.reportUrl} target="_blank" rel="noreferrer" className={LINK}>Playwright report</a> : <span className="text-xs text-gray-400">Report no longer kept</span>}
      </p>
      {run.failure && (
        <>
          <p className="mt-1 text-red-300">{FAILURE[run.failure.category]}</p>
          {notHealed && <p className="mt-1 break-words text-gray-300">{notHealed}</p>}
          <details className="mt-1 text-xs text-gray-400"><summary className="cursor-pointer">Error details</summary><pre className={`${PRE} mt-1`}>{run.failure.message}</pre></details>
        </>
      )}
      {isOpen && <Recording runId={run.runId} />}
    </div>
  );
};

const Healing = ({ item }: { item: ExecutionItem }) => {
  const openReview = useReviews((state) => state.open);
  const { healed, review, reviewId, source } = item;
  if (!healed) return null;
  return (
    <div className="flex flex-col gap-2 rounded-lg border border-yellow-400/40 p-4 text-sm">
      <p className="font-medium text-gray-50">Healing: 1 attempt, 1 retry</p>
      <dl className="grid gap-x-4 gap-y-1 text-gray-300 sm:grid-cols-[9rem_1fr] [&_code]:break-all [&_dt]:text-gray-400">
        <dt>Original locator</dt><dd><code>{healed.originalSelector}</code></dd>
        <dt>Replacement</dt><dd><code>{healed.newSelector}</code></dd>
        <dt>Confidence</dt><dd>{describeConfidence(healed.confidence)}{healed.strategy && ` · ${describeStrategy(healed.strategy)}`}</dd>
      </dl>
      <Run title="Retry" run={healed} />
      {item.healedDiff && <details className="text-gray-300"><summary className="cursor-pointer">Original and healed script</summary><DiffView diff={item.healedDiff} /></details>}
      {source === 'repository' && <p className="text-xs text-gray-400">Only a temporary copy was healed. The script in GitHub was not changed.</p>}
      {source !== 'repository' && review !== 'approved' && <p className="text-xs text-gray-400">The saved script was not changed by this run.</p>}
      {reviewId && review && <button type="button" onClick={() => openReview(reviewId)} className={`${LINK} self-start`}>{review === 'pending' ? 'Review healing' : 'Original and healed script, and review'}</button>}
      {!source && healed.status === 'passed' && !reviewId && !item.error && <p className="text-xs text-gray-400">This run is from before reviews existed. Run the test again to review its healing.</p>}
    </div>
  );
};

/** One entry per script: how it ended, why, and what healing did. */
export const RunResults = ({ items }: { items: ExecutionItem[] }) => (
  <ul className="divide-y divide-gray-700">
    {items.map((item) => (
      <li key={`${item.source} ${item.key}`} className="flex flex-col gap-3 px-5 py-4">
        <div className="flex flex-wrap items-baseline gap-x-4 gap-y-1">
          <div className="min-w-0 flex-1 basis-64">
            <p className="break-words text-sm font-medium text-gray-50">
              {item.jiraUrl ? <a href={item.jiraUrl} target="_blank" rel="noreferrer" className={`${LINK} font-mono text-xs`}>{item.key}</a> : <span className="break-all font-mono text-xs">{item.key}</span>}
              {item.summary && ` ${item.summary}`}
            </p>
            <p className="text-xs text-gray-400">{item.source === 'repository' ? `From GitHub${item.commit ? `, commit ${item.commit.slice(0, 7)}` : ''}` : 'Generated here'}</p>
          </div>
          <span className="text-xs tabular-nums text-gray-400">{duration(item)}</span>
          <OutcomeStatus outcome={item.outcome} />
        </div>
        {item.error && <p className="break-words text-sm text-red-300">{item.error}</p>}
        {item.original && <Run title={item.healed ? 'Original script' : 'Result'} run={item.original} />}
        <Healing item={item} />
      </li>
    ))}
  </ul>
);
