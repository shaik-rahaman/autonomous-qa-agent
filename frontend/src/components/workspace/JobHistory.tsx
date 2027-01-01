import { useEffect, useState } from 'react';
import { isExecuting, useExecution } from '@/hooks/useExecution';
import { isActive, useGeneration } from '@/hooks/useGeneration';
import { JobSummary, useJobHistory } from '@/hooks/useJobHistory';
import { useWorkspace } from '@/hooks/useWorkspace';
import { describeCounts } from '@/utils/outcome';
import { ACTOR, UNVERIFIED } from './ReviewView';

const describe = ({ type, total, environment, outcomes, status }: JobSummary) => {
  const title = `${type === 'generate' ? 'Generated' : 'Ran'} ${total} ${total === 1 ? 'test case' : 'test cases'}${environment ? ` · ${environment}` : ''}`;
  const results = [describeCounts(outcomes)];
  if (status === 'interrupted') results.push('interrupted');
  return { title, results: results.join(', ') };
};

export const JobHistory = () => {
  const { jobs, error, load } = useJobHistory();
  const selected = useWorkspace((state) => state.selected);
  const execution = useExecution();
  const generation = useGeneration();
  const [onlySelected, setOnlySelected] = useState(false);

  const issueKey = onlySelected && selected.length === 1 ? selected[0] : undefined;
  const executing = isExecuting(execution.job);
  const generating = isActive(generation.job);

  // Read again whenever a job starts or ends
  useEffect(() => void load(issueKey), [load, issueKey, execution.job?.id, executing, generation.job?.id, generating]);

  if (jobs.length === 0 && !error && !issueKey) return null;

  return (
    <details className="border-t border-gray-700 pt-4 text-sm text-gray-300">
      <summary className="cursor-pointer font-bold text-white">History</summary>
      {selected.length === 1 && (
        <label className="mt-2 flex items-center gap-2 text-xs">
          <input type="checkbox" checked={onlySelected} onChange={(e) => setOnlySelected(e.target.checked)} className="accent-blue-600" />
          Only {selected[0]}
        </label>
      )}
      {error && <p role="alert" className="mt-2 text-red-300 break-words">{error}</p>}
      {jobs.length === 0 && !error && <p className="mt-2 text-xs text-gray-400">Nothing has been run or generated for {issueKey} yet.</p>}
      <ul className="mt-2 max-h-64 overflow-y-auto divide-y divide-gray-700">
        {jobs.map((job) => {
          const { title, results } = describe(job);
          return (
            <li key={job.id}>
              <button
                onClick={() => (job.type === 'execute' ? execution.open(job.id) : generation.open(job.id))}
                disabled={job.type === 'execute' ? executing : generating}
                className="w-full py-2 text-left hover:bg-gray-700/50 disabled:cursor-not-allowed disabled:hover:bg-transparent"
              >
                <span className="block font-bold text-blue-400">{title}</span>
                <span className="block text-xs text-gray-400">
                  {new Date(job.createdAt).toLocaleString()}
                  {job.actor && ` · ${ACTOR[job.actor] || job.actor}`} · {results}
                  {job.unverified && UNVERIFIED}
                </span>
              </button>
            </li>
          );
        })}
      </ul>
    </details>
  );
};
