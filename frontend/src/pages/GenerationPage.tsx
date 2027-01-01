import { useEffect, useState } from 'react';
import { toast } from 'react-hot-toast';
import { Button, Card, Empty, formatDate, INPUT, LINK, Loading, Note, OutcomeStatus, PageHeader, Select, Status, Tabs } from '@/components/ui';
import { moveUrl, useEnvironments } from '@/hooks/useEnvironments';
import { GenerationItem, isActive, useGeneration } from '@/hooks/useGeneration';
import { useLoad } from '@/hooks/useLoad';
import { navigate } from '@/hooks/useRoute';
import { hasChanges, ScriptSummary, useScripts } from '@/hooks/useScripts';
import { useCan } from '@/hooks/useSession';
import { useTestAgent } from '@/hooks/useTestAgent';
import { useWorkspace } from '@/hooks/useWorkspace';
import { PlainSteps } from './PlainSteps';

const STATUS: Record<GenerationItem['status'], { label: string; color: string }> = {
  queued: { label: 'Waiting', color: 'text-gray-400' },
  running: { label: 'Generating…', color: 'text-blue-400' },
  generated: { label: 'Generated', color: 'text-green-400' },
  failed: { label: 'Failed', color: 'text-red-400' },
  cancelled: { label: 'Cancelled', color: 'text-gray-400' },
};

interface ProjectContext {
  config: { file?: string; testDir?: string; browsers: string[] };
  folders: { scripts: string; gherkin: string };
  helpers: { name: string; importPath: string; signature: string }[];
  skippedHelpers: { name: string; file: string; reason: string }[];
  pageObjects: { name: string; importPath: string }[];
  fixtures?: { importPath: string; names: string[] };
  locatorOrder: string[];
  conventions: string[];
}

const ProjectConventions = () => {
  const { data, error } = useLoad<ProjectContext>('/project-context');
  return (
    <Card title="What scripts reuse" text="Read from the Playwright project each time scripts are generated.">
      {error && <Note kind="error">{error}</Note>}
      {data && (
        <dl className="grid gap-x-8 gap-y-4 text-sm md:grid-cols-2 [&_dd]:mt-1 [&_dd]:text-gray-300 [&_dt]:font-medium [&_dt]:text-gray-50">
          <div><dt>Locator order</dt><dd>{data.locatorOrder.join(', then ')}</dd></div>
          <div><dt>Configuration</dt><dd>{data.config.file || 'None found'} · {data.config.browsers.join(', ') || 'default browser'}</dd></div>
          <div><dt>Page objects</dt><dd>{data.pageObjects.map(({ name }) => name).join(', ') || 'The project has none yet. Any added to pages/ will be used.'}</dd></div>
          <div><dt>Fixtures</dt><dd>{data.fixtures ? `${data.fixtures.importPath}: ${data.fixtures.names.join(', ')}` : 'The project has none yet. Any added to fixtures/ will be used.'}</dd></div>
          <div>
            <dt>Helpers</dt>
            <dd>{['testData', ...data.helpers.map(({ name }) => name)].join(', ')}</dd>
            {data.skippedHelpers.length > 0 && (
              <dd><details><summary className="cursor-pointer text-gray-400">{data.skippedHelpers.length} not used</summary><ul className="mt-1 text-xs">{data.skippedHelpers.map(({ name, file, reason }) => <li key={file + name}><code>{name}</code> in {file}: {reason}</li>)}</ul></details></dd>
            )}
          </div>
          <div><dt>Conventions</dt><dd><ul className="list-disc pl-4">{data.conventions.map((text) => <li key={text}>{text}</li>)}</ul></dd></div>
        </dl>
      )}
    </Card>
  );
};

const Settings = ({ keys }: { keys: string[] }) => {
  const { environments, selected: environment, error, load, select } = useEnvironments();
  const { testUrl, setTestUrl } = useTestAgent();
  const { job, isStarting, error: startError, start, refresh } = useGeneration();
  const scripts = useScripts((state) => state.scripts) || [];
  useEffect(() => void load(), [load]);

  const active = isActive(job);
  const edited = scripts.filter((script) => keys.includes(script.key) && script.isEdited);
  const existing = scripts.filter((script) => keys.includes(script.key));
  const base = environments.find(({ name }) => name === environment)?.baseUrl;
  const handleStart = () => {
    const names = (edited.length ? edited : existing).map(({ key }) => key).join(', ');
    const text = edited.length ? `${names} changed since generation. The current version is kept as a backup. Generate again?` : `${names} already ${existing.length === 1 ? 'has a script' : 'have scripts'}, which will be replaced. Continue?`;
    if (existing.length === 0 || window.confirm(text)) void start(keys, testUrl, environment);
  };

  return (
    <Card>
      <div className="grid items-start gap-5 md:grid-cols-[14rem_1fr_auto]">
        <Select label="Environment" value={environment} onChange={(e) => { setTestUrl(moveUrl(testUrl, environments, e.target.value)); select(e.target.value); }} hint={base && `Base URL: ${base}`}>
          <option value="">Choose an environment</option>
          {environments.map(({ name, baseUrl }) => <option key={name} value={name} disabled={!baseUrl}>{name}{!baseUrl && ' (not set up)'}</option>)}
        </Select>
        <label className="flex flex-col gap-1.5 text-sm font-medium text-gray-200">
          Start page
          <input type="url" value={testUrl} onChange={(e) => setTestUrl(e.target.value)} placeholder="Filled in from the environment" className={INPUT} />
          <span className="text-xs font-normal text-gray-400">Scripts are written from this page and, when it has a sign-in form and test data, from the pages behind it that the steps name.</span>
        </label>
        <Button className="md:mt-[1.6rem]" onClick={handleStart} disabled={keys.length === 0 || !environment || !testUrl.trim() || active || isStarting}>
          {active || isStarting ? 'Generating…' : `${existing.length ? 'Regenerate' : 'Generate'} ${keys.length} ${keys.length === 1 ? 'script' : 'scripts'}`}
        </Button>
      </div>
      {environments.filter(({ problem }) => problem).map(({ name, problem }) => <p key={name} className="mt-3 text-xs text-gray-400">{name}: {problem}</p>)}
      {(error || startError) && <div className="mt-4"><Note kind="error">{error || startError} {active && <button type="button" onClick={refresh} className={LINK}>Check again</button>}</Note></div>}
    </Card>
  );
};

