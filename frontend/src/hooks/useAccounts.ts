import { create } from 'zustand';
import { apiService } from '@/utils/api-client';
import { Account, Role } from './useSession';

export interface ActivityLog {
  entries: { at: string; actor: string; action: string; target?: string; details?: string }[];
  total: number;
  problem?: string;
}

interface AccountsState {
  users: Account[];
  activity: ActivityLog | null;
  isSaving: boolean;
  error: string | null;
  load: () => Promise<void>;
  /** Both return whether it was saved */
  create: (account: { username: string; name: string; role: Role; password: string }) => Promise<boolean>;
  change: (id: string, changes: { role?: Role; isActive?: boolean; password?: string }) => Promise<boolean>;
}

const messageOf = (error: unknown) => (error instanceof Error ? error.message : 'The request failed');

export const useAccounts = create<AccountsState>((set, get) => {
  const save = async (request: () => Promise<unknown>) => {
    if (get().isSaving) return false;
    set({ isSaving: true, error: null });
    try {
      await request();
      await get().load();
      return true;
    } catch (error) {
      set({ error: messageOf(error) });
      return false;
    } finally {
      set({ isSaving: false });
    }
  };

  return {
    users: [],
    activity: null,
    isSaving: false,
    error: null,
    load: async () => {
      try {
        const [{ users }, activity] = await Promise.all([apiService.get<{ users: Account[] }>('/users'), apiService.get<ActivityLog>('/audit')]);
        set({ users, activity });
      } catch (error) {
        set({ error: messageOf(error) });
      }
    },
    create: (account) => save(() => apiService.post('/users', account)),
    change: (id, changes) => save(() => apiService.patch(`/users/${id}`, changes)),
  };
});
