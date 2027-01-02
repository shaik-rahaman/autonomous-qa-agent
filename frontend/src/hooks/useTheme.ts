import { create } from 'zustand';

type Theme = 'light' | 'dark';
const KEY = 'qa-theme';

const readTheme = (): Theme => {
  if (typeof window === 'undefined') return 'dark';
  const saved = window.localStorage.getItem(KEY);
  if (saved === 'light' || saved === 'dark') return saved;
  return window.matchMedia('(prefers-color-scheme: light)').matches ? 'light' : 'dark';
};
const apply = (theme: Theme) => {
  if (typeof document !== 'undefined') document.documentElement.dataset.theme = theme;
};

export const useTheme = create<{ theme: Theme; toggle: () => void }>((set, get) => {
  const theme = readTheme();
  apply(theme);
  return {
    theme,
    toggle: () => {
      const next = get().theme === 'dark' ? 'light' : 'dark';
      window.localStorage.setItem(KEY, next);
      apply(next);
      set({ theme: next });
    },
  };
});
