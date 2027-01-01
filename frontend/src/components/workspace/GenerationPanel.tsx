import { toast } from 'react-hot-toast';
import { moveUrl, useEnvironments } from '@/hooks/useEnvironments';
import { GenerationItem, isActive, useGeneration } from '@/hooks/useGeneration';
import { useCan } from '@/hooks/useSession';
import { useTestAgent } from '@/hooks/useTestAgent';
import { useWorkspace } from '@/hooks/useWorkspace';
import { apiService } from '@/utils/api-client';
import { EnvironmentSelect } from './EnvironmentSelect';

const STATUS: Record<GenerationItem['status'], { label: string; color: string }> = {
  queued: { label: 'Waiting', color: 'text-gray-400' },
  running: { label: 'Generating…', color: 'text-blue-400' },
  generated: { label: 'Generated', color: 'text-green-400' },
  failed: { label: 'Failed', color: 'text-red-400' },
  cancelled: { label: 'Cancelled', color: 'text-gray-400' },
};

export const GenerationPanel = () => {
  const selected = useWorkspace((state) => state.selected);
  const { job, isStarting, error, start, retryFailed, cancel, refresh } = useGeneration();
  const { testUrl, setTestUrl, setScript, isLoading } = useTestAgent();

  const { environments, selected: environment, select } = useEnvironments();

  const canRun = useCan('run-tests');
  const active = isActive(job);
  const items = job?.items || [];
  const count = (...statuses: GenerationItem['status'][]) => items.filter((item) => statuses.includes(item.status)).length;
  const unfinished = count('failed', 'cancelled');
  const testData = [...new Set(items.flatMap((item) => item.testData || []))].sort();

  const open = async (key: string) => {
    if (!job) return;
    try {
      const script = await apiService.get<{ fileName: string; code: string; gherkin: string }>(`/jobs/${job.id}/scripts/${key}`);
      setScript(script.code, script.fileName, 1, script.gherkin);
      setTestUrl(job.url);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : `Could not open ${key}`);
    }
  };

  const changeEnvironment = (name: string) => {
    setTestUrl(moveUrl(testUrl, environments, name));
    select(name);
  };

  if ((selected.length === 0 || !canRun) && !job) return null;

  return (
    <div className="flex flex-col gap-3 border-t border-gray-700 pt-4">
      {canRun && <>
      <EnvironmentSelect onChange={changeEnvironment} />
      <label className="flex flex-col gap-1.5 text-sm font-bold text-white">
        Start page URL
        <input
          type="url"
          value={testUrl}
          onChange={(e) => setTestUrl(e.target.value)}
          placeholder="https://example.com/login"
          className="w-full px-3 py-2.5 bg-gray-900 border border-gray-700 rounded-xl text-sm font-normal text-gray-200 placeholder-gray-500 focus:outline-none focus:border-blue-500 focus:ring-2 focus:ring-blue-500/40"
        />
      </label>

      <button
        onClick={() => start(selected, testUrl, environment)}
        disabled={selected.length === 0 || !testUrl.trim() || active || isStarting}
        className="px-4 py-2.5 bg-blue-600 hover:bg-blue-700 disabled:bg-gray-700 disabled:text-gray-400 disabled:cursor-not-allowed text-white text-sm font-bold rounded-xl"
      >
        {active || isStarting ? 'Generating…' : `Generate ${selected.length} ${selected.length === 1 ? 'script' : 'scripts'}`}
      </button>
      </>}

      {error && (
        <div role="alert" className="p-3 bg-red-900/30 border border-red-700 rounded-xl text-sm text-red-300">
          <p className="break-words">{error}</p>
          {active && (
            <button onClick={refresh} className="mt-2 font-bold underline">
              Check again
            </button>
          )}
        </div>
      )}

      {job && (
        <>
          <div className="flex items-center gap-3 text-sm text-gray-300">
            <p role="status">
              {count('generated')} of {items.length} generated{count('failed') > 0 && `, ${count('failed')} failed`}
            </p>
            {canRun && job.status === 'running' && (
              <button onClick={cancel} className="ml-auto font-bold text-gray-300 underline">
                Cancel
              </button>
            )}
            {canRun && !active && unfinished > 0 && (
              <button onClick={retryFailed} disabled={isStarting} className="ml-auto font-bold text-blue-400 underline">
                Retry {unfinished}
              </button>
            )}
          </div>

          <ul className="max-h-72 overflow-y-auto border border-gray-700 rounded-xl divide-y divide-gray-700">
            {items.map((item) => (
              <li key={item.key} className="px-3 py-2.5 text-sm">
                <div className="flex items-center gap-2">
                  <span className="font-mono text-xs text-blue-400">{item.key}</span>
                  <span className={STATUS[item.status].color}>{STATUS[item.status].label}</span>
                  {item.status === 'generated' && (
                    <button
                      onClick={() => open(item.key)}
                      disabled={isLoading}
                      className="ml-auto font-bold text-blue-400 underline disabled:text-gray-500"
                    >
                      Open
                    </button>
                  )}
                </div>
                {item.error && <p className="mt-1 text-xs text-red-300 break-words">{item.error}</p>}
                {!!item.backups?.length && (
                  <p className="mt-1 text-xs text-yellow-400 break-words">
                    This test case had manual edits. Your version was kept as {item.backups.join(', ')}
                  </p>
                )}
                {!!item.unconfirmedSteps?.length && (
                  <p className="mt-1 text-xs text-yellow-400">
                    Check {item.unconfirmedSteps.length === 1 ? 'step' : 'steps'} {item.unconfirmedSteps.join(', ')}: uses elements not found on the start page
                  </p>
                )}
              </li>
            ))}
          </ul>

          {testData.length > 0 && (
            <div className="text-xs text-gray-400">
              <p>Jira does not state these values. Set them in backend/.env and restart the backend before running the scripts. For a value that differs between environments, use a name such as STAGE_TEST_DATA_… instead:</p>
              <p className="mt-1 font-mono text-gray-300 break-words">{testData.map((name) => `TEST_DATA_${name}`).join(', ')}</p>
            </div>
          )}
        </>
      )}
    </div>
  );
};