const Editor = ({ canEdit }: { canEdit: boolean }) => {
  const state = useScripts();
  const { current, draft, isSaving, openError, problems, edit, revert, save } = state;
  const [tab, setTab] = useState<'gherkin' | 'code'>('gherkin');
  const isChanged = hasChanges(state);

  const handleSave = async () => {
    const saved = await save();
    if (saved) toast.success(`Saved. The earlier version was kept as ${saved.backups?.join(', ') || 'it was'}`);
  };
  if (!current || !draft) return openError ? <div className="p-5"><Note kind="error">{openError}</Note></div> : <Loading text="Opening the script…" />;

  return (
    <div className="flex flex-col">
      <div className="flex flex-wrap items-center gap-3 px-5 pt-4">
        <div className="min-w-0 flex-1">
          <h2 className="font-semibold text-gray-50">{current.key}: {current.summary}</h2>
          <p className="text-xs text-gray-400">{current.fileName}{current.environment && ` · generated for ${current.environment}`}{current.generatedAt && ` · ${formatDate(current.generatedAt)}`}{current.isEdited && ' · changed since generation'}</p>
        </div>
        {canEdit && <><Button kind="secondary" onClick={revert} disabled={!isChanged || isSaving}>Undo changes</Button><Button onClick={handleSave} disabled={!isChanged || isSaving}>{isSaving ? 'Checking…' : 'Save'}</Button></>}
      </div>
      <div className="px-5 pt-3"><Tabs label="Files" value={tab} onChange={setTab} tabs={[{ id: 'gherkin', label: 'Gherkin' }, { id: 'code', label: 'Playwright TypeScript' }]} /></div>
      {openError && <div className="px-5 pt-4"><Note kind="error"><p>{openError}</p>{problems.length > 0 && <ul className="mt-1 list-disc pl-5">{problems.map((text) => <li key={text}>{text}</li>)}</ul>}</Note></div>}
      <textarea
        aria-label={tab === 'gherkin' ? 'Gherkin' : 'Playwright TypeScript'}
        value={draft[tab]}
        readOnly={!canEdit}
        onChange={(e) => edit({ [tab]: e.target.value })}
        spellCheck={false}
        wrap="off"
        className="m-5 h-[28rem] resize-y rounded-lg border border-gray-700 bg-gray-900 p-4 font-mono text-[13px] leading-6 text-gray-100"
      />
      {canEdit && <p className="px-5 pb-5 text-xs text-gray-400">A saved edit has to pass a run before it can be published.</p>}
    </div>
  );
};

interface ListEntry {
  key: string;
  title: string;
  item?: GenerationItem;
  script?: ScriptSummary;
}
const List = ({ entries, openKey, onOpen }: { entries: ListEntry[]; openKey?: string; onOpen: (key: string) => void }) => (
  <ul className="divide-y divide-gray-700">
    {entries.map(({ key, title, item, script }) => (
      <li key={key} className={`px-5 py-3 ${openKey === key ? 'bg-blue-600/10' : ''}`}>
        <div className="flex items-center gap-3">
          <span className="font-mono text-xs text-gray-200">{key}</span>
          <span className="ml-auto">{item ? <Status {...STATUS[item.status]} /> : <Status label={script ? 'Saved' : 'No script yet'} color={script ? 'text-green-400' : 'text-gray-400'} />}</span>
        </div>
        <p className="mt-1 break-words text-sm text-gray-100">{title || script?.summary}</p>
        {item?.error && <p className="mt-1 break-words text-xs text-red-300">{item.error}</p>}
        {!!item?.backups?.length && <p className="mt-1 break-words text-xs text-yellow-400">It had manual edits. Your version was kept as {item.backups.join(', ')}</p>}
        {!!item?.unconfirmedSteps?.length && <p className="mt-1 text-xs text-yellow-400">Check {item.unconfirmedSteps.length === 1 ? 'step' : 'steps'} {item.unconfirmedSteps.join(', ')}: they use elements that were not seen on the inspected pages</p>}
        {script && (
          <p className="mt-1 flex flex-wrap items-center gap-3 text-xs text-gray-400">
            <button type="button" onClick={() => onOpen(key)} className={LINK} aria-label={`Open ${key}`}>Open files</button>
            {script.latestRun && <span className="inline-flex items-center gap-1">Last run: <OutcomeStatus outcome={script.latestRun.outcome} /></span>}
          </p>
        )}
      </li>
    ))}
  </ul>
);

