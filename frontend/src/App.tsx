import { useEffect } from 'react';
import { Toaster } from 'react-hot-toast';
import { AppShell, PAGES } from '@/components/layout/AppShell';
import { ReviewDialog } from '@/components/workspace/ReviewPanel';
import { PageId, useRoute } from '@/hooks/useRoute';
import { Permission, useSession } from '@/hooks/useSession';
import { keepSelection } from '@/hooks/useWorkspace';
import { AdministrationPage } from '@/pages/AdministrationPage';
import { ExecutionPage } from '@/pages/ExecutionPage';
import { GenerationPage } from '@/pages/GenerationPage';
import { GitHubPage } from '@/pages/GitHubPage';
import { HealingPage } from '@/pages/HealingPage';
import { ReportsPage } from '@/pages/ReportsPage';
import { TestCasesPage } from '@/pages/TestCasesPage';

/** The page of an address. Unknown pages, and those the person may not open, lead to the first one. */
export const findPage = (page: string, permissions: Permission[]): PageId => PAGES.find(({ id, permission }) => id === page && permissions.includes(permission))?.id || 'test-cases';

const Page = ({ page, param }: { page: PageId; param?: string }) => {
  if (page === 'generation') return <GenerationPage param={param} />;
  if (page === 'execution') return <ExecutionPage />;
  // Reviews were part of Reports in earlier versions
  if (page === 'reports' && param === 'reviews') return <HealingPage param={param} />;
  if (page === 'healing') return <HealingPage param={param} />;
  if (page === 'reports') return <ReportsPage param={param} />;
  if (page === 'github') return <GitHubPage />;
  if (page === 'administration') return <AdministrationPage param={param} />;
  return <TestCasesPage />;
};

let keptFor: string | undefined;

export default function App() {
  const user = useSession((state) => state.user);
  const route = useRoute();
  const page = findPage(route.page, user?.permissions || []);
  // Before the first page reads the selection
  if (user && keptFor !== user.username) {
    keptFor = user.username;
    keepSelection(user.username);
  }
  useEffect(() => {
    document.title = `${PAGES.find(({ id }) => id === page)?.label} – Autonomous QA Agent`;
  }, [page]);

  return (
    <>
      <Toaster position="bottom-right" toastOptions={{ style: { background: 'rgb(var(--gray-800))', color: 'rgb(var(--gray-50))', border: '1px solid rgb(var(--gray-700))' } }} />
      <AppShell page={page}><Page page={page} param={route.page === page ? route.param : undefined} /></AppShell>
      <ReviewDialog />
    </>
  );
}
