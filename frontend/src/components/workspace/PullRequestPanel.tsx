import { useEffect, useRef } from 'react';
import { toast } from 'react-hot-toast';
import { Publication, useGitHub } from '@/hooks/useGitHub';
import { useCan } from '@/hooks/useSession';
import { useWorkspace } from '@/hooks/useWorkspace';
import { Outcome, OUTCOME } from '@/utils/outcome';
import { PullRequestView } from './PullRequestView';
import { ACTOR } from './ReviewView';

const ACTION: Record<string, string> = {
  confirmed: 'Confirmed',
  'branch-created': 'Branch and commit created',
  'branch-reused': 'Existing branch used',
  'pull-request-created': 'Pull request created',
  failed: 'Failed',
};
const STATUS = {
  running: { label: 'Creating…', color: 'text-blue-400' },
  created: { label: 'Created', color: 'text-green-400' },
  failed: { label: 'Failed', color: 'text-red-400' },
};

export const PublicationEntry = ({ publication }: { publication: Publication }) => (
  <li className="py-2">
    <details>
      <summary className="cursor-pointer break-words">
        <span className={`font-bold ${STATUS[publication.status].color}`}>{STATUS[publication.status].label}</span> · {publication.title}
      </summary>
      <div className="mt-1 flex flex-col gap-1 break-words text-xs text-gray-400">
        {publication.pullRequest && (
          <a href={publication.pullRequest.url} target="_blank" rel="noreferrer" className="font-bold text-blue-400 underline">
            Open pull request #{publication.pullRequest.number}
          </a>
        )}
        <p>Branch: <code className="break-all">{publication.branch}</code></p>
        {publication.commit && <p>Commit: <code>{publication.commit.slice(0, 7)}</code></p>}
        <ul>
          {publication.tests.map(({ issueKey, files, evidence }) => (
            <li key={issueKey}>
              {issueKey}: {OUTCOME[evidence.outcome as Outcome]?.label || evidence.outcome} · {files.map(({ path }) => path.split('/').pop()).join(', ')}
            </li>
          ))}
        </ul>
        <ol>
          {publication.history.map((entry, i) => (
            <li key={i}>
              {new Date(entry.at).toLocaleString()} · {ACTOR[entry.actor] || entry.actor} · <span className="font-bold">{ACTION[entry.action] || entry.action}</span>
              {entry.comment && `: ${entry.comment}`}
            </li>
          ))}
        </ol>
      </div>
    </details>
  </li>
);

/** Checks the token with GitHub. Which repositories it covers can only be seen on GitHub. */
export const AccessCheck = ({ repository, access, isChecking, onCheck }: { repository: string; access: { isReady: boolean; problem?: string } | null; isChecking: boolean; onCheck: () => void }) => (
  <div className="text-xs">
    <button onClick={onCheck} disabled={isChecking} className="text-blue-400 underline disabled:text-gray-400">
      {isChecking ? 'Checking GitHub access…' : 'Check GitHub access'}
    </button>
    <div role="status" className="break-words">
      {access?.isReady && (
        <p className="text-green-400">
          The token can create branches and pull requests in {repository}. GitHub does not tell the app which other repositories it covers, so check there that only this one is selected.
        </p>
      )}
      {access?.problem && <p className="text-yellow-400">{access.problem}</p>}
    </div>
  </div>
);

/** Publishes tested scripts as a pull request, and lists those created so far. */
export const PullRequestPanel = () => {
  const selected = useWorkspace((state) => state.selected);
  const { status, publications, preview, excluded, isLoading, isPublishing, error, access, isCheckingAccess, load, checkAccess, open, toggle, publish, close } = useGitHub();
  const canPublish = useCan('publish');
  const dialog = useRef<HTMLDialogElement>(null);

  useEffect(() => void load(), [load]);
  useEffect(() => {
    if (preview && !dialog.current?.open) dialog.current?.showModal();
    if (!preview) dialog.current?.close();
  }, [preview]);

  const handlePublish = async () => {
    const created = await publish();
    if (created?.pullRequest) toast.success(`Pull request #${created.pullRequest.number} was created`);
  };

  if ((selected.length === 0 || !canPublish) && publications.length === 0) return null;

  return (
    <>
      <div className="flex flex-col gap-2 border-t border-gray-700 pt-4 text-sm text-gray-300">
        {canPublish && selected.length > 0 && (
          <button
            onClick={() => open(selected)}
            disabled={!status?.isReady || isLoading || isPublishing}
            className="rounded-xl bg-blue-600 px-4 py-2.5 font-bold text-white hover:bg-blue-700 disabled:cursor-not-allowed disabled:bg-gray-700 disabled:text-gray-400"
          >
            {isLoading && !preview ? 'Checking…' : `Preview pull request with ${selected.length} ${selected.length === 1 ? 'test' : 'tests'}`}
          </button>
        )}
        {canPublish && status?.problem && <p className="break-words text-xs text-yellow-400">{status.problem}</p>}
        {canPublish && status?.isReady && <AccessCheck repository={status.repository} access={access} isChecking={isCheckingAccess} onCheck={checkAccess} />}
        {error && !preview && <p role="alert" className="break-words text-red-300">{error}</p>}
        {publications.length > 0 && (
          <details>
            <summary className="cursor-pointer font-bold text-white">Pull requests ({publications.length})</summary>
            <ul className="mt-1 max-h-72 divide-y divide-gray-700 overflow-y-auto">
              {publications.map((publication) => <PublicationEntry key={publication.id} publication={publication} />)}
            </ul>
          </details>
        )}
      </div>

      <dialog
        ref={dialog}
        // Escape must not hide a pull request that is being created
        onCancel={(e) => isPublishing && e.preventDefault()}
        onClose={close}
        aria-labelledby="pull-request-title"
        className="w-full max-w-4xl rounded-2xl border border-gray-700 bg-gray-800 p-0 backdrop:bg-black/60"
      >
        {preview && (
          <PullRequestView
            preview={preview}
            excluded={excluded}
            isLoading={isLoading}
            isPublishing={isPublishing}
            error={error}
            onToggle={toggle}
            onPublish={handlePublish}
            onClose={close}
          />
        )}
      </dialog>
    </>
  );
};
