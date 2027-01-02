import { useSyncExternalStore } from 'react';

export type PageId = 'test-cases' | 'generation' | 'execution' | 'healing' | 'reports' | 'github' | 'administration';

/** "#/reports/<id>". The address survives a reload, and the back button works. */
export const readRoute = (hash: string): { page: string; param?: string } => {
  const [page = '', param] = hash.replace(/^#\/?/, '').split('/');
  return { page, param: param ? decodeURIComponent(param) : undefined };
};
export const toHash = (page: PageId, param?: string) => `#/${page}${param ? `/${encodeURIComponent(param)}` : ''}`;
export const navigate = (page: PageId, param?: string) => {
  window.location.hash = toHash(page, param);
};

const subscribe = (onChange: () => void) => {
  window.addEventListener('hashchange', onChange);
  return () => window.removeEventListener('hashchange', onChange);
};
export const useRoute = () => readRoute(useSyncExternalStore(subscribe, () => window.location.hash, () => ''));
