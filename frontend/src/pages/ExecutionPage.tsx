import { ReactNode, useEffect, useState } from 'react';
import { Button, Card, Empty, formatDate, LINK, Loading, Note, OutcomeStatus, PageHeader, Status, TABLE } from '@/components/ui';
import { EnvironmentNotes, EnvironmentSelect } from '@/components/workspace/EnvironmentField';
import { RunResults } from '@/components/workspace/RunResults';
import { useEnvironments } from '@/hooks/useEnvironments';
import { isExecuting, summarize, useExecution } from '@/hooks/useExecution';
import { useJobHistory } from '@/hooks/useJobHistory';
import { navigate, toHash } from '@/hooks/useRoute';
import { LatestRun, RepositoryScript, ScriptSummary, useFreshScripts, useScripts } from '@/hooks/useScripts';
import { useCan } from '@/hooks/useSession';
import { useWorkspace } from '@/hooks/useWorkspace';
import { describeCounts } from '@/utils/outcome';

interface Choice {
  chosen: string[];
  /** Selects these, or clears them when all of them are selected */
  onChange: (chosen: string[]) => void;
}
const flip = (chosen: string[], keys: string[]) => (keys.every((key) => chosen.includes(key)) ? chosen.filter((key) => !keys.includes(key)) : [...new Set([...chosen, ...keys])]);
const Check = ({ label, keys, chosen, onChange, disabled }: Choice & { label: string; keys: string[]; disabled?: boolean }) => (
  <input type="checkbox" aria-label={label} disabled={disabled || keys.length === 0} checked={keys.length > 0 && keys.every((key) => chosen.includes(key))} onChange={() => onChange(flip(chosen, keys))} className="h-4 w-4 accent-blue-600" />
);

const Latest = ({ run, children }: { run?: LatestRun; children?: ReactNode }) =>
  run ? <><OutcomeStatus outcome={run.outcome} /><p className="whitespace-nowrap text-xs text-gray-400"><a href={toHash('reports', run.jobId)} className={LINK}>{run.environment} · {formatDate(run.at)}</a></p>{children}</> : <span className="text-gray-400">Not run yet</span>;

