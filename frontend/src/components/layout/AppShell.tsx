import { BarChart3, FileCode, GitPullRequest, ListChecks, Moon, PlayCircle, Settings, Sun, Wrench } from 'lucide-react';
import { ReactNode, useEffect, useRef } from 'react';
import { AccountMenu } from '@/components/account/AccountMenu';
import { PageId, toHash } from '@/hooks/useRoute';
import { Permission, useSession } from '@/hooks/useSession';
import { useTheme } from '@/hooks/useTheme';
import { useWorkspace } from '@/hooks/useWorkspace';
import { useReviews } from '@/hooks/useReviews';

/** In the order of the work. */
export const PAGES: { id: PageId; label: string; icon: typeof Settings; permission: Permission }[] = [
  { id: 'test-cases', label: 'Jira & Test Cases', icon: ListChecks, permission: 'view' },
  { id: 'generation', label: 'Script Generation', icon: FileCode, permission: 'view' },
  { id: 'execution', label: 'Test Execution', icon: PlayCircle, permission: 'view' },
  { id: 'healing', label: 'Self-Healing', icon: Wrench, permission: 'view' },
  { id: 'reports', label: 'Reports', icon: BarChart3, permission: 'view' },
  { id: 'github', label: 'GitHub Integration', icon: GitPullRequest, permission: 'view' },
  { id: 'administration', label: 'Administration', icon: Settings, permission: 'administer' },
];

export const AppShell = ({ page, children }: { page: PageId; children: ReactNode }) => {
  const permissions = useSession((state) => state.user?.permissions) || [];
  const { theme, toggle } = useTheme();
  const selected = useWorkspace((state) => state.selected.length);
  const pending = useReviews((state) => state.pending.length);
  const badges: Partial<Record<PageId, [number, string]>> = { 'test-cases': [selected, 'selected'], healing: [pending, 'awaiting review'] };

  const nav = useRef<HTMLElement>(null);
  // On a narrow screen the list scrolls sideways
  useEffect(() => {
    // Returns a promise in newer versions of Chrome, which React would take for a clean-up function
    void nav.current?.querySelector('[aria-current]')?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }, [page]);

  return (
    <div className="flex h-screen flex-col md:flex-row">
      <aside className="flex flex-shrink-0 flex-col border-b border-gray-700 bg-gray-800 md:w-60 md:border-b-0 md:border-r">
        <div className="flex items-center gap-3 px-5 py-3 md:py-5">
          <span aria-hidden className="grid h-8 w-8 place-items-center rounded-lg bg-blue-600 text-sm font-bold text-white">QA</span>
          <span className="font-semibold leading-tight text-gray-50">Autonomous QA Agent</span>
        </div>
        <nav ref={nav} aria-label="Main" className="flex gap-1 overflow-x-auto px-3 pb-3 md:flex-col md:overflow-visible">
          {PAGES.filter(({ permission }) => permissions.includes(permission)).map(({ id, label, icon: Icon }) => {
            const [count = 0, meaning = ''] = badges[id] || [];
            return (
              <a
                key={id}
                href={toHash(id)}
                aria-current={page === id ? 'page' : undefined}
                className={`flex items-center gap-3 whitespace-nowrap rounded-lg px-3 py-2 text-sm font-medium ${page === id ? 'bg-blue-600 text-white' : 'text-gray-300 hover:bg-gray-700/50 hover:text-gray-50'}`}
              >
                <Icon aria-hidden className="h-4 w-4 flex-shrink-0" />
                {label}
                {count > 0 && <span title={`${count} ${meaning}`} className={`ml-auto rounded-full px-2 text-xs ${page === id ? 'bg-blue-800 text-white' : 'bg-gray-700 text-gray-100'}`}>{count}</span>}
              </a>
            );
          })}
        </nav>
      </aside>
      <div className="flex min-h-0 min-w-0 flex-1 flex-col">
        <div className="flex items-center justify-end gap-2 border-b border-gray-700 bg-gray-800 px-6 py-2.5">
          <button type="button" onClick={toggle} aria-label={theme === 'dark' ? 'Use the light theme' : 'Use the dark theme'} className="rounded-lg p-2 text-gray-300 hover:bg-gray-700/50">
            {theme === 'dark' ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
          </button>
          <AccountMenu />
        </div>
        <main className="min-h-0 flex-1 overflow-y-auto">
          <div className="mx-auto flex max-w-[1500px] flex-col gap-6 p-4 md:p-8">{children}</div>
        </main>
      </div>
    </div>
  );
};
