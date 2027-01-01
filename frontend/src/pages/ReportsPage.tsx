import { useEffect, useState } from 'react';
import { Button, Card, Empty, formatDate, INPUT, LINK, Loading, Note, OutcomeStatus, PageHeader, Pager, Select, Stat, Status, TABLE, Tabs } from '@/components/ui';
import { ReviewList } from '@/components/workspace/ReviewPanel';
import { ACTOR, UNVERIFIED } from '@/components/workspace/ReviewView';
import { duration, RunResults } from '@/components/workspace/RunResults';
import { ExecutionItem, ExecutionJob, isExecuting, summarize } from '@/hooks/useExecution';
import { useGeneration } from '@/hooks/useGeneration';
import { JobSummary, useJobHistory } from '@/hooks/useJobHistory';
import { useLoad } from '@/hooks/useLoad';
import { useReviews } from '@/hooks/useReviews';
import { navigate, toHash } from '@/hooks/useRoute';
import { compareRuns } from '@/utils/compare-runs';
import { describeCounts } from '@/utils/outcome';

const PAGE_SIZE = 20;
const POLL_MS = 2000;
const STATUS: Record<JobSummary['status'], { label: string; color: string }> = {
  running: { label: 'Running', color: 'text-blue-400' },
  completed: { label: 'Finished', color: 'text-gray-300' },
  cancelled: { label: 'Cancelled', color: 'text-gray-400' },
  interrupted: { label: 'Interrupted', color: 'text-yellow-400' },
};

/** Execution and review stay separate: a healed pass is never counted as a plain one. */
export const Totals = ({ outcomes, total, job }: { outcomes: Record<string, number>; total: number; job: Pick<JobSummary, 'createdAt' | 'finishedAt' | 'environment'> }) => {
  const count = (name: string) => outcomes[name] || 0;
  const healed = Object.entries(outcomes).reduce((sum, [name, value]) => (name.startsWith('passed-') ? sum + value : sum), 0);
  return (
    <div className="grid gap-4 xl:grid-cols-[3fr_2fr]">
      {[
        { title: 'Execution', stats: [['Scripts', total], ['Passed', count('passed'), 'text-green-400'], ['Passed after healing', healed, 'text-yellow-400'], ['Failed', count('failed'), 'text-red-400'], ['Duration', duration({ startedAt: job.createdAt, finishedAt: job.finishedAt })]] },
        { title: 'Review of healed scripts', stats: [['Pending', count('passed-awaiting-review'), 'text-yellow-400'], ['Approved', count('passed-approved'), 'text-green-400'], ['Rejected', count('passed-rejected'), 'text-red-400']] },
      ].map(({ title, stats }) => (
        <section key={title}>
          <h2 className="mb-2 text-sm font-medium text-gray-300">{title}</h2>
          <dl className="grid auto-cols-fr grid-cols-2 gap-px overflow-hidden rounded-xl border border-gray-700 bg-gray-700 sm:grid-flow-col sm:grid-cols-none">
            {stats.map(([label, value, color]) => <Stat key={label} label={String(label)} value={value} color={value ? (color as string) : undefined} />)}
          </dl>
        </section>
      ))}
    </div>
  );
};

const Comparison = ({ job, other }: { job: ExecutionJob; other: ExecutionJob }) => (
  <div className="overflow-x-auto">
    <table className={TABLE}>
      <thead><tr><th>Script</th><th>{other.environment}, {formatDate(other.createdAt)}</th><th>{job.environment}, {formatDate(job.createdAt)} (this run)</th><th>Change</th></tr></thead>
      <tbody>
        {compareRuns(other.items, job.items).map(({ key, summary, before, after, change }, i) => (
          <tr key={i}>
            <td className="min-w-60"><span className="break-all font-mono text-xs">{key}</span><p className="text-gray-300">{summary}</p></td>
            {[before, after].map((item: ExecutionItem | undefined, j) => <td key={j}>{item ? <><OutcomeStatus outcome={item.outcome} /><p className="text-xs text-gray-400">{duration(item)}</p></> : '–'}</td>)}
            <td className={`whitespace-nowrap ${change === 'Now fails' ? 'text-red-400' : change === 'Now passes' ? 'text-green-400' : 'text-gray-300'}`}>{change}</td>
          </tr>
        ))}
      </tbody>
    </table>
  </div>
);