const FromJira = () => {
  const { selected, titles } = useWorkspace();
  const { job, retryFailed, cancel, isStarting } = useGeneration();
  const { scripts, error, load, open, current } = useScripts();
  const canRun = useCan('run-tests');
  const active = isActive(job);
  const [openKey, setOpenKey] = useState<string>();

  const items = job?.items || [];
  const done = items.filter(({ status }) => status === 'generated').length;
  useEffect(() => void load(), [load, job?.id, done]);

  const keys = [...new Set([...selected, ...items.map(({ key }) => key)])];
  // Without a selection there is still something to read and edit
  const entries = (keys.length ? keys : (scripts || []).map(({ key }) => key)).map((key) => ({
    key,
    title: titles[key] || '',
    item: items.find((item) => item.key === key),
    script: scripts?.find((script) => script.key === key),
  }));

  const handleOpen = (key: string) => {
    if (hasChanges(useScripts.getState()) && !window.confirm('The changes to the open script are not saved. Leave them?')) return;
    setOpenKey(key);
    void open(key);
  };
  const first = entries.find(({ script }) => script)?.key;
  useEffect(() => {
    if (!openKey && first) {
      setOpenKey(first);
      void open(first);
    }
  }, [openKey, first, open]);
  // A new generation replaces the files
  useEffect(() => {
    if (openKey && done && !hasChanges(useScripts.getState())) void open(openKey);
  }, [done]); // eslint-disable-line react-hooks/exhaustive-deps

  const unfinished = items.filter(({ status }) => status === 'failed' || status === 'cancelled').length;
  const testData = [...new Set(items.flatMap((item) => item.testData || []))].sort();

  return (
    <>
      {canRun && selected.length > 0 && <Settings keys={selected} />}
      {job && (
        <div className="flex flex-wrap items-center gap-4 text-sm text-gray-300">
          <p role="status">{done} of {items.length} generated{unfinished > 0 && `, ${unfinished} not generated`}{active && ' · the pages are inspected first, then each script is written and checked'}</p>
          {canRun && job.status === 'running' && <Button kind="secondary" onClick={cancel}>Cancel</Button>}
          {canRun && !active && unfinished > 0 && <Button kind="secondary" onClick={retryFailed} disabled={isStarting}>Retry {unfinished}</Button>}
        </div>
      )}
      {testData.length > 0 && <Note>Jira does not state these values: <span className="font-mono text-xs">{testData.join(', ')}</span>. They are read from <span className="font-mono text-xs">STAGE_TEST_DATA_…</span> or <span className="font-mono text-xs">UAT_TEST_DATA_…</span> in backend/.env when the test runs.</Note>}
      {error && <Note kind="error">{error}</Note>}
      {entries.length === 0 ? (
        <Card>{scripts ? <Empty title="No test cases selected" text="Select test cases first. Their Gherkin and Playwright files appear here." action={<Button onClick={() => navigate('test-cases')}>Select test cases</Button>} /> : <Loading text="Reading scripts…" />}</Card>
      ) : (
        <div className="grid items-start gap-6 xl:grid-cols-[24rem_1fr]">
          <Card title={keys.length ? 'Test cases' : 'Saved scripts'} text={keys.length ? undefined : 'Select test cases to generate new ones.'} flush>
            <div className="max-h-[42rem] overflow-y-auto"><List entries={entries} openKey={current?.key} onOpen={handleOpen} /></div>
          </Card>
          <Card flush>{openKey ? <Editor canEdit={canRun} /> : <Empty title="No files yet" text="Choose an environment and generate the scripts." />}</Card>
        </div>
      )}
      <ProjectConventions />
    </>
  );
};

export const GenerationPage = () => {
  const canRun = useCan('run-tests');
  const [tab, setTab] = useState<'jira' | 'plain'>('jira');
  return (
    <>
      <PageHeader title="Script Generation" text="Turns the steps of each Jira test case into a Gherkin file and a Playwright script, using the real page and the conventions of your project.">
        <Button onClick={() => navigate('execution')}>Go to test execution</Button>
      </PageHeader>
      {canRun && <Tabs label="Source" value={tab} onChange={setTab} tabs={[{ id: 'jira', label: 'From Jira test cases' }, { id: 'plain', label: 'From written steps' }]} />}
      {tab === 'jira' || !canRun ? <FromJira /> : <PlainSteps />}
    </>
  );
};
