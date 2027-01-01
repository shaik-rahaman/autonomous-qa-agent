import { InputHTMLAttributes, useEffect, useMemo, useRef, useState } from 'react';
import { Button, Card, Empty, INPUT, LINK, Loading, Note, PageHeader, Pager, Select, Status, TABLE } from '@/components/ui';
import { PrepareDialog } from '@/components/workspace/PrepareDialog';
import { navigate } from '@/hooks/useRoute';
import { useCan } from '@/hooks/useSession';
import { TestCase, useWorkspace } from '@/hooks/useWorkspace';

const PAGE_SIZE = 25;
type Readiness = 'all' | 'ready' | 'without-steps';
export interface Filter {
  text: string;
  status: string;
  readiness: Readiness;
}

export const filterTestCases = (testCases: TestCase[], { text, status, readiness }: Filter) => {
  const wanted = text.trim().toLowerCase();
  const found = testCases.filter(
    (testCase) =>
      (!wanted || [testCase.key, testCase.summary, testCase.description].some((value) => value?.toLowerCase().includes(wanted))) &&
      (!status || testCase.status === status) &&
      (readiness === 'all' || (readiness === 'ready') === !!testCase.isReady)
  );
  // Those that can be automated come first
  return [...found.filter(({ isReady }) => isReady), ...found.filter(({ isReady }) => !isReady)];
};

/** Shows a dash when only some are selected. */
const SelectAll = ({ isSome, ...props }: { isSome: boolean } & InputHTMLAttributes<HTMLInputElement>) => {
  const box = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (box.current) box.current.indeterminate = isSome;
  }, [isSome]);
  return <input ref={box} type="checkbox" {...props} className="h-4 w-4 accent-blue-600" />;
};

const Row = ({ testCase, isSelected, onToggle, onPrepare }: { testCase: TestCase; isSelected: boolean; onToggle: () => void; onPrepare: () => void }) => {
  const { key, summary, description, applications = [], modules, url, problem, type, priority, status, stepCount = 0, isReady } = testCase;
  const isLong = (description || '').length > 140;
  return (
    <tr className={isSelected ? 'bg-blue-600/10' : ''}>
      <td><input type="checkbox" aria-label={`Select ${key}`} checked={isSelected} disabled={!isReady} onChange={onToggle} className="mt-0.5 h-4 w-4 accent-blue-600" /></td>
      <td className="whitespace-nowrap font-mono text-xs leading-5 text-gray-200">{url ? <a href={url} target="_blank" rel="noreferrer" className={LINK}>{key}</a> : key}</td>
      <td className="min-w-72">
        <p className="font-medium text-gray-50">{summary}</p>
        {isLong ? (
          <details className="mt-1 text-xs text-gray-400"><summary className="cursor-pointer">{description!.slice(0, 120)}…</summary><p className="mt-1 whitespace-pre-wrap">{description}</p></details>
        ) : (
          description && <p className="mt-1 whitespace-pre-wrap text-xs text-gray-400">{description}</p>
        )}
      </td>
      <td>{applications.join(', ') || <span className="text-gray-500">None</span>}</td>
      <td>{modules.join(', ') || <span className="text-gray-500">None</span>}</td>
      <td>{type || '–'}</td>
      <td>{priority || '–'}</td>
      <td className="whitespace-nowrap">{status || '–'}</td>
      <td className="min-w-40">
        {isReady ? <Status label={`${stepCount} ${stepCount === 1 ? 'step' : 'steps'}`} color="text-green-400" /> : (
          <><Status label="No steps" color="text-yellow-400" /><p className="text-xs text-gray-400">{problem}</p><button type="button" onClick={onPrepare} aria-label={`Prepare ${key}`} className={`${LINK} text-xs`}>Prepare</button></>
        )}
      </td>
    </tr>
  );
};

