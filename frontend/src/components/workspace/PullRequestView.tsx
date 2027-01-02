import { useState } from 'react';
import { Preview, PreviewItem } from '@/hooks/useGitHub';
import { Outcome, OUTCOME } from '@/utils/outcome';
import { DiffView } from './DiffView';

const CHANGE = { added: 'New file', changed: 'Changed', unchanged: 'Already published' };

interface PullRequestViewProps {
  preview: Preview;
  /** Left out by the person */
  excluded: PreviewItem[];
  isLoading: boolean;
  isPublishing: boolean;
  error: string | null;
  onToggle: (issueKey: string) => void;
  onPublish: () => void;
  onClose: () => void;
}

const Item = ({ item, isIncluded, isDisabled, onToggle }: { item: PreviewItem; isIncluded: boolean; isDisabled: boolean; onToggle: () => void }) => {
  const outcome = item.outcome ? OUTCOME[item.outcome as Outcome] : undefined;
  return (
    <li className="p-3">
      <label className="flex items-start gap-3">
        <input
          type="checkbox"
          checked={isIncluded && !item.problem}
          disabled={isDisabled || !!item.problem}
          onChange={onToggle}
          className="mt-0.5 h-4 w-4 flex-shrink-0 accent-blue-600"
        />
        <span className="min-w-0 break-words">
          <span className="font-mono text-xs text-blue-400">{item.issueKey}</span> {item.summary}
          <span className="block text-xs text-gray-400">
            {outcome && <span className={`font-bold ${outcome.color}`}>{outcome.label}</span>}
            {item.evidence && (
              <>
                {item.evidence.environment && ` · ${item.evidence.environment}`}
                {item.evidence.ranAt && ` · ${new Date(item.evidence.ranAt).toLocaleString()}`}
                {` · Playwright's raw count: ${item.evidence.playwright.passed} passed, ${item.evidence.playwright.failed} failed`}
              </>
            )}
          </span>
          {item.problem && <span className="block text-xs text-yellow-400">Not included: {item.problem}</span>}
        </span>
      </label>
      {isIncluded &&
        item.files.map((file) => (
          <details key={file.path} open={!item.problem && file.change !== 'unchanged'} className="mt-2 pl-7 text-xs">
            <summary className="cursor-pointer break-all text-gray-300">
              {CHANGE[file.change]}: <code>{file.path}</code>
            </summary>
            {file.secrets.map(({ line, kind }) => (
              <p key={`${line} ${kind}`} className="mt-1 text-red-300">Line {line}: {kind}</p>
            ))}
            {file.diff && <DiffView diff={file.diff} />}
          </details>
        ))}
    </li>
  );
};

/** Everything a pull request would contain, and the confirmation. */
export const PullRequestView = ({ preview, excluded, isLoading, isPublishing, error, onToggle, onPublish, onClose }: PullRequestViewProps) => {
  // A confirmation is for one preview only
  const [confirmedId, setConfirmedId] = useState<string>();
  const isBusy = isLoading || isPublishing;
  const files = preview.items.filter(({ problem }) => !problem).flatMap((item) => item.files);
  const count = preview.items.filter(({ problem }) => !problem).length;
  const isConfirmed = !!preview.id && confirmedId === preview.id;

  return (
    <div className="flex flex-col gap-4 p-6 text-sm text-gray-200">
      <div className="flex items-start gap-4">
        <div className="min-w-0">
          <h2 id="pull-request-title" className="text-lg font-bold text-gray-50">New pull request</h2>
          <dl className="mt-2 grid grid-cols-[8rem_1fr] gap-x-4 gap-y-1 break-words [&_dt]:text-gray-400">
            <dt>Repository</dt><dd>{preview.repository}</dd>
            {preview.branch && <><dt>Feature branch</dt><dd><code>{preview.branch}</code></dd></>}
            <dt>Target branch</dt><dd><code>{preview.baseBranch}</code>, only through the pull request</dd>
            {files.length > 0 && <><dt>Credentials</dt><dd>{files.some(({ secrets }) => secrets.length) ? <span className="text-red-300">Found, see below</span> : `None found in ${files.length} ${files.length === 1 ? 'file' : 'files'}`}</dd></>}
          </dl>
        </div>
        <button onClick={onClose} disabled={isPublishing} className="ml-auto font-bold text-gray-300 underline">Close</button>
      </div>

      <ul className="divide-y divide-gray-700 rounded-xl border border-gray-700">
        {preview.items.map((item) => (
          <Item key={item.issueKey} item={item} isIncluded isDisabled={isBusy || preview.items.length === 1} onToggle={() => onToggle(item.issueKey)} />
        ))}
        {excluded.map((item) => (
          <Item key={item.issueKey} item={item} isIncluded={false} isDisabled={isBusy} onToggle={() => onToggle(item.issueKey)} />
        ))}
      </ul>

      {preview.title && (
        <section>
          <h3 className="font-bold text-gray-50">{preview.title}</h3>
          <pre className="mt-1 max-h-60 overflow-auto whitespace-pre-wrap break-words rounded-xl border border-gray-700 bg-gray-900 p-3 text-xs text-gray-300">{preview.body}</pre>
        </section>
      )}

      {preview.commitMessage && (
        <section>
          <h3 className="font-bold text-gray-50">Commit message</h3>
          <pre className="mt-1 whitespace-pre-wrap break-words rounded-xl border border-gray-700 bg-gray-900 p-3 text-xs text-gray-300">{preview.commitMessage}</pre>
        </section>
      )}

      {preview.problem && (
        <p className="break-words text-yellow-400">
          {preview.problem}.{' '}
          {preview.existing && (
            <a href={preview.existing.url} target="_blank" rel="noreferrer" className="font-bold text-blue-400 underline">Open #{preview.existing.number}</a>
          )}
        </p>
      )}
      {error && <p role="alert" className="break-words rounded-xl border border-red-700 bg-red-900/30 p-3 text-red-300">{error}</p>}

      {count === 0 ? (
        <p className="text-gray-400">None of these tests can be published yet.</p>
      ) : (
        !preview.problem && (
          <>
            <label className="flex items-start gap-3">
              <input
                type="checkbox"
                checked={isConfirmed}
                disabled={isBusy}
                onChange={(e) => setConfirmedId(e.target.checked ? preview.id : undefined)}
                className="mt-0.5 h-4 w-4 flex-shrink-0 accent-blue-600"
              />
              I have checked these changes and want to publish them to {preview.repository}
            </label>
            <button
              onClick={onPublish}
              disabled={!isConfirmed || isBusy}
              className="self-start rounded-xl bg-green-700 px-4 py-2.5 font-bold text-white hover:bg-green-800 disabled:cursor-not-allowed disabled:bg-gray-700 disabled:text-gray-400"
            >
              {isPublishing ? 'Creating…' : isLoading ? 'Checking…' : `Create pull request with ${count} ${count === 1 ? 'test' : 'tests'}`}
            </button>
          </>
        )
      )}
    </div>
  );
};
