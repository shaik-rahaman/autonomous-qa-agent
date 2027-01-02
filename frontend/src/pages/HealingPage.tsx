import { useEffect, useState } from 'react';
import { Button, Card, Empty, formatDate, INPUT, LINK, Loading, Note, OutcomeStatus, PageHeader, Pager, Select, Stat, TABLE, Tabs } from '@/components/ui';
import { ReviewList } from '@/components/workspace/ReviewPanel';
import { FAILURE } from '@/components/workspace/RunResults';
import { RunRecord, useExecution } from '@/hooks/useExecution';
import { useLoad } from '@/hooks/useLoad';
import { useReviews } from '@/hooks/useReviews';
import { navigate, toHash } from '@/hooks/useRoute';
import { useCan } from '@/hooks/useSession';
import { describeConfidence, describeStrategy } from '@/utils/healing';

const PAGE_SIZE = 20;

export interface Healing {
  key: string;
  source?: 'repository';
  summary?: string;
  jobId: string;
  environment?: string;
  at?: string;
  category: NonNullable<RunRecord['failure']>['category'];
  originalSelector?: string;
  newSelector?: string;
  strategy?: string;
  confidence?: number;
  retries: number;
  /** Result of the retry */
  result?: 'passed' | 'failed';
  /** Why the retry failed as well */
  retryCategory?: Healing['category'];
  /** Why no replacement was tried */
  reason?: string;
  reviewId?: string;
  outcome: string;
}
export interface HealingHistory {
  withoutHealing: number;
  healings: Healing[];
}

const DecisionFacts = ({ healing }: { healing: Healing }) => {
  const { category, reason, originalSelector, newSelector, strategy, confidence } = healing;
  if (!newSelector) return <><p className="text-gray-50">Not healed</p><p className="text-xs text-gray-400">{reason ? `Because ${reason}` : category === 'locator' ? 'No replacement was found' : 'Only locator failures are healed. The result was left as it is'}</p></>;
  return (
    <dl className="grid grid-cols-[5.5rem_1fr] gap-x-2 gap-y-1 text-xs [&_code]:break-all [&_dt]:text-gray-400">
      <dt>Original</dt><dd><code>{originalSelector}</code></dd>
      <dt>Replacement</dt><dd><code>{newSelector}</code></dd>
      <dt>Confidence</dt><dd>{describeConfidence(confidence)}{strategy && ` · ${describeStrategy(strategy)}`}</dd>
    </dl>
  );
};

export const HealingTable = ({ healings, onReview }: { healings: Healing[]; onReview: (id: string) => void }) => (
  <div className="overflow-x-auto">
    <table className={TABLE}>
      <thead><tr><th>Script</th><th>Failure</th><th>Healing</th><th>Retries</th><th>Final result</th><th>Run</th></tr></thead>
      <tbody>
        {healings.map((healing) => (
          <tr key={`${healing.jobId} ${healing.source} ${healing.key}`}>
            <td className="min-w-44 max-w-64"><span className="break-all font-mono text-xs">{healing.key}</span><p className="text-gray-300">{healing.summary}</p></td>
            <td className="min-w-44 max-w-60">{FAILURE[healing.category]}</td>
            <td className="min-w-72"><DecisionFacts healing={healing} /></td>
            <td className="tabular-nums">{healing.retries}</td>
            <td>
              <OutcomeStatus outcome={healing.outcome} />
              {healing.retryCategory && <p className="mt-1 min-w-44 text-xs text-gray-400">The retry failed too. {FAILURE[healing.retryCategory]}</p>}
              {healing.reviewId && <button type="button" onClick={() => onReview(healing.reviewId!)} className={`${LINK} mt-1 block text-xs`}>{healing.outcome === 'passed-awaiting-review' ? 'Review healing' : 'Compare scripts'}</button>}
              {healing.source === 'repository' && healing.newSelector && <p className="mt-1 text-xs text-gray-400">Temporary copy only. The script in GitHub was not changed</p>}
            </td>
            <td className="whitespace-nowrap"><a href={toHash('reports', healing.jobId)} className={LINK}>{formatDate(healing.at)}</a><p className="text-xs text-gray-400">{healing.environment}</p></td>
          </tr>
        ))}
      </tbody>
    </table>
  </div>
);