export const TestCasesPage = () => {
  const workspace = useWorkspace();
  const { projects, projectKey, applications, hasApplications, application, modules, module, testCases, truncated, selected, isLoading, error } = workspace;
  const canRun = useCan('run-tests');
  const [filter, setFilter] = useState<Filter>({ text: '', status: '', readiness: 'all' });
  const [page, setPage] = useState(0);
  const [preparing, setPreparing] = useState<TestCase>();

  const { loadProjects, selectProject } = workspace;
  useEffect(() => {
    const start = async () => {
      const state = useWorkspace.getState();
      if (state.projects.length === 0) await loadProjects();
      // After a reload only the choice itself is known
      if (state.projectKey && state.testCases.length === 0) await selectProject(state.projectKey);
    };
    void start();
  }, [loadProjects, selectProject]);

  const change = (changes: Partial<Filter>) => {
    setFilter({ ...filter, ...changes });
    setPage(0);
  };
  const found = useMemo(() => filterTestCases(testCases, filter), [testCases, filter]);
  const ready = found.filter(({ isReady }) => isReady).map(({ key }) => key);
  const withoutSteps = testCases.filter(({ isReady }) => !isReady).length;
  const statuses = [...new Set(testCases.map(({ status }) => status).filter((status): status is string => !!status))].sort();
  const current = Math.min(page, Math.max(0, Math.ceil(found.length / PAGE_SIZE) - 1));
  const site = testCases.find(({ url }) => url)?.url;
  const isAll = ready.length > 0 && ready.every((key) => selected.includes(key));

  return (
    <>
      <PageHeader title="Jira & Test Cases" text="Choose a project, narrow it down, and select the test cases to automate.">
        <Button kind="secondary" onClick={() => void workspace.reload()} disabled={isLoading}>Read Jira again</Button>
        <Button onClick={() => navigate('generation')} disabled={selected.length === 0}>{canRun ? 'Continue to script generation' : 'Show scripts'}</Button>
      </PageHeader>

      <Card>
        <div className="mb-4 flex flex-wrap items-center gap-x-3 gap-y-1 text-sm">
          <span className="text-gray-400">Jira connection</span>
          {error && projects.length === 0 ? <Status label="Not connected" color="text-red-400" /> : projects.length ? <Status label="Connected" color="text-green-400" /> : <Status label={isLoading ? 'Connecting…' : 'No projects found'} color="text-gray-400" />}
          {projects.length > 0 && <span className="text-gray-400">{site && `${new URL(site).host} · `}{projects.length} {projects.length === 1 ? 'project' : 'projects'}</span>}
        </div>
        <div className="grid gap-5 sm:grid-cols-3">
          <Select label="Project" value={projectKey} onChange={(e) => { setPage(0); void selectProject(e.target.value); }}>
            <option value="">Choose a project</option>
            {projectKey && !projects.some(({ key }) => key === projectKey) && <option value={projectKey}>{projectKey}</option>}
            {projects.map(({ key, name }) => <option key={key} value={key}>{name} ({key})</option>)}
          </Select>
          <Select
            label="Application"
            value={application}
            disabled={!hasApplications || applications.length === 0}
            onChange={(e) => { setPage(0); void workspace.selectApplication(e.target.value); }}
            hint={projectKey && !isLoading && !hasApplications ? 'Jira has no application field set up, so the whole project is shown.' : undefined}
          >
            <option value="">{hasApplications ? 'All applications' : 'Not used in this project'}</option>
            {applications.map((name) => <option key={name}>{name}</option>)}
          </Select>
          <Select
            label="Module"
            value={module}
            disabled={modules.length === 0}
            onChange={(e) => { setPage(0); void workspace.selectModule(e.target.value); }}
            hint={projectKey && !isLoading && modules.length === 0 ? 'This project has no Jira components, so all its issues are shown.' : undefined}
          >
            <option value="">{modules.length ? 'All modules' : 'Not used in this project'}</option>
            {modules.map((name) => <option key={name}>{name}</option>)}
          </Select>
        </div>
      </Card>

      {error && <Note kind="error">{error} <button type="button" onClick={() => void workspace.reload()} className={LINK}>Try again</button></Note>}

      {!projectKey && !error && <Card>{isLoading ? <Loading text="Reading projects from Jira…" /> : <Empty title="No project chosen" text="Choose a Jira project to see its test cases." />}</Card>}
      {projectKey && (
        <Card flush>
          <div className="flex flex-wrap items-end gap-4 border-b border-gray-700 p-5">
            <label className="flex min-w-60 flex-1 flex-col gap-1.5 text-sm font-medium text-gray-200">
              Search
              <input type="search" value={filter.text} onChange={(e) => change({ text: e.target.value })} placeholder="Issue key, title or description" className={INPUT} />
            </label>
            <div className="w-44"><Select label="Status" value={filter.status} onChange={(e) => change({ status: e.target.value })}><option value="">All</option>{statuses.map((status) => <option key={status}>{status}</option>)}</Select></div>
            <div className="w-48">
              <Select label="Test steps" value={filter.readiness} onChange={(e) => change({ readiness: e.target.value as Readiness })}>
                <option value="all">All issues</option><option value="ready">With test steps</option><option value="without-steps">Without test steps</option>
              </Select>
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-x-4 gap-y-1 px-5 py-3 text-sm text-gray-400">
            <p role="status"><span className="font-semibold text-gray-50">{selected.length} selected</span> · {found.length} of {testCases.length} issues shown</p>
            <button type="button" onClick={workspace.clear} disabled={selected.length === 0} className={LINK}>Clear selection</button>
            {testCases.length > 0 && <span className="ml-auto">{testCases.length - withoutSteps} ready · {withoutSteps} without steps</span>}
          </div>
          {withoutSteps > 0 && <p className="px-5 pb-3 text-sm text-gray-400">{withoutSteps} {withoutSteps === 1 ? 'issue has' : 'issues have'} no test steps yet, so a script cannot be written from {withoutSteps === 1 ? 'it' : 'them'}. Choose “Prepare” to add them.</p>}
          {truncated && <div className="px-5 pb-3"><Note kind="warning">This project has more issues than can be listed. Choose a module to see the rest.</Note></div>}
          {isLoading ? (
            <Loading text="Reading test cases from Jira…" />
          ) : found.length === 0 ? (
            <Empty title={testCases.length ? 'Nothing matches' : 'No issues'} text={testCases.length ? 'Change the search or the filters.' : 'Jira returned no issues for this choice.'} />
          ) : (
            <>
              <div className="overflow-x-auto border-t border-gray-700">
                <table className={TABLE}>
                  <thead>
                    <tr>
                      <th><SelectAll aria-label={`Select all ${ready.length} test cases found`} isSome={!isAll && ready.some((key) => selected.includes(key))} checked={isAll} disabled={ready.length === 0} onChange={() => workspace.toggleAll(ready)} /></th>
                      <th>Issue</th><th>Title and description</th><th>Application</th><th>Module</th><th>Type</th><th>Priority</th><th>Status</th><th>Steps</th>
                    </tr>
                  </thead>
                  <tbody>
                    {found.slice(current * PAGE_SIZE, (current + 1) * PAGE_SIZE).map((testCase) => (
                      <Row key={testCase.key} testCase={testCase} isSelected={selected.includes(testCase.key)} onToggle={() => workspace.toggle(testCase.key)} onPrepare={() => setPreparing(testCase)} />
                    ))}
                  </tbody>
                </table>
              </div>
              <Pager page={current} size={PAGE_SIZE} total={found.length} onChange={setPage} />
            </>
          )}
        </Card>
      )}
      <PrepareDialog testCase={preparing} canRun={canRun} onClose={() => setPreparing(undefined)} />
    </>
  );
};
