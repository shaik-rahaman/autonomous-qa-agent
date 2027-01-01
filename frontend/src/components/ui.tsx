/** The few building blocks every page shares. */
import { ButtonHTMLAttributes, ReactNode, SelectHTMLAttributes, useId } from 'react';
import { Loader2 } from 'lucide-react';
import { Outcome, OUTCOME } from '@/utils/outcome';

const KIND = {
  primary: 'bg-blue-600 text-white hover:bg-blue-700',
  secondary: 'border border-gray-600 text-gray-100 hover:bg-gray-700/50',
  danger: 'border border-gray-600 text-red-300 hover:bg-red-900/30',
};
export const Button = ({ kind = 'primary', className = '', ...props }: { kind?: keyof typeof KIND } & ButtonHTMLAttributes<HTMLButtonElement>) => (
  <button
    type="button"
    {...props}
    className={`inline-flex items-center justify-center gap-2 whitespace-nowrap rounded-lg px-4 py-2 text-sm font-semibold transition-colors disabled:cursor-not-allowed disabled:border-transparent disabled:bg-gray-700 disabled:text-gray-400 ${KIND[kind]} ${className}`}
  />
);

export const PageHeader = ({ title, text, children }: { title: string; text: string; children?: ReactNode }) => (
  <header className="flex flex-wrap items-end gap-4">
    <div className="min-w-0 flex-1 basis-80">
      <h1 className="text-2xl font-semibold tracking-tight text-gray-50">{title}</h1>
      <p className="mt-1 max-w-3xl text-sm text-gray-400">{text}</p>
    </div>
    {children && <div className="flex flex-wrap gap-2">{children}</div>}
  </header>
);

export const Card = ({ title, text, action, children, flush }: { title?: string; text?: ReactNode; action?: ReactNode; children?: ReactNode; flush?: boolean }) => (
  <section className="min-w-0 rounded-xl border border-gray-700 bg-gray-800">
    {title && (
      <div className={`flex flex-wrap items-center gap-3 px-5 py-4 ${children ? 'border-b border-gray-700' : ''}`}>
        <div className="min-w-0 flex-1">
          <h2 className="font-semibold text-gray-50">{title}</h2>
          {text && <p className="mt-0.5 text-sm text-gray-400">{text}</p>}
        </div>
        {action}
      </div>
    )}
    {children && <div className={flush ? '' : 'p-5'}>{children}</div>}
  </section>
);

export const Select = ({ label, hint, children, ...props }: { label: string; hint?: ReactNode } & SelectHTMLAttributes<HTMLSelectElement>) => {
  const hintId = useId();
  return (
    <div className="flex min-w-0 flex-col gap-1.5 text-sm font-medium text-gray-200">
      <label className="flex flex-col gap-1.5">
        {label}
        <select {...props} aria-label={label} aria-describedby={hint ? hintId : undefined} className="w-full rounded-lg border border-gray-600 bg-gray-900 px-3 py-2 text-sm font-normal text-gray-100 disabled:text-gray-500">{children}</select>
      </label>
      {hint && <span id={hintId} className="text-xs font-normal text-gray-400">{hint}</span>}
    </div>
  );
};
export const INPUT = 'w-full rounded-lg border border-gray-600 bg-gray-900 px-3 py-2 text-sm font-normal text-gray-100 placeholder-gray-500';

export const Note = ({ kind = 'info', children }: { kind?: 'info' | 'warning' | 'error' | 'success'; children: ReactNode }) => {
  const color = { info: 'border-gray-600 text-gray-300', warning: 'border-yellow-400/50 bg-yellow-900/20 text-yellow-300', error: 'border-red-400/50 bg-red-900/20 text-red-300', success: 'border-green-400/50 bg-green-900/20 text-green-300' }[kind];
  return <div role={kind === 'error' ? 'alert' : undefined} className={`break-words rounded-lg border px-4 py-3 text-sm ${color}`}>{children}</div>;
};