const GeneratedScripts = ({ scripts, ...choice }: Choice & { scripts: ScriptSummary[] }) => (
  <div className="max-h-[32rem] overflow-auto">
    <table className={TABLE}>
      <thead><tr><th><Check {...choice} label="Select all generated scripts" keys={scripts.map(({ key }) => key)} /></th><th>Issue</th><th>Script</th><th>Generated</th><th>For</th><th>Latest result</th></tr></thead>
      <tbody>
        {scripts.map((script) => (
          <tr key={script.key}>
            <td><Check {...choice} label={`Select ${script.key}`} keys={[script.key]} /></td>
            <td className="whitespace-nowrap font-mono text-xs leading-5 text-gray-200">{script.key}</td>
            <td className="min-w-60"><p className="text-gray-50">{script.summary}</p><p className="break-all text-xs text-gray-400">{script.fileName}{script.isEdited && ' · changed since generation'}</p></td>
            <td className="whitespace-nowrap">{formatDate(script.generatedAt)}</td>
            <td>{script.environment || '–'}</td>
            <td>
              <Latest run={script.latestRun}>
                {script.latestRun?.isCurrent === false && <p className="text-xs text-yellow-400">Before the last change</p>}
                {script.publishing.canPublish && <p className="text-xs text-green-400">Can be published</p>}
              </Latest>
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  </div>
);

const hostOf = (address: string) => {
  try {
    return new URL(address).host;
  } catch {
    return address;
  }
};
/** One test is shown by name. Several are counted, and listed on request */
const Titles = ({ titles, path }: Pick<RepositoryScript, 'titles' | 'path'>) => {
  const file = path.split('/').pop();
  if (titles.length < 2) return <p className="font-medium text-gray-50">{titles[0] || file}</p>;
  return (
    <>
      <p className="font-medium text-gray-50">{file}</p>
      <details className="text-xs text-gray-300"><summary className="cursor-pointer">{titles.length} tests</summary><ul className="my-1 list-disc pl-5">{titles.map((title) => <li key={title}>{title}</li>)}</ul></details>
    </>
  );
};

const KIND: Record<RepositoryScript['kind'], string> = { generated: 'Generated', written: 'Written by hand', temporary: 'Temporary file' };
export const RepositoryTable = ({ scripts, runs, ...choice }: Partial<Choice> & { scripts: RepositoryScript[]; runs: Record<string, LatestRun> }) => {
  const { chosen, onChange } = choice;
  const isChoice = !!chosen && !!onChange;
  const runnable = scripts.filter(({ problem }) => !problem).map(({ path }) => path);
  return (
    <div className="max-h-[32rem] overflow-auto">
      <table className={TABLE}>
        <thead><tr>{isChoice && <th><Check chosen={chosen} onChange={onChange} label="Select all GitHub scripts that can be run" keys={runnable} /></th>}<th>Script</th><th>Issue</th><th>Source</th><th>Runs against</th><th>Latest result</th></tr></thead>
        <tbody>
          {scripts.map((script) => (
            <tr key={script.path}>
              {isChoice && <td><Check chosen={chosen} onChange={onChange} label={`Select ${script.path}`} keys={[script.path]} disabled={!!script.problem} /></td>}
              <td className="min-w-72">
                <Titles {...script} />
                <p className="break-all text-xs text-gray-400">{script.path}</p>
                {script.problem && <p className="mt-1 text-xs text-yellow-400">Cannot be run here: {script.problem}</p>}
              </td>
              <td className="whitespace-nowrap font-mono text-xs leading-5">{script.issueKey || '–'}</td>
              <td className="whitespace-nowrap">{KIND[script.kind]}</td>
              <td className="min-w-40" title={script.addresses.join('\n') || undefined}>{[...new Set(script.addresses.map(hostOf))].join(', ') || 'Chosen environment'}</td>
              <td><Latest run={runs[script.path]} /></td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
};

const Progress = () => {
  const { job, isStarting, error, cancel, retryUnfinished, refresh } = useExecution();
  const canRun = useCan('run-tests');
  const active = isExecuting(job);
  const { outcomes, unfinished, raw } = summarize(job?.items || []);
  const finished = job?.items.filter(({ status }) => status !== 'queued' && status !== 'running').length || 0;
  return (
    <>
      {error && <Note kind="error">{error} {active && <button type="button" onClick={refresh} className={LINK}>Check again</button>}</Note>}
      {job && (
        <Card
          flush
          title={active ? `Running in ${job.environment}` : `Results in ${job.environment}`}
          text={`${formatDate(job.createdAt)} · ${job.baseUrl}`}
          action={
            <>
              {canRun && job.status === 'running' && <Button kind="danger" onClick={cancel}>Cancel</Button>}
              {canRun && !active && unfinished > 0 && <Button kind="secondary" onClick={retryUnfinished} disabled={isStarting}>Run {unfinished} again</Button>}
              {!active && <Button kind="secondary" onClick={() => navigate('reports', job.id)}>Open in Reports</Button>}
            </>
          }
        >
          <div className="border-b border-gray-700 px-5 py-4 text-sm text-gray-300">
            {active && <progress value={finished} max={job.items.length} aria-label="Scripts finished" className="mb-2 h-2 w-full accent-blue-600" />}
            <p role="status">{finished} of {job.items.length} finished: {describeCounts(outcomes)}{job.status === 'interrupted' && '. The backend stopped during this run'}</p>
            {raw && <p className="mt-1 text-xs text-gray-400">Playwright's raw count: {raw.passed} passed, {raw.failed} failed. It includes healed copies and does not show approval.</p>}
          </div>
          <RunResults items={job.items} />
        </Card>
      )}
    </>
  );
};

/** Past runs, without leaving the page. Reports has all of them. */
const RecentRuns = ({ current, finished }: { current?: string; finished: boolean }) => {
  const { jobs, load } = useJobHistory();
  useEffect(() => void load(), [load, current, finished]);
  const recent = jobs.filter(({ type, id }) => type === 'execute' && id !== current).slice(0, 5);
  if (!recent.length) return null;
  return (
    <Card flush title="Recent runs" action={<Button kind="secondary" onClick={() => navigate('reports')}>All runs</Button>}>
      <ul className="divide-y divide-gray-700 text-sm">
        {recent.map(({ id, createdAt, environment, keys, outcomes, status }) => (
          <li key={id} className="flex flex-wrap items-center gap-x-5 gap-y-1 px-5 py-2.5">
            <a href={toHash('reports', id)} className={LINK}>{formatDate(createdAt)}</a>
            <span className="text-gray-300">{environment || '–'}</span>
            <span className="min-w-0 flex-1 truncate text-xs text-gray-400" title={keys.join(', ')}>{keys.map((key) => key.split('/').pop()).join(', ')}</span>
            {status === 'running' ? <Status label="Running" color="text-blue-400" /> : <span className="text-gray-300">{describeCounts(outcomes)}</span>}
          </li>
        ))}
      </ul>
    </Card>
  );
};

export const ExecutionPage = () => {
  const { environments, selected: environment, error: environmentError, load: loadEnvironments, select } = useEnvironments();
  const { scripts, error, repository, repositoryError, isReadingRepository, repositoryRuns, loadRepository } = useScripts();
  const { job, isStarting, start } = useExecution();
  const canRun = useCan('run-tests');
  const active = isExecuting(job);
  const [chosen, setChosen] = useState<string[]>(() => useWorkspace.getState().selected);
  const [paths, setPaths] = useState<string[]>([]);

  useEffect(() => void loadEnvironments(), [loadEnvironments]);
  useFreshScripts();
  useEffect(() => {
    if (!useScripts.getState().repository) void loadRepository();
  }, [loadRepository]);

  // Only what is listed can be run
  const keys = chosen.filter((key) => scripts?.some((script) => script.key === key));
  const repositoryPaths = paths.filter((path) => repository?.scripts.some((script) => script.path === path && !script.problem));
  const count = keys.length + repositoryPaths.length;
  const baseUrl = environments.find(({ name }) => name === environment)?.baseUrl;

  return (
    <>
      <PageHeader title="Test Execution" text="Run scripts generated here, scripts from GitHub, or both. Only a locator that no longer matches is healed, once. Failed checks are always reported as they are.">
        <Button kind="secondary" onClick={() => navigate('github')}>Go to GitHub integration</Button>
      </PageHeader>

      {canRun && (
        <Card>
          <div className="grid items-start gap-5 md:grid-cols-[16rem_1fr_auto]">
            <EnvironmentSelect environments={environments} value={environment} onChange={select} />
            <div className="text-sm"><p className="font-medium text-gray-200">Target address</p><p className="mt-3 break-all text-gray-300">{baseUrl || 'Shown after you choose an environment'}</p></div>
            <Button className="md:mt-[1.6rem]" onClick={() => start(keys, environment, repositoryPaths)} disabled={!count || !baseUrl || active || isStarting}>
              {active || isStarting ? 'Running…' : `Run ${count} ${count === 1 ? 'script' : 'scripts'}${environment && ` in ${environment}`}`}
            </Button>
          </div>
          <div className="mt-4 flex flex-wrap items-center gap-x-4 gap-y-1 border-t border-gray-700 pt-4 text-sm text-gray-300">
            <p role="status">{keys.length} generated here and {repositoryPaths.length} from GitHub selected</p>
            {count > 0 && <button type="button" onClick={() => { setChosen([]); setPaths([]); }} className={LINK}>Clear selection</button>}
          </div>
          <EnvironmentNotes environments={environments} />
          {environmentError && <div className="mt-4"><Note kind="error">{environmentError}</Note></div>}
        </Card>
      )}

      <Progress />
      <RecentRuns current={job?.id} finished={!active} />

      <Card flush title="Newly generated scripts" text={`Saved on this computer. ${keys.length} selected.`}>
        {error ? <div className="p-5"><Note kind="error">{error}</Note></div> : !scripts ? <Loading text="Reading scripts…" /> : scripts.length === 0 ? (
          <Empty title="No scripts yet" text="Generate scripts from Jira test cases first." action={<Button onClick={() => navigate('generation')}>Go to script generation</Button>} />
        ) : <GeneratedScripts scripts={scripts} chosen={chosen} onChange={setChosen} />}
      </Card>

      <Card
        flush
        title="Existing automation scripts – GitHub"
        text={repository ? `${repository.repository}, ${repository.branch} at ${repository.commit.slice(0, 7)}. Runs use a temporary copy, so nothing in the repository changes. ${repositoryPaths.length} selected.` : 'Read from the configured repository.'}
        action={<Button kind="secondary" onClick={loadRepository} disabled={isReadingRepository}>{isReadingRepository ? 'Reading…' : 'Read GitHub again'}</Button>}
      >
        {repositoryError && <div className="p-5"><Note kind="error">{repositoryError}</Note></div>}
        {repository ? (repository.scripts.length ? <RepositoryTable scripts={repository.scripts} runs={repositoryRuns} chosen={paths} onChange={setPaths} /> : <Empty title="No scripts" text="The repository has no Playwright tests." />) : !repositoryError && <Loading text="Reading scripts from GitHub…" />}
      </Card>
    </>
  );
};