type Kind = 'all' | 'healed' | 'not-healed';
const Attempts = ({ data }: { data: HealingHistory }) => {
  const openReview = useReviews((state) => state.open);
  const [kind, setKind] = useState<Kind>('all');
  const [text, setText] = useState('');
  const [page, setPage] = useState(0);
  const wanted = text.trim().toLowerCase();
  const found = data.healings.filter((healing) => (kind === 'all' || (kind === 'healed') === (healing.result === 'passed')) && (!wanted || `${healing.key} ${healing.summary || ''}`.toLowerCase().includes(wanted)));
  const current = Math.min(page, Math.max(0, Math.ceil(found.length / PAGE_SIZE) - 1));
  return (
    <Card flush>
      <div className="grid gap-4 border-b border-gray-700 p-5 sm:grid-cols-2">
        <label className="flex flex-col gap-1.5 text-sm font-medium text-gray-200">Issue or script<input type="search" value={text} onChange={(e) => { setText(e.target.value); setPage(0); }} placeholder="GEN-28" className={INPUT} /></label>
        <Select label="Show" value={kind} onChange={(e) => { setKind(e.target.value as Kind); setPage(0); }}><option value="all">All failures</option><option value="healed">Passed after healing</option><option value="not-healed">Still failing</option></Select>
      </div>
      {found.length ? (
        <><HealingTable healings={found.slice(current * PAGE_SIZE, (current + 1) * PAGE_SIZE)} onReview={openReview} /><Pager page={current} size={PAGE_SIZE} total={found.length} onChange={setPage} /></>
      ) : data.healings.length ? <Empty title="Nothing matches" text="Change the filters to see other failures." /> : <Empty title="No script has failed" text={data.withoutHealing ? 'Every script passed without healing.' : 'When a script fails, this page shows why and what healing did.'} action={!data.withoutHealing && <Button onClick={() => navigate('execution')}>Go to test execution</Button>} />}
    </Card>
  );
};

/** Each script counts once per run. */
export const HealingTotals = ({ data: { withoutHealing, healings } }: { data: HealingHistory }) => {
  const count = (...outcomes: string[]) => healings.filter(({ outcome }) => outcomes.includes(outcome)).length;
  const stats: [string, number, string?][] = [
    ['Passed without healing', withoutHealing, 'text-green-400'],
    ['Passed after healing', healings.filter(({ result }) => result === 'passed').length, 'text-yellow-400'],
    ['Awaiting review', count('passed-awaiting-review'), 'text-yellow-400'],
    ['Approved', count('passed-approved'), 'text-green-400'],
    ['Rejected', count('passed-rejected'), 'text-red-400'],
    ['Still failing', count('failed'), 'text-red-400'],
  ];
  return (
    <dl className="grid grid-cols-2 gap-px overflow-hidden rounded-xl border border-gray-700 bg-gray-700 sm:grid-cols-3 xl:grid-cols-6">
      {stats.map(([label, value, color]) => <Stat key={label} label={label} value={value} color={value ? color : undefined} />)}
    </dl>
  );
};

const Reviews = () => {
  const { pending, decided, error, current, open } = useReviews();
  return (
    <>
      {error && !current && <Note kind="error">{error}</Note>}
      <Card flush title="Awaiting review" text="A healed script replaces the saved one, and can be published, only after approval.">
        {pending.length ? <ReviewList reviews={pending} onOpen={open} /> : <Empty title="Nothing to review" text="Healed scripts appear here after a run." />}
      </Card>
      {decided.length > 0 && <Card flush title="Past reviews"><ReviewList reviews={decided} onOpen={open} /></Card>}
    </>
  );
};

export const HealingPage = ({ param }: { param?: string }) => {
  const { data, error, load } = useLoad<HealingHistory>('/healings');
  const pending = useReviews((state) => state.pending.length);
  const decided = useReviews((state) => state.decided.length);
  const job = useExecution((state) => state.job);
  const canOpenLab = useCan('administer');
  const isReviews = param === 'reviews';
  // A finished run adds failures, and a decision changes an outcome
  useEffect(() => void load(), [load, decided, pending, job?.status]);

  return (
    <>
      <PageHeader title="Self-Healing" text="When a locator no longer matches, the page is inspected, a replacement is tried once in a copy, and a person decides. A failed check is a possible defect and is never changed.">
        {canOpenLab && <Button kind="secondary" onClick={() => navigate('administration', 'lab')}>Open the Healing Lab</Button>}
      </PageHeader>
      {data && <HealingTotals data={data} />}
      <Tabs label="Self-Healing" value={isReviews ? 'reviews' : 'attempts'} onChange={(tab) => navigate('healing', tab === 'reviews' ? tab : undefined)} tabs={[{ id: 'attempts', label: 'Failures and healing' }, { id: 'reviews', label: 'Reviews', count: pending }]} />
      {isReviews ? <Reviews /> : error ? <Note kind="error">{error}</Note> : data ? <Attempts data={data} /> : <Loading text="Reading the healing history…" />}
    </>
  );
};