export const Loading = ({ text }: { text: string }) => (
  <p role="status" className="flex items-center justify-center gap-3 px-5 py-10 text-sm text-gray-400"><Loader2 className="spinner h-4 w-4" />{text}</p>
);
export const Empty = ({ title, text, action }: { title: string; text: ReactNode; action?: ReactNode }) => (
  <div className="flex flex-col items-center gap-2 px-5 py-12 text-center">
    <p className="font-semibold text-gray-100">{title}</p>
    <p className="max-w-lg text-sm text-gray-400">{text}</p>
    {action && <div className="mt-2">{action}</div>}
  </div>
);

export const Status = ({ label, color }: { label: string; color: string }) => (
  <span className={`inline-flex items-center gap-1.5 whitespace-nowrap text-sm font-medium ${color}`}><span aria-hidden className="h-2 w-2 flex-shrink-0 rounded-full bg-current" />{label}</span>
);
export const OutcomeStatus = ({ outcome }: { outcome: string }) => <Status {...(OUTCOME[outcome as Outcome] || { label: outcome, color: 'text-gray-400' })} />;

export function Tabs<T extends string>({ label, tabs, value, onChange }: { label: string; tabs: { id: T; label: string; count?: number }[]; value: T; onChange: (id: T) => void }) {
  return (
    <div role="tablist" aria-label={label} className="flex gap-1 overflow-x-auto border-b border-gray-700">
      {tabs.map(({ id, label: text, count }) => (
        <button
          key={id}
          type="button"
          role="tab"
          aria-selected={value === id}
          onClick={() => onChange(id)}
          className={`-mb-px whitespace-nowrap border-b-2 px-4 py-2.5 text-sm font-medium ${value === id ? 'border-blue-600 text-gray-50' : 'border-transparent text-gray-400 hover:text-gray-100'}`}
        >
          {text}
          {count !== undefined && <span className="ml-2 rounded-full bg-gray-700 px-2 py-0.5 text-xs text-gray-200">{count}</span>}
        </button>
      ))}
    </div>
  );
}

export const Stat = ({ label, value, color = 'text-gray-50' }: { label: string; value: ReactNode; color?: string }) => (
  <div className="min-w-0 bg-gray-800 px-4 py-3">
    <dt className="text-xs text-gray-400">{label}</dt>
    <dd className={`mt-0.5 break-words text-lg font-semibold tabular-nums ${color}`}>{value}</dd>
  </div>
);

export const TABLE = 'w-full text-left text-sm [&_td]:px-4 [&_td]:py-3 [&_td]:align-top [&_th]:whitespace-nowrap [&_th]:px-4 [&_th]:py-2.5 [&_th]:text-xs [&_th]:font-medium [&_th]:text-gray-400 [&_tbody_tr]:border-t [&_tbody_tr]:border-gray-700';
export const LINK = 'font-medium text-blue-400 underline-offset-2 hover:underline disabled:text-gray-500';
export const formatDate = (value?: string) => (value ? new Date(value).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' }) : '–');

interface PagerProps {
  page: number;
  size: number;
  total: number;
  onChange: (page: number) => void;
}
export const Pager = ({ page, size, total, onChange }: PagerProps) => {
  const pages = Math.max(1, Math.ceil(total / size));
  if (total === 0) return null;
  return (
    <nav aria-label="Pages" className="flex items-center gap-3 border-t border-gray-700 px-5 py-3 text-sm text-gray-400">
      <span className="mr-auto tabular-nums">{page * size + 1}–{Math.min(total, (page + 1) * size)} of {total}</span>
      <Button kind="secondary" disabled={page === 0} onClick={() => onChange(page - 1)}>Previous</Button>
      <span className="tabular-nums">Page {page + 1} of {pages}</span>
      <Button kind="secondary" disabled={page >= pages - 1} onClick={() => onChange(page + 1)}>Next</Button>
    </nav>
  );
};
