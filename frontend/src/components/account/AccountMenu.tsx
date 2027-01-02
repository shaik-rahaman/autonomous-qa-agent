import { useEffect, useRef } from 'react';
import { toast } from 'react-hot-toast';
import { ROLE, useSession } from '@/hooks/useSession';
import { PasswordForm } from './PasswordForm';

export const AccountMenu = () => {
  const { user, error, signOut } = useSession();
  const menu = useRef<HTMLDetailsElement>(null);
  const dialog = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    const close = (event: PointerEvent) => {
      if (!menu.current?.contains(event.target as Node)) menu.current?.removeAttribute('open');
    };
    document.addEventListener('pointerdown', close);
    return () => document.removeEventListener('pointerdown', close);
  }, []);

  if (!user) return null;
  return (
    <>
      <details ref={menu} className="relative text-sm">
        <summary className="cursor-pointer whitespace-nowrap rounded-lg bg-gray-700 px-3 py-2 font-bold text-gray-50 hover:bg-gray-600">{user.name}</summary>
        <div className="absolute right-0 z-20 mt-2 flex w-56 flex-col gap-1 rounded-xl border border-gray-700 bg-gray-800 p-3 shadow-lg">
          <p className="break-words px-2 text-gray-400">{user.username} · {ROLE[user.role].label}</p>
          <button
            onClick={() => {
              menu.current?.removeAttribute('open');
              dialog.current?.showModal();
            }}
            className="rounded-lg px-2 py-2 text-left hover:bg-gray-700"
          >
            Change password
          </button>
          <button onClick={signOut} className="rounded-lg px-2 py-2 text-left hover:bg-gray-700">Sign out</button>
          {error && <p role="alert" className="break-words px-2 text-red-300">{error}</p>}
        </div>
      </details>
      <dialog ref={dialog} aria-labelledby="password-title" className="w-full max-w-sm rounded-2xl border border-gray-700 bg-gray-800 p-6 text-gray-200 backdrop:bg-black/60">
        <div className="mb-4 flex">
          <h2 id="password-title" className="text-lg font-bold text-gray-50">Change password</h2>
          <button onClick={() => dialog.current?.close()} className="ml-auto text-sm font-bold text-gray-300 underline">Close</button>
        </div>
        <PasswordForm
          onDone={() => {
            dialog.current?.close();
            toast.success('Password changed. Other devices were signed out');
          }}
        />
      </dialog>
    </>
  );
};
