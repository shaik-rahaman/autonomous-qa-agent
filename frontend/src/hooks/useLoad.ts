import { useCallback, useEffect, useState } from 'react';
import { apiService } from '@/utils/api-client';

/** Reads something that only one component shows. An empty path reads nothing. */
export function useLoad<T>(path: string) {
  const [state, setState] = useState<{ path: string; data?: T; error?: string }>({ path });
  const load = useCallback(async () => {
    if (!path) return;
    try {
      const data = await apiService.get<T>(path);
      setState({ path, data });
    } catch (error) {
      setState({ path, error: error instanceof Error ? error.message : 'The request failed' });
    }
  }, [path]);
  useEffect(() => void load(), [load]);
  const isCurrent = state.path === path;
  return { data: isCurrent ? state.data : undefined, error: isCurrent ? state.error : undefined, load };
}
