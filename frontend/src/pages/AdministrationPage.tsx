import { ReactNode, useEffect, useState } from 'react';
import { ExecuteScriptPanel } from '@/components/ExecuteScriptPanel';
import { SelfHealingLab } from '@/components/SelfHealingLab';
import { ActivityView, UsersPanel } from '@/components/account/AdministrationPanel';
import { Button, Card, Loading, Note, PageHeader, Status, TABLE, Tabs } from '@/components/ui';
import { ENVIRONMENT_STATUS, explainEnvironment } from '@/components/workspace/EnvironmentField';
import { AccessCheck } from '@/components/workspace/PullRequestPanel';
import { useAccounts } from '@/hooks/useAccounts';
import { Environment } from '@/hooks/useEnvironments';
import { useGitHub } from '@/hooks/useGitHub';
import { useLoad } from '@/hooks/useLoad';
import { navigate } from '@/hooks/useRoute';
import { Permission, Role, ROLE } from '@/hooks/useSession';
import { apiService } from '@/utils/api-client';

interface SettingsData {
  jira: { url?: string; isConfigured: boolean; testCaseFilter?: string; applicationField?: string };
  generation: { model: string; isConfigured: boolean };
  healing: { isEnabled: boolean; maxRetries: number };
  environments: (Environment & { testData: string[] })[];
  roles: Record<Role, Permission[]>;
  security: { idleHours: number; sessionHours: number; signInAttempts: number; signInWindowMinutes: number; address: string; origin?: string };
}

const TABS = [
  { id: 'connections', label: 'Connections' },
  { id: 'environments', label: 'Environments' },
  { id: 'users', label: 'Users' },
  { id: 'security', label: 'Roles and security' },
  { id: 'activity', label: 'Activity log' },
  { id: 'tools', label: 'Advanced tools' },
  { id: 'lab', label: 'Healing Lab' },
] as const;
type TabId = (typeof TABS)[number]['id'];

const Facts = ({ facts }: { facts: [string, ReactNode][] }) => (
  <dl className="grid gap-x-6 gap-y-2 text-sm sm:grid-cols-[12rem_1fr] [&_dd]:break-words [&_dd]:text-gray-200 [&_dt]:text-gray-400">{facts.map(([name, value]) => <div key={name} className="contents"><dt>{name}</dt><dd>{value}</dd></div>)}</dl>
);
const Configured = ({ is }: { is: boolean }) => <Status label={is ? 'Set up' : 'Not set up'} color={is ? 'text-green-400' : 'text-yellow-400'} />;

/** A check that runs when the person asks for it. */
const Check = ({ label, run }: { label: string; run: () => Promise<{ isReady: boolean; text: string }> }) => {
  const [result, setResult] = useState<{ isReady: boolean; text: string }>();
  const [isChecking, setIsChecking] = useState(false);
  const handleClick = async () => {
    setIsChecking(true);
    setResult(undefined);
    setResult(await run().catch((error) => ({ isReady: false, text: error instanceof Error ? error.message : 'The check failed' })));
    setIsChecking(false);
  };
  return (
    <div className="mt-4 flex flex-col items-start gap-3">
      <Button kind="secondary" onClick={handleClick} disabled={isChecking}>{isChecking ? 'Checking…' : label}</Button>
      <div role="status" className="w-full">{result && <Note kind={result.isReady ? 'success' : 'error'}>{result.text}</Note>}</div>
    </div>
  );
};

const checkJira = async () => {
  const { success, message } = await apiService.testJiraConnection();
  return { isReady: success, text: success ? 'Jira accepted the connection.' : message || 'Jira refused the connection.' };
};
const checkPlaywright = async () => {
  const { details } = await apiService.get<{ details: { ok: boolean; error?: string | null } }>('/playwright-health');
  return { isReady: details.ok, text: details.ok ? 'Playwright is installed and can run tests.' : details.error || 'Playwright is not installed completely. Run “npm install” in pw-ai-agents.' };
};

const Connections = ({ settings }: { settings: SettingsData }) => {
  const { status, access, isCheckingAccess, load, checkAccess } = useGitHub();
  useEffect(() => void load(), [load]);
  const { jira, generation, healing } = settings;
  return (
    <div className="grid items-start gap-6 lg:grid-cols-2">
      <Card title="Jira">
        <Facts facts={[['Status', <Configured is={jira.isConfigured} />], ['Address', jira.url || '–'], ['Issues shown', jira.testCaseFilter ? <code>{jira.testCaseFilter}</code> : 'All issues of the project'], ['Application field', jira.applicationField || 'Not used']]} />
        <Check label="Check Jira" run={checkJira} />
      </Card>
      <Card title="GitHub">
        {status ? <Facts facts={[['Status', <Configured is={status.isReady} />], ['Repository', status.repository], ...(status.problem ? [['Problem', status.problem] as [string, ReactNode]] : [])]} /> : <p className="text-sm text-gray-400">Reading…</p>}
        {status?.isReady && <div className="mt-4"><AccessCheck repository={status.repository} access={access} isChecking={isCheckingAccess} onCheck={checkAccess} /></div>}
      </Card>
      <Card title="MCP page inspection and browser" text="The Playwright MCP client opens the real page and reads its elements for generation and healing. It is part of the backend, so there is no separate server to connect.">
        <Facts facts={[['Self-healing', healing.isEnabled ? `On, at most ${healing.maxRetries} retry per script` : 'Off']]} />
        <Check label="Check Playwright" run={checkPlaywright} />
      </Card>
      <Card title="Language model"><Facts facts={[['Status', <Configured is={generation.isConfigured} />], ['Model', generation.model]]} /></Card>
    </div>
  );
};

