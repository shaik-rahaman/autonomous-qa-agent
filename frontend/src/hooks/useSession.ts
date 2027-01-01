import { create } from 'zustand';
import { apiService } from '@/utils/api-client';

export type Permission = 'view' | 'run-tests' | 'run-pasted-scripts' | 'review' | 'publish' | 'administer';
export type Role = 'administrator' | 'qa-engineer' | 'reviewer';

export interface Account {
  id: string;
  username: string;
  name: string;
  role: Role;
  isActive: boolean;
  mustChangePassword: boolean;
  createdAt: string;
}
export interface SessionUser extends Account {
  permissions: Permission[];
}

export const ROLE: Record<Role, { label: string; description: string }> = {
  administrator: { label: 'Administrator', description: 'Everything, including accounts and pasted scripts' },
  'qa-engineer': { label: 'QA engineer', description: 'Generates and runs tests' },
  reviewer: { label: 'Reviewer', description: 'Approves healed scripts and creates pull requests' },
};

interface SessionState {
  user: SessionUser | null;
  needsSetup: boolean;
  isLoaded: boolean;
  isBusy: boolean;
  error: string | null;
  load: () => Promise<void>;
  signIn: (username: string, password: string) => Promise<void>;
  signOut: () => Promise<void>;
  /** Returns whether the password was changed */
  changePassword: (currentPassword: string, newPassword: string) => Promise<boolean>;
}

const messageOf = (error: unknown) => (error instanceof Error ? error.message : 'The request failed');
/** Nothing that one person loaded stays in the page for the next. */
const reloadPage = () => window.location.reload();

export const useSession = create<SessionState>((set, get) => {
  let lastUsername: string | undefined;
  let latest = 0;
  const accept = (user: SessionUser) => {
    latest++;
    if (lastUsername && lastUsername !== user.username) return reloadPage();
    lastUsername = user.username;
    set({ user, needsSetup: false, error: null });
  };

  return {
    user: null,
    needsSetup: false,
    isLoaded: false,
    isBusy: false,
    error: null,

    load: async () => {
      const request = ++latest;
      try {
        const { user, needsSetup } = await apiService.get<{ user?: SessionUser; needsSetup: boolean }>('/auth/session');
        if (request !== latest) return;
        if (user) accept(user);
        else set({ user: null, needsSetup, error: null });
        set({ isLoaded: true });
      } catch (error) {
        if (request === latest) set({ error: messageOf(error) });
      }
    },

    signIn: async (username, password) => {
      if (get().isBusy) return;
      set({ isBusy: true, error: null });
      try {
        accept((await apiService.post<{ user: SessionUser }>('/auth/login', { username, password })).user);
      } catch (error) {
        set({ error: messageOf(error) });
      } finally {
        set({ isBusy: false });
      }
    },

    signOut: async () => {
      try {
        await apiService.post('/auth/logout', {});
      } catch (error) {
        // Still signed in, so the page must not look signed out
        if (get().user) return set({ error: messageOf(error) });
      }
      reloadPage();
    },

    changePassword: async (currentPassword, newPassword) => {
      if (get().isBusy) return false;
      set({ isBusy: true, error: null });
      try {
        accept((await apiService.post<{ user: SessionUser }>('/auth/password', { currentPassword, newPassword })).user);
        return true;
      } catch (error) {
        set({ error: messageOf(error) });
        return false;
      } finally {
        set({ isBusy: false });
      }
    },
  };
});

/** Hides what the backend would refuse. The backend checks every request itself. */
export const useCan = (permission: Permission) => useSession((state) => !!state.user?.permissions.includes(permission));
