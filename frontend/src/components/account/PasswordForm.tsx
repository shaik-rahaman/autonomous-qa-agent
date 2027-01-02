import { FormEvent, useState } from 'react';
import { useSession } from '@/hooks/useSession';
import { BUTTON, Field, Problem } from './fields';

export const PasswordForm = ({ onDone }: { onDone?: () => void }) => {
  const { user, isBusy, error, changePassword } = useSession();
  const [current, setCurrent] = useState('');
  const [next, setNext] = useState('');
  const [repeated, setRepeated] = useState('');
  const isDifferent = !!repeated && next !== repeated;

  const handleSubmit = async (event: FormEvent) => {
    event.preventDefault();
    if (next === repeated && (await changePassword(current, next))) onDone?.();
  };

  return (
    <form onSubmit={handleSubmit} className="flex flex-col gap-4">
      {/* Lets password managers save it for the right account */}
      <input type="text" autoComplete="username" value={user?.username || ''} readOnly hidden />
      <Field label="Current password" type="password" autoComplete="current-password" value={current} onChange={(e) => setCurrent(e.target.value)} />
      <Field label="New password" type="password" autoComplete="new-password" minLength={12} maxLength={128} hint="At least 12 characters" value={next} onChange={(e) => setNext(e.target.value)} />
      <Field label="Repeat new password" type="password" autoComplete="new-password" value={repeated} onChange={(e) => setRepeated(e.target.value)} />
      <Problem text={isDifferent ? 'The new passwords differ' : error} />
      <button type="submit" disabled={isBusy || isDifferent} className={BUTTON}>{isBusy ? 'Saving…' : 'Change password'}</button>
    </form>
  );
};
