import { useEffect, useState } from 'react';
import { Button, Card, Empty, formatDate, LINK, Loading, Note, OutcomeStatus, PageHeader, TABLE, Tabs } from '@/components/ui';
import { AccessCheck, Publications, PullRequestDialog } from '@/components/workspace/PullRequestPanel';
import { isFinished, useGitHub } from '@/hooks/useGitHub';
import { ScriptSummary, useFreshScripts, useScripts } from '@/hooks/useScripts';
import { useCan } from '@/hooks/useSession';
import { RepositoryTable } from './ExecutionPage';

const origin = ({ publishing, isEdited }: ScriptSummary) => (publishing.outcome === 'passed-approved' ? 'Healing approved' : isEdited ? 'Changed since generation' : 'As generated');

/** This version is in a pull request that is open or merged, so there is nothing left to publish. */
const isPublished = ({ pullRequest }: ScriptSummary) => !!pullRequest?.isCurrent && pullRequest.state !== 'closed';
const isReady = (script: ScriptSummary) => script.publishing.canPublish && !isPublished(script);
const NOTE = { open: 'Waiting to be merged', merged: 'Merged', closed: 'Closed without merging' };

const Scripts = ({ scripts, chosen, canPublish, onChange }: { scripts: ScriptSummary[]; chosen: string[]; canPublish: boolean; onChange: (keys: string[]) => void }) => {
  const ready = scripts.filter(isReady).map(({ key }) => key);
  const isAll = ready.length > 0 && ready.every((key) => chosen.includes(key));
  return (
    <div className="overflow-x-auto">
      <table className={TABLE}>
        <thead><tr>{canPublish && <th><input type="checkbox" aria-label="Select all scripts that can be published" disabled={!ready.length} checked={isAll} onChange={() => onChange(isAll ? [] : ready)} className="h-4 w-4 accent-blue-600" /></th>}<th>Script</th><th>Version</th><th>Execution and review</th><th>Publishing</th></tr></thead>
        <tbody>
          {scripts.map((script) => {
            const { key, summary, fileName, latestRun, publishing, pullRequest } = script;
            return (
              <tr key={key}>
                {canPublish && <td><input type="checkbox" aria-label={`Select ${key}`} disabled={!isReady(script)} checked={chosen.includes(key) && isReady(script)} onChange={() => onChange(chosen.includes(key) ? chosen.filter((other) => other !== key) : [...chosen, key])} className="h-4 w-4 accent-blue-600" /></td>}
                <td className="min-w-60"><span className="font-mono text-xs">{key}</span><p className="text-gray-50">{summary}</p><p className="break-all text-xs text-gray-400">{fileName}</p></td>
                <td className="whitespace-nowrap">{origin(script)}</td>
                <td>{latestRun ? <><OutcomeStatus outcome={latestRun.outcome} /><p className="whitespace-nowrap text-xs text-gray-400">{latestRun.environment} · {formatDate(latestRun.at)}</p></> : <span className="text-gray-400">Not run yet</span>}</td>
                <td className="min-w-56">
                  {isPublished(script) ? <span className={pullRequest!.state === 'merged' ? 'text-green-400' : 'text-blue-400'}>{NOTE[pullRequest!.state || 'open']}</span> : publishing.canPublish ? <span className="text-green-400">Ready</span> : <span className="text-yellow-400">{publishing.problem}</span>}
                  {pullRequest && <p className="text-xs text-gray-400"><a href={pullRequest.url} target="_blank" rel="noreferrer" className={LINK}>Pull request #{pullRequest.number}</a>{!pullRequest.isCurrent && ', with an earlier version'}{!isPublished(script) && pullRequest.state && ` · ${NOTE[pullRequest.state]}`}</p>}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
};

export const GitHubPage = () => {
  const { status, publications, preview, isLoading, isPublishing, error, access, isCheckingAccess, isRefreshing, refresh, load, checkAccess, open } = useGitHub();
  const { scripts, error: scriptsError, load: loadScripts, repository, repositoryError, isReadingRepository, repositoryRuns, loadRepository } = useScripts();
  const canPublish = useCan('publish');
  const [tab, setTab] = useState<'scripts' | 'repository' | 'pull-requests'>('scripts');
  const [chosen, setChosen] = useState<string[]>([]);

  useEffect(() => void load(), [load]);
  // A run or a decision changes what can be published, also while this page is open
  useFreshScripts();
  // Publishing changes which scripts have a pull request
  useEffect(() => void loadScripts(), [loadScripts, publications]);
  useEffect(() => {
    if (tab === 'repository' && !useScripts.getState().repository) void loadRepository();
  }, [tab, loadRepository]);

  const handleRefresh = async () => {
    // A merge changes the main branch, so its list is read again when it is opened
    if (await refresh()) useScripts.setState({ repository: null });
  };
  const keys = chosen.filter((key) => scripts?.some((script) => script.key === key && isReady(script)));
  return (
    <>
      <PageHeader title="GitHub Integration" text="Publish tested scripts as a pull request. You see every change before anything is sent, and the app never merges or writes to the main branch.">
        {canPublish && <Button onClick={() => open(keys)} disabled={!keys.length || !status?.isReady || isLoading || isPublishing}>{isLoading && !preview ? 'Checking…' : keys.length ? `Review changes of ${keys.length} ${keys.length === 1 ? 'script' : 'scripts'}` : 'Review changes'}</Button>}
      </PageHeader>

      {status && (
        <Card>
          <div className="flex flex-wrap items-center justify-between gap-x-8 gap-y-3 text-sm">
            <div><p className="text-gray-400">Repository</p><p><a href={`https://github.com/${status.repository}`} target="_blank" rel="noreferrer" className={LINK}>{status.repository}</a></p></div>
            {canPublish && status.isReady && <AccessCheck repository={status.repository} access={access} isChecking={isCheckingAccess} onCheck={checkAccess} />}
            {status.problem && <p className="text-yellow-400">{status.problem}</p>}
          </div>
        </Card>
      )}
      {error && !preview && <Note kind="error">{error}</Note>}
      {!canPublish && <Note>Reviewers and administrators create pull requests. You can see what is ready and what was published.</Note>}

      <Tabs label="GitHub" value={tab} onChange={setTab} tabs={[{ id: 'scripts', label: 'Scripts on this computer', count: scripts?.length }, { id: 'repository', label: 'Scripts in GitHub', count: repository?.scripts.length }, { id: 'pull-requests', label: 'Pull requests', count: publications.filter((publication) => !isFinished(publication)).length }]} />
      {tab === 'scripts' && (
        <Card flush>
          {scriptsError ? <div className="p-5"><Note kind="error">{scriptsError}</Note></div> : !scripts ? <Loading text="Reading scripts…" /> : scripts.length ? <Scripts scripts={scripts} chosen={chosen} canPublish={canPublish} onChange={setChosen} /> : <Empty title="No scripts yet" text="Generated scripts appear here. They can be published after a passed run." />}
        </Card>
      )}
      {tab === 'repository' && (
        <Card flush title="Scripts in GitHub" text={repository ? `${repository.branch} at ${repository.commit.slice(0, 7)}${repository.temporaryCount ? ` · ${repository.temporaryCount} temporary ${repository.temporaryCount === 1 ? 'copy' : 'copies'} not shown` : ''}` : undefined} action={<Button kind="secondary" onClick={loadRepository} disabled={isReadingRepository}>{isReadingRepository ? 'Reading…' : 'Read GitHub again'}</Button>}>
          {repositoryError ? <div className="p-5"><Note kind="error">{repositoryError}</Note></div> : repository ? <RepositoryTable scripts={repository.scripts} runs={repositoryRuns} /> : <Loading text="Reading scripts from GitHub…" />}
        </Card>
      )}
      {tab === 'pull-requests' && (
        <Card title="Pull requests" text="Merge or close them on GitHub, then check their status here." action={publications.length ? <Button kind="secondary" onClick={handleRefresh} disabled={isRefreshing || !status?.isReady}>{isRefreshing ? 'Checking…' : 'Check status on GitHub'}</Button> : undefined}>{publications.length ? <Publications publications={publications} /> : <Empty title="No pull requests yet" text="Pull requests created here are listed with who confirmed them and when." />}</Card>
      )}
      <PullRequestDialog />
    </>
  );
};