const Environments = ({ environments }: Pick<SettingsData, 'environments'>) => (
  <Card flush title="Environments" text="Set in backend/.env. Only the names of test data are shown, never their values.">
    <div className="overflow-x-auto">
      <table className={TABLE}>
        <thead><tr><th>Name</th><th>Status</th><th>Base URL</th><th>What is missing</th><th>Test data</th></tr></thead>
        <tbody>{environments.map((environment) => { const { name, baseUrl, testData } = environment; return <tr key={name}><td className="font-medium text-gray-50">{name}</td><td><Status {...ENVIRONMENT_STATUS[environment.status || 'not-set-up']} /></td><td className="break-all">{baseUrl || '–'}</td><td className="min-w-60 break-words">{explainEnvironment(environment) || 'Nothing'}</td><td>{testData.join(', ') || 'None'}</td></tr>; })}</tbody>
      </table>
    </div>
  </Card>
);

const PERMISSION: Record<Permission, string> = {
  view: 'See test cases, scripts and reports',
  'run-tests': 'Generate, edit and run scripts',
  review: 'Approve or reject healed scripts',
  publish: 'Create pull requests',
  'run-pasted-scripts': 'Run pasted scripts',
  administer: 'Manage users and see settings and activity',
};
const Security = ({ roles, security }: Pick<SettingsData, 'roles' | 'security'>) => (
  <>
    <Card flush title="What each role may do" text="The backend checks this for every request.">
      <div className="overflow-x-auto">
        <table className={TABLE}>
          <thead><tr><th>Permission</th>{(Object.keys(ROLE) as Role[]).map((role) => <th key={role}>{ROLE[role].label}</th>)}</tr></thead>
          <tbody>{(Object.keys(PERMISSION) as Permission[]).map((permission) => <tr key={permission}><td className="text-gray-50">{PERMISSION[permission]}</td>{(Object.keys(ROLE) as Role[]).map((role) => <td key={role} className={roles[role].includes(permission) ? 'text-green-400' : 'text-gray-400'}>{roles[role].includes(permission) ? 'Yes' : 'No'}</td>)}</tr>)}</tbody>
        </table>
      </div>
    </Card>
    <Card title="Sign-in and network">
      <Facts facts={[['Signed out after', `${security.idleHours} h without use, ${security.sessionHours} h in any case`], ['Failed sign-ins', `Blocked after ${security.signInAttempts} in ${security.signInWindowMinutes} minutes`], ['Backend reachable from', security.address], ['Address of the app', security.origin || 'Default for local use']]} />
    </Card>
  </>
);

const PastedCodeWarning = () => <Note kind="warning">Pasted scripts run as code on the computer of the backend. Only run scripts that you have read.</Note>;
/** These older tools only have dark colours */
const DARK = { 'data-theme': 'dark', className: 'rounded-xl border border-gray-700 bg-gray-800 p-6 text-gray-200' };
const Tools = () => <><PastedCodeWarning /><div {...DARK}><ExecuteScriptPanel /></div></>;
const Lab = () => <><PastedCodeWarning /><div {...DARK}><SelfHealingLab /></div></>;

export const AdministrationPage = ({ param }: { param?: string }) => {
  const tab: TabId = TABS.find(({ id }) => id === param)?.id || 'connections';
  const { data: settings, error } = useLoad<SettingsData>('/settings');
  const { activity, error: accountsError, load } = useAccounts();
  useEffect(() => void load(), [load, tab]);

  const needsSettings = tab === 'connections' || tab === 'environments' || tab === 'security';
  return (
    <>
      <PageHeader title="Administration" text="Connections, environments, people and security. Values are changed in backend/.env, so that secrets never reach the browser." />
      <Tabs label="Administration" value={tab} onChange={(id) => navigate('administration', id)} tabs={[...TABS]} />
      {needsSettings && error && <Note kind="error">{error}</Note>}
      {needsSettings && !settings && !error && <Loading text="Reading settings…" />}
      {tab === 'connections' && settings && <Connections settings={settings} />}
      {tab === 'environments' && settings && <Environments environments={settings.environments} />}
      {tab === 'security' && settings && <Security roles={settings.roles} security={settings.security} />}
      {tab === 'users' && <UsersPanel />}
      {tab === 'activity' && (activity ? <Card><ActivityView activity={activity} /></Card> : accountsError ? <Note kind="error">{accountsError}</Note> : <Loading text="Reading the activity log…" />)}
      {tab === 'tools' && <Tools />}
      {tab === 'lab' && <Lab />}
    </>
  );
};
