import { FormEvent, useEffect, useState } from 'react';
import { toast } from 'react-hot-toast';
import { ActivityLog, useAccounts } from '@/hooks/useAccounts';
import { Account, Role, ROLE, useSession } from '@/hooks/useSession';
import { BUTTON, Field, Problem } from './fields';

const RoleSelect = ({ value, label, disabled, onChange }: { value: Role; label: string; disabled?: boolean; onChange: (role: Role) => void }) => (
  <select
    aria-label={label}
    value={value}
    disabled={disabled}
    onChange={(e) => onChange(e.target.value as Role)}
    className="rounded-xl border border-gray-700 bg-gray-900 px-3 py-2.5 text-sm text-gray-200 focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500/40 disabled:text-gray-500"
  >
    {Object.entries(ROLE).map(([role, { label: name }]) => <option key={role} value={role}>{name}</option>)}
  </select>
);

const AccountForm = () => {
  const { isSaving, create } = useAccounts();
  const empty = { username: '', name: '', role: 'qa-engineer' as Role, password: '' };
  const [account, setAccount] = useState(empty);
  const set = (changes: Partial<typeof empty>) => setAccount({ ...account, ...changes });

  const handleSubmit = async (event: FormEvent) => {
    event.preventDefault();
    if (!(await create(account))) return;
    toast.success(`${account.username} can now sign in`);
    setAccount(empty);
  };

  return (
    <form onSubmit={handleSubmit} className="grid max-w-2xl grid-cols-2 gap-4">
      <Field label="Username" autoComplete="off" autoCapitalize="none" hint="Shown in reviews and public pull requests" value={account.username} onChange={(e) => set({ username: e.target.value })} />
      <Field label="Name" autoComplete="off" value={account.name} onChange={(e) => set({ name: e.target.value })} />
      <Field label="First password" type="password" autoComplete="new-password" minLength={12} maxLength={128} hint="At least 12 characters. Must be changed at the first sign-in" value={account.password} onChange={(e) => set({ password: e.target.value })} />
      <div className="flex flex-col gap-1.5 text-sm font-bold text-white">
        Role
        <RoleSelect label="Role" value={account.role} onChange={(role) => set({ role })} />
        <span className="text-xs font-normal text-gray-400">{ROLE[account.role].description}</span>
      </div>
      <button type="submit" disabled={isSaving} className={`${BUTTON} justify-self-start`}>Create account</button>
    </form>
  );
};

const AccountRow = ({ account, isSelf }: { account: Account; isSelf: boolean }) => {
  const { isSaving, change } = useAccounts();
  const [password, setPassword] = useState<string>();

  const handleReset = async (event: FormEvent) => {
    event.preventDefault();
    if (!(await change(account.id, { password }))) return;
    toast.success(`${account.username} must choose a new password at the next sign-in`);
    setPassword(undefined);
  };

  return (
    <li className="flex flex-wrap items-center gap-3 py-3">
      <div className="min-w-0 flex-1">
        <p className="break-words font-bold text-white">{account.name}{isSelf && ' (you)'}</p>
        <p className="break-words text-xs text-gray-400">
          {account.username}
          {!account.isActive && ' · Inactive'}
          {account.isActive && account.mustChangePassword && ' · Has not chosen a password yet'}
        </p>
      </div>
      <RoleSelect label={`Role of ${account.username}`} value={account.role} disabled={isSaving || isSelf} onChange={(role) => change(account.id, { role })} />
      {!isSelf && (
        <>
          <button onClick={() => setPassword(password === undefined ? '' : undefined)} className="font-bold text-blue-400 underline">
            {password === undefined ? 'Reset password' : 'Cancel'}
          </button>
          <button onClick={() => change(account.id, { isActive: !account.isActive })} disabled={isSaving} className="font-bold text-blue-400 underline">
            {account.isActive ? 'Deactivate' : 'Activate'}
          </button>
        </>
      )}
      {password !== undefined && (
        <form onSubmit={handleReset} className="flex w-full items-end gap-3">
          <Field label={`New password for ${account.username}`} type="password" autoComplete="new-password" minLength={12} maxLength={128} value={password} onChange={(e) => setPassword(e.target.value)} />
          <button type="submit" disabled={isSaving} className={BUTTON}>Save</button>
        </form>
      )}
    </li>
  );
};

const describe = (action: string) => action.charAt(0).toUpperCase() + action.slice(1).replace(/-/g, ' ');

export const ActivityView = ({ activity }: { activity: ActivityLog }) => (
  <section className="flex flex-col gap-2">
    <h2 className="text-lg font-bold text-white">Activity log</h2>
    {activity.problem ? (
      <Problem text={`The log does not pass its check. ${activity.problem}.`} />
    ) : (
      <p className="text-gray-400">No changed or missing entries were found.</p>
    )}
    <table className="w-full table-fixed text-left">
      <thead className="text-xs text-gray-400">
        <tr><th className="w-44 py-2">Time</th><th className="w-36">User</th><th className="w-52">Action</th><th>Details</th></tr>
      </thead>
      <tbody className="divide-y divide-gray-700">
        {activity.entries.map((entry, i) => (
          <tr key={i} className="align-top">
            <td className="py-2">{new Date(entry.at).toLocaleString()}</td>
            <td className="break-words">{entry.actor}</td>
            <td>{describe(entry.action)}</td>
            <td className="break-words">{[entry.target, entry.details].filter(Boolean).join(' · ')}</td>
          </tr>
        ))}
      </tbody>
    </table>
    {activity.total > activity.entries.length && <p className="text-gray-400">The newest {activity.entries.length} of {activity.total} entries are shown.</p>}
  </section>
);

/** Accounts and the activity log, for administrators. */
export const AdministrationPanel = () => {
  const { users, activity, error, load } = useAccounts();
  const userId = useSession((state) => state.user?.id);
  useEffect(() => void load(), [load]);

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-8 overflow-y-auto rounded-2xl border border-gray-700 bg-gray-800 p-6 text-sm text-gray-200">
      <Problem text={error} />
      <section>
        <h2 className="text-lg font-bold text-white">Accounts</h2>
        <ul className="divide-y divide-gray-700">
          {users.map((account) => <AccountRow key={account.id} account={account} isSelf={account.id === userId} />)}
        </ul>
      </section>
      <section className="flex flex-col gap-3">
        <h2 className="text-lg font-bold text-white">New account</h2>
        <AccountForm />
      </section>
      {activity && <ActivityView activity={activity} />}
    </div>
  );
};
