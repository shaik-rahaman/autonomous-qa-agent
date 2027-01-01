import { InputHTMLAttributes } from 'react';

const INPUT = 'w-full rounded-xl border border-gray-700 bg-gray-900 px-3 py-2.5 text-sm font-normal text-gray-200 placeholder-gray-500 focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500/40';
export const BUTTON = 'rounded-xl bg-blue-600 px-4 py-2.5 text-sm font-bold text-white hover:bg-blue-700 disabled:cursor-not-allowed disabled:bg-gray-700 disabled:text-gray-400';

export const Field = ({ label, hint, ...input }: { label: string; hint?: string } & InputHTMLAttributes<HTMLInputElement>) => (
  <label className="flex flex-col gap-1.5 text-sm font-bold text-gray-50">
    {label}
    <input required {...input} className={INPUT} />
    {hint && <span className="text-xs font-normal text-gray-400">{hint}</span>}
  </label>
);

export const Problem = ({ text }: { text: string | null }) =>
  text ? <p role="alert" className="break-words rounded-xl border border-red-700 bg-red-900/30 p-3 text-sm text-red-300">{text}</p> : null;
