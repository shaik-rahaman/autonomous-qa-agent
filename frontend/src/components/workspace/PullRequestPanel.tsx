import { useEffect, useRef } from 'react';
import { toast } from 'react-hot-toast';
import { Publication, useGitHub } from '@/hooks/useGitHub';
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

/** The preview and confirmation of a pull request. Open while there is a preview. */
export const PullRequestDialog = () => {
  const { preview, excluded, isLoading, isPublishing, error, toggle, publish, close } = useGitHub();
  const dialog = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    if (preview && !dialog.current?.open) dialog.current?.showModal();
    if (!preview) dialog.current?.close();
  }, [preview]);

  const handlePublish = async () => {
    const created = await publish();
    if (created?.pullRequest) toast.success(`Pull request #${created.pullRequest.number} was created`);
  };

  return (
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
  );
};
