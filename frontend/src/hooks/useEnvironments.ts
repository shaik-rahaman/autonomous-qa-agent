import { create } from 'zustand';
import { apiService } from '@/utils/api-client';

export interface Environment {
  name: string;
  baseUrl?: string;
  /** Why it cannot be used */
  problem?: string;
  status?: 'ready' | 'incomplete' | 'not-set-up';
  /** Names of settings without a value */
  missing?: string[];
}

interface EnvironmentsState {
  environments: Environment[];
  /** Name of the selected environment, or empty */
  selected: string;
  error: string | null;
  load: () => Promise<void>;
  select: (name: string) => void;
}

export const useEnvironments = create<EnvironmentsState>((set) => ({
  environments: [],
  selected: '',
  error: null,

  load: async () => {
    try {
      const { environments } = await apiService.get<{ environments: Environment[] }>('/environments');
      set({ environments, error: null });
    } catch (error) {
      set({ error: error instanceof Error ? error.message : 'Could not load the environments' });
    }
  },

  // Never selected automatically: a person decides where tests run
  select: (selected) => set({ selected }),
}));

/** The start page after changing environment: the same page if it was in one, otherwise the new address. */
export function moveUrl(url: string, environments: Environment[], name: string): string {
  const target = environments.find((environment) => environment.name === name)?.baseUrl;
  if (!target) return url;
  if (!url.trim() || url.startsWith(target)) return url.trim() || target;
  const current = environments.find(({ baseUrl }) => baseUrl && url.startsWith(baseUrl))?.baseUrl;
  return current ? target + url.slice(current.length) : target;
}