const RunPage = ({ id }: { id: string }) => {
  const { data: job, error, load } = useLoad<ExecutionJob>(`/jobs/${id}`);
  const { jobs, load: loadJobs } = useJobHistory();
  const [otherId, setOtherId] = useState('');
  const { data: other, error: otherError } = useLoad<ExecutionJob>(otherId && `/jobs/${otherId}`);
  const decided = useReviews((state) => state.decided.length);

  useEffect(() => void loadJobs(), [loadJobs]);
  // A decision changes the outcome of a healed script
  useEffect(() => void load(), [load, decided]);
  useEffect(() => {
    if (!job || !isExecuting(job)) return;
    const timer = setTimeout(() => void load(), POLL_MS);
    return () => clearTimeout(timer);
  }, [job, load]);

  const back = <a href={toHash('reports')} className={LINK}>All runs</a>;
  if (error) return <><p className="text-sm">{back}</p><Note kind="error">{error}</Note></>;
  if (!job) return <Loading text="Reading the run…" />;
  const { outcomes, raw } = summarize(job.items);
  const others = jobs.filter((entry) => entry.type === 'execute' && entry.id !== id);

  return (
    <>
      <p className="-mb-4 text-sm">{back}</p>
      <PageHeader title={`Run in ${job.environment}`} text={`${formatDate(job.createdAt)} · ${job.baseUrl}`}><Status {...STATUS[job.status]} /></PageHeader>
      <Totals outcomes={outcomes} total={job.items.length} job={job} />
      {raw && <p className="text-sm text-gray-400">Playwright's raw count: {raw.passed} passed, {raw.failed} failed. It includes healed copies and does not show approval.</p>}
      <Card flush title="Results by test case and script"><RunResults items={job.items} /></Card>
      {others.length > 0 && (
        <Card
          flush
          title="Compare with another run"
          action={
            <select aria-label="Other run" value={otherId} onChange={(e) => setOtherId(e.target.value)} className={`${INPUT} sm:w-96`}>
              <option value="">Choose a run</option>
              {others.map((entry) => <option key={entry.id} value={entry.id}>{formatDate(entry.createdAt)} · {entry.environment} · {describeCounts(entry.outcomes)}</option>)}
            </select>
          }
        >
          {otherId && (otherError ? <div className="p-5"><Note kind="error">{otherError}</Note></div> : other ? <Comparison job={job} other={other} /> : <Loading text="Reading the other run…" />)}
        </Card>
      )}
    </>
  );
};

const History = () => {
  const { jobs, error, load } = useJobHistory();
  const openGeneration = useGeneration((state) => state.open);
  const [type, setType] = useState<JobSummary['type']>('execute');
  const [environment, setEnvironment] = useState('');
  const [text, setText] = useState('');
  const [page, setPage] = useState(0);
  const [isRead, setIsRead] = useState(false);
  useEffect(() => void load().then(() => setIsRead(true)), [load]);

  const wanted = text.trim().toLowerCase();
  const found = jobs.filter((job) => job.type === type && (!environment || job.environment === environment) && (!wanted || job.keys.some((key) => key.toLowerCase().includes(wanted))));
  const names = [...new Set(jobs.map((job) => job.environment).filter((name): name is string => !!name))].sort();
  const current = Math.min(page, Math.max(0, Math.ceil(found.length / PAGE_SIZE) - 1));
  const count = (job: JobSummary, name: string) => job.outcomes[name] || 0;

  return (
    <>
      {error && <Note kind="error">{error}</Note>}
      <Card flush>
        <div className="grid gap-4 border-b border-gray-700 p-5 sm:grid-cols-3">
          <Select label="Show" value={type} onChange={(e) => { setType(e.target.value as JobSummary['type']); setPage(0); }}><option value="execute">Test runs</option><option value="generate">Script generations</option></Select>
          <Select label="Environment" value={environment} onChange={(e) => { setEnvironment(e.target.value); setPage(0); }}><option value="">All</option>{names.map((name) => <option key={name}>{name}</option>)}</Select>
          <label className="flex flex-col gap-1.5 text-sm font-medium text-gray-200">Issue or script<input type="search" value={text} onChange={(e) => { setText(e.target.value); setPage(0); }} placeholder="GEN-28" className={INPUT} /></label>
        </div>
        {!isRead ? <Loading text="Reading the history…" /> : found.length === 0 ? (
          <Empty title={jobs.length ? 'Nothing matches' : 'No runs yet'} text={jobs.length ? 'Change the filters to see other runs.' : 'Runs appear here with their results, healings and reports.'} action={!jobs.length && <Button onClick={() => navigate('execution')}>Go to test execution</Button>} />
        ) : (
          <>
            <div className="overflow-x-auto">
              <table className={TABLE}>
                <thead>
                  <tr><th>Started</th><th>Environment</th><th>Scripts</th>{type === 'execute' ? <><th>Passed</th><th>After healing</th><th>Failed</th><th>Awaiting review</th></> : <th>Result</th>}<th>Duration</th><th>By</th><th>Status</th></tr>
                </thead>
                <tbody>
                  {found.slice(current * PAGE_SIZE, (current + 1) * PAGE_SIZE).map((job) => (
                    <tr key={job.id} className="tabular-nums">
                      <td className="whitespace-nowrap">
                        {type === 'execute' ? <a href={toHash('reports', job.id)} className={LINK}>{formatDate(job.createdAt)}</a> : <button type="button" className={LINK} onClick={() => { void openGeneration(job.id); navigate('generation'); }}>{formatDate(job.createdAt)}</button>}
                        {job.unverified && <p className="text-xs text-yellow-400">{UNVERIFIED.replace(' · ', '')}</p>}
                      </td>
                      <td>{job.environment || '–'}</td>
                      <td className="min-w-32">{job.total}<p className="max-w-60 truncate text-xs text-gray-400" title={job.keys.join(', ')}>{job.keys.map((key) => key.split('/').pop()).join(', ')}</p></td>
                      {type === 'execute' ? <><td>{count(job, 'passed')}</td><td>{job.healed}</td><td className={count(job, 'failed') ? 'text-red-400' : ''}>{count(job, 'failed')}</td><td className={count(job, 'passed-awaiting-review') ? 'text-yellow-400' : ''}>{count(job, 'passed-awaiting-review')}</td></> : <td>{Object.entries(job.counts).map(([name, value]) => `${value} ${name}`).join(', ')}</td>}
                      <td className="whitespace-nowrap">{duration({ startedAt: job.createdAt, finishedAt: job.finishedAt })}</td>
                      <td>{job.actor ? ACTOR[job.actor] || job.actor : '–'}</td>
                      <td><Status {...STATUS[job.status]} /></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <Pager page={current} size={PAGE_SIZE} total={found.length} onChange={setPage} />
          </>
        )}
      </Card>
    </>
  );
};

const Reviews = () => {
  const { pending, decided, error, current, open } = useReviews();
  return (
    <>
      {error && !current && <Note kind="error">{error}</Note>}
      <Card flush title="Awaiting review" text="A healed script replaces the saved one only after approval.">
        {pending.length ? <ReviewList reviews={pending} onOpen={open} /> : <Empty title="Nothing to review" text="Healed scripts appear here after a run." />}
      </Card>
      {decided.length > 0 && <Card flush title="Past reviews"><ReviewList reviews={decided} onOpen={open} /></Card>}
    </>
  );
};

export const ReportsPage = ({ param }: { param?: string }) => {
  const pending = useReviews((state) => state.pending.length);
  const isReviews = param === 'reviews';
  if (param && !isReviews) return <RunPage key={param} id={param} />;
  return (
    <>
      <PageHeader title="Reports" text="Every run with its results, failures and healings. How a run ended and whether a healing was approved are shown separately." />
      <Tabs label="Reports" value={isReviews ? 'reviews' : 'runs'} onChange={(tab) => navigate('reports', tab === 'reviews' ? tab : undefined)} tabs={[{ id: 'runs', label: 'Runs' }, { id: 'reviews', label: 'Healing reviews', count: pending }]} />
      {isReviews ? <Reviews /> : <History />}
    </>
  );
};
