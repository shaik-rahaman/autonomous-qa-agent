import { useEffect, useState } from 'react';
import { Button, Card, Empty, formatDate, LINK, Loading, Note, OutcomeStatus, PageHeader, Select, TABLE } from '@/components/ui';
import { RunResults } from '@/components/workspace/RunResults';
import { useEnvironments } from '@/hooks/useEnvironments';
import { isExecuting, summarize, useExecution } from '@/hooks/useExecution';
import { navigate } from '@/hooks/useRoute';
import { RepositoryScript, ScriptSummary, useScripts } from '@/hooks/useScripts';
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

const GeneratedScripts = ({ scripts, ...choice }: Choice & { scripts: ScriptSummary[] }) => (
  <div className="overflow-x-auto">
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
              {script.latestRun ? (
                <><OutcomeStatus outcome={script.latestRun.outcome} /><p className="whitespace-nowrap text-xs text-gray-400">{script.latestRun.environment} · {formatDate(script.latestRun.at)}{!script.latestRun.isCurrent && ' · before the last change'}</p></>
              ) : <span className="text-gray-400">Not run yet</span>}
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  </div>
);

const KIND: Record<RepositoryScript['kind'], string> = { generated: 'Published from this app', written: 'Written by hand', temporary: 'Temporary file' };
export const RepositoryTable = ({ scripts, ...choice }: Partial<Choice> & { scripts: RepositoryScript[] }) => {
  const { chosen, onChange } = choice;
  const isChoice = !!chosen && !!onChange;
  const runnable = scripts.filter(({ problem }) => !problem).map(({ path }) => path);
  return (
    <div className="max-h-[32rem] overflow-auto">
      <table className={TABLE}>
        <thead><tr>{isChoice && <th><Check chosen={chosen} onChange={onChange} label="Select all GitHub scripts that can be run" keys={runnable} /></th>}<th>Script</th><th>Issue</th><th>Origin</th><th>Opens</th></tr></thead>
        <tbody>
          {scripts.map((script) => (
            <tr key={script.path}>
              {isChoice && <td><Check chosen={chosen} onChange={onChange} label={`Select ${script.path}`} keys={[script.path]} disabled={!!script.problem} /></td>}
              <td className="min-w-72">
                <p className="text-gray-50">{script.titles.join(', ') || script.path.split('/').pop()}</p>
                <p className="break-all text-xs text-gray-400">{script.path}</p>
                {script.problem && <p className="mt-1 text-xs text-yellow-400">Cannot be run here: {script.problem}</p>}
              </td>
              <td className="whitespace-nowrap font-mono text-xs leading-5">{script.issueKey || '–'}</td>
              <td className="whitespace-nowrap">{KIND[script.kind]}</td>
              <td className="min-w-40 break-all text-xs leading-5">{script.addresses.join(', ') || 'The chosen environment'}</td>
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

export const ExecutionPage = () => {
  const { environments, selected: environment, error: environmentError, load: loadEnvironments, select } = useEnvironments();
  const { scripts, error, repository, repositoryError, isReadingRepository, load, loadRepository } = useScripts();
  const { job, isStarting, start } = useExecution();
  const canRun = useCan('run-tests');
  const active = isExecuting(job);
  const [chosen, setChosen] = useState<string[]>(() => useWorkspace.getState().selected);
  const [paths, setPaths] = useState<string[]>([]);

  useEffect(() => void loadEnvironments(), [loadEnvironments]);
  useEffect(() => void load(), [load, job?.id, active]);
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
        <Button kind="secondary" onClick={() => navigate('reports')}>Past runs</Button>
      </PageHeader>

      {canRun && (
        <Card>
          <div className="grid items-start gap-5 md:grid-cols-[16rem_1fr_auto]">
            <Select label="Environment" value={environment} onChange={(e) => select(e.target.value)}>
              <option value="">Choose an environment</option>
              {environments.map(({ name, baseUrl: url }) => <option key={name} value={name} disabled={!url}>{name}{!url && ' (not set up)'}</option>)}
            </Select>
            <div className="text-sm"><p className="font-medium text-gray-200">Target address</p><p className="mt-3 break-all text-gray-300">{baseUrl || 'Shown after you choose an environment'}</p></div>
            <Button className="md:mt-[1.6rem]" onClick={() => start(keys, environment, repositoryPaths)} disabled={!count || !baseUrl || active || isStarting}>
              {active || isStarting ? 'Running…' : `Run ${count} ${count === 1 ? 'script' : 'scripts'}${environment && ` in ${environment}`}`}
            </Button>
          </div>
          {environments.filter(({ problem }) => problem).map(({ name, problem }) => <p key={name} className="mt-3 text-xs text-gray-400">{name}: {problem}</p>)}
          {environmentError && <div className="mt-4"><Note kind="error">{environmentError}</Note></div>}
        </Card>
      )}

      <Progress />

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
        {repository ? (repository.scripts.length ? <RepositoryTable scripts={repository.scripts} chosen={paths} onChange={setPaths} /> : <Empty title="No scripts" text="The repository has no Playwright tests." />) : !repositoryError && <Loading text="Reading scripts from GitHub…" />}
      </Card>
    </>
  );
};
