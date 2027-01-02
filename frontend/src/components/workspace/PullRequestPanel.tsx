import { useEffect, useRef } from 'react';
import { toast } from 'react-hot-toast';
import { isFinished, Publication, useGitHub } from '@/hooks/useGitHub';
import { formatDate, LINK, Status } from '@/components/ui';
import { Outcome, OUTCOME } from '@/utils/outcome';
import { PullRequestView } from './PullRequestView';
import { ACTOR } from './ReviewView';

const ACTION: Record<string, string> = {
  confirmed: 'Confirmed',
  'branch-created': 'Branch and commit created',
  'branch-reused': 'Existing branch used',
  'pull-request-created': 'Pull request created',
  merged: 'Merged',
  closed: 'Closed without merging',
  reopened: 'Opened again',
  failed: 'Failed',
};
const STATUS = {
  running: { label: 'Creating…', color: 'text-blue-400' },
  failed: { label: 'Failed', color: 'text-red-400' },
  open: { label: 'Open', color: 'text-blue-400' },
  merged: { label: 'Merged', color: 'text-green-400' },
  closed: { label: 'Closed without merging', color: 'text-gray-400' },
};
const statusOf = ({ status, pullRequest }: Publication) => STATUS[status === 'created' ? pullRequest?.state || 'open' : status];

export const PublicationEntry = ({ publication }: { publication: Publication }) => {
  const { title, pullRequest, branch, commit, tests, history, createdAt } = publication;
  const { label, color } = statusOf(publication);
  const person = history.find(({ action }) => action === 'confirmed')?.actor;
  return (
    <li className="py-4 first:pt-0 last:pb-0">
      <div className="flex flex-wrap items-start justify-between gap-x-6 gap-y-2">
        <div className="min-w-0">
          <p className="break-words font-medium text-gray-50">{title}</p>
          <p className="mt-0.5 text-xs text-gray-400">{[pullRequest && `#${pullRequest.number}`, `created ${formatDate(createdAt)}`, person && `by ${ACTOR[person] || person}`].filter(Boolean).join(' · ')}</p>
        </div>
        <div className="flex items-center gap-4">
          <Status label={label} color={color} />
          {pullRequest && <a href={pullRequest.url} target="_blank" rel="noreferrer" className={LINK}>View on GitHub</a>}
        </div>
      </div>
      <details className="mt-2 text-xs text-gray-400">
        <summary className="cursor-pointer">Details and history</summary>
        <dl className="mt-2 grid grid-cols-[6rem_1fr] gap-x-4 gap-y-1 break-words [&_dd]:text-gray-200">
          <dt>Branch</dt><dd><code className="break-all">{branch}</code></dd>
          {commit && <><dt>Commit</dt><dd><code>{commit.slice(0, 7)}</code></dd></>}
          <dt>Tests</dt>
          <dd>
            {tests.map(({ issueKey, files, evidence }) => (
              <p key={issueKey}>{issueKey}: {OUTCOME[evidence.outcome as Outcome]?.label || evidence.outcome} · {files.map(({ path }) => path.split('/').pop()).join(', ')}</p>
            ))}
          </dd>
        </dl>
        <ol className="mt-3 flex flex-col gap-1.5 border-l border-gray-700 pl-4">
          {history.map((entry, i) => (
            <li key={i} className="break-words">
              <span className="font-medium text-gray-200">{ACTION[entry.action] || entry.action}</span>
              {entry.comment && <span className="break-all"> · {entry.comment}</span>}
              <span> · {ACTOR[entry.actor] || entry.actor} · {formatDate(entry.at)}</span>
            </li>
          ))}
        </ol>
      </details>
    </li>
  );
};

const List = ({ publications }: { publications: Publication[] }) => (
  <ul className="divide-y divide-gray-700 text-sm">{publications.map((publication) => <PublicationEntry key={publication.id} publication={publication} />)}</ul>
);

/** Open pull requests first. Finished ones stay as the record of who published what. */
export const Publications = ({ publications }: { publications: Publication[] }) => {
  const open = publications.filter((publication) => !isFinished(publication));
  const finished = publications.filter(isFinished);
  return (
    <div className="flex flex-col gap-4">
      {open.length ? <List publications={open} /> : <p className="text-sm text-gray-400">No pull request is waiting to be merged.</p>}
      {finished.length > 0 && (
        <details className="border-t border-gray-700 pt-4">
          <summary className="cursor-pointer text-sm font-medium text-gray-200">Finished ({finished.length})</summary>
          <div className="mt-2"><List publications={finished} /></div>
        </details>
      )}
    </div>
  );
};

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
