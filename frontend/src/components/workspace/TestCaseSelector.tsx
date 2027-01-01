import { useEffect, useState } from 'react';
import { toast } from 'react-hot-toast';
import { useCan } from '@/hooks/useSession';
import { useTestAgent } from '@/hooks/useTestAgent';
import { useWorkspace } from '@/hooks/useWorkspace';
import { apiService } from '@/utils/api-client';
import { ExecutionJobPanel } from './ExecutionJobPanel';
import { GenerationPanel } from './GenerationPanel';
import { JobHistory } from './JobHistory';
import { PullRequestPanel } from './PullRequestPanel';
import { ReviewPanel } from './ReviewPanel';

interface SelectProps {
  label: string;
  value: string;
  placeholder: string;
  options: { value: string; label: string }[];
  onChange: (value: string) => void;
}

const Select = ({ label, value, placeholder, options, onChange }: SelectProps) => (
  <label className="flex flex-col gap-1.5 text-sm font-bold text-white">
    {label}
    <select
      value={value}
      onChange={(e) => onChange(e.target.value)}
      className="w-full px-3 py-2.5 bg-gray-900 border border-gray-700 rounded-xl text-sm font-normal text-gray-200 focus:outline-none focus:border-blue-500 focus:ring-2 focus:ring-blue-500/40"
    >
      <option value="">{placeholder}</option>
      {options.map((option) => (
        <option key={option.value} value={option.value}>
          {option.label}
        </option>
      ))}
    </select>
  </label>
);

const named = (values: string[]) => values.map((value) => ({ value, label: value }));

export const TestCaseSelector = () => {
  const workspace = useWorkspace();
  const { projects, projectKey, applications, modules, testCases, truncated, selected, isLoading, error, loadProjects } = workspace;
  const setTestSteps = useTestAgent((state) => state.setTestSteps);
  const canRun = useCan('run-tests');
  const [isFetchingSteps, setIsFetchingSteps] = useState(false);

  useEffect(() => {
    // The choices are kept when switching between features
    if (useWorkspace.getState().projects.length === 0) void loadProjects();
  }, [loadProjects]);

  const applySteps = async () => {
    const [issueKey] = selected;
    setIsFetchingSteps(true);
    try {
      const { transformed } = await apiService.post<{ transformed: { normalizedSteps: string[] } }>('/jira/fetch-issue', { issueKey });
      setTestSteps(transformed.normalizedSteps.join('\n'));
      toast.success(`Steps of ${issueKey} added to Test Input`);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : `Could not read ${issueKey}`);
    } finally {
      setIsFetchingSteps(false);
    }
  };

  const allSelected = testCases.length > 0 && selected.length === testCases.length;

  return (
    <div className="flex flex-col gap-4">
      <Select
        label="Project"
        value={projectKey}
        placeholder="Choose a project"
        options={projects.map(({ key, name }) => ({ value: key, label: `${name} (${key})` }))}
        onChange={workspace.selectProject}
      />

      {/* Shown only when Jira has real values for them */}
      {applications.length > 0 && (
        <Select
          label="Application"
          value={workspace.application}
          placeholder="All applications"
          options={named(applications)}
          onChange={workspace.selectApplication}
        />
      )}
      {modules.length > 0 && (
        <Select
          label="Module"
          value={workspace.module}
          placeholder="All modules"
          options={named(modules)}
          onChange={workspace.selectModule}
        />
      )}

      {isLoading && <p role="status" className="text-sm text-gray-400">Loading from Jira…</p>}

      {error && (
        <div role="alert" className="p-3 bg-red-900/30 border border-red-700 rounded-xl text-sm text-red-300">
          <p className="break-words">{error}</p>
          <button onClick={workspace.reload} className="mt-2 font-bold underline">
            Try again
          </button>
        </div>
      )}

      {projectKey && !isLoading && !error && testCases.length === 0 && (
        <p className="text-sm text-gray-400">
          No test cases found. Issues need the test case label in Jira to appear here (default: <code>test-case</code>).
        </p>
      )}

      {testCases.length > 0 && (
        <>
          <div className="border border-gray-700 rounded-xl overflow-hidden">
            <label className="flex items-center gap-3 px-3 py-2.5 bg-gray-900 border-b border-gray-700 text-sm font-bold text-white cursor-pointer">
              <input
                type="checkbox"
                checked={allSelected}
                ref={(input) => {
                  if (input) input.indeterminate = selected.length > 0 && !allSelected;
                }}
                onChange={workspace.toggleAll}
                className="w-4 h-4 accent-blue-600"
              />
              Select all
              <span className="ml-auto text-xs font-normal text-gray-400">
                {selected.length} of {testCases.length} selected
              </span>
            </label>
            <ul className="max-h-64 overflow-y-auto divide-y divide-gray-700">
              {testCases.map((testCase) => (
                <li key={testCase.key}>
                  <label className="flex items-start gap-3 px-3 py-2.5 hover:bg-gray-700/50 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={selected.includes(testCase.key)}
                      onChange={() => workspace.toggle(testCase.key)}
                      className="w-4 h-4 mt-0.5 accent-blue-600 flex-shrink-0"
                    />
                    <span className="min-w-0 text-sm text-gray-200 break-words">
                      <span className="font-mono text-xs text-blue-400">{testCase.key}</span> {testCase.summary}
                      <span className="block text-xs text-gray-400">
                        {[testCase.status, testCase.priority, ...testCase.modules].filter(Boolean).join(' · ')}
                      </span>
                    </span>
                  </label>
                </li>
              ))}
            </ul>
          </div>

          {truncated && (
            <p className="text-xs text-yellow-400">
              Only the first {testCases.length} test cases are listed. “Select all” selects just these.
            </p>
          )}

          {canRun && <button
            onClick={applySteps}
            disabled={selected.length !== 1 || isFetchingSteps}
            className="px-4 py-2.5 bg-blue-600 hover:bg-blue-700 disabled:bg-gray-700 disabled:text-gray-400 disabled:cursor-not-allowed text-white text-sm font-bold rounded-xl"
          >
            {isFetchingSteps ? 'Reading steps…' : 'Use steps in Test Input'}
          </button>}
        </>
      )}

      <GenerationPanel />
      <ExecutionJobPanel />
      <ReviewPanel />
      <PullRequestPanel />
      <JobHistory />
    </div>
  );
};
