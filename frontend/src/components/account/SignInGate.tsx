import { FormEvent, ReactNode, useEffect, useState } from 'react';
import { useSession } from '@/hooks/useSession';
import { BUTTON, Field, Problem } from './fields';
import { PasswordForm } from './PasswordForm';

const Page = ({ title, text, children }: { title: string; text?: string; children?: ReactNode }) => (
  <main className="flex min-h-screen items-center justify-center bg-gray-900 p-6 text-gray-200">
    <div className="flex w-full max-w-sm flex-col gap-4 rounded-2xl border border-gray-700 bg-gray-800 p-6">
      <div>
        <p className="text-sm text-gray-400">Autonomous QA Agent</p>
        <h1 className="text-xl font-bold text-gray-50">{title}</h1>
        {text && <p className="mt-1 text-sm text-gray-400">{text}</p>}
      </div>
      {children}
    </div>
  </main>
);

const SignInForm = () => {
  const { isBusy, error, signIn } = useSession();
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');

  const handleSubmit = async (event: FormEvent) => {
    event.preventDefault();
    await signIn(username, password);
    setPassword('');
  };

  return (
    <form onSubmit={handleSubmit} className="flex flex-col gap-4">
      <Field label="Username" autoComplete="username" autoCapitalize="none" autoFocus value={username} onChange={(e) => setUsername(e.target.value)} />
      <Field label="Password" type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} />
      <Problem text={error} />
      <button type="submit" disabled={isBusy} className={BUTTON}>{isBusy ? 'Signing in…' : 'Sign in'}</button>
    </form>
  );
};

/** Shows the app only to someone who is signed in. */
export const SignInGate = ({ children }: { children: ReactNode }) => {
  const { user, needsSetup, isLoaded, error, load } = useSession();
  useEffect(() => void load(), [load]);

  if (!isLoaded) {
    if (!error) return null;
    return (
      <Page title="The backend does not answer" text="Start it with “npm run dev” in backend/.">
        <Problem text={error} />
        <button onClick={load} className={BUTTON}>Try again</button>
      </Page>
    );
  }
  if (needsSetup) {
    return (
      <Page title="Create the first administrator">
        <p className="text-sm">There are no accounts yet. Run this command in the <code>backend</code> folder, then continue:</p>
        <pre className="rounded-xl bg-gray-900 p-3 text-sm">npm run create-admin</pre>
        <button onClick={load} className={BUTTON}>Continue</button>
      </Page>
    );
  }
  if (!user) return <Page title="Sign in"><SignInForm /></Page>;
  if (user.mustChangePassword) {
    return (
      <Page title="Choose your own password" text="The one you signed in with was set by an administrator.">
        <PasswordForm />
      </Page>
    );
  }
  return <>{children}</>;
};
