'use client';

import { useCallback, useSyncExternalStore } from 'react';

export type ThemePreference = 'light' | 'dark' | 'system';
export type ResolvedTheme = 'light' | 'dark';

import { DARK_QUERY, THEME_STORAGE_KEY } from './theme-script';

const CHANGE_EVENT = 'hp-theme-change';

function readPreference(): ThemePreference {
  try {
    const value = localStorage.getItem(THEME_STORAGE_KEY);
    return value === 'light' || value === 'dark' ? value : 'system';
  } catch {
    return 'system';
  }
}

function systemPrefersDark() {
  return typeof window !== 'undefined' && window.matchMedia(DARK_QUERY).matches;
}

function resolve(preference: ThemePreference): ResolvedTheme {
  if (preference === 'system') return systemPrefersDark() ? 'dark' : 'light';
  return preference;
}

function apply(preference: ThemePreference, animate: boolean) {
  const root = document.documentElement;
  const dark = resolve(preference) === 'dark';
  if (animate) {
    root.classList.add('theme-transition');
    window.setTimeout(() => root.classList.remove('theme-transition'), 300);
  }
  root.classList.toggle('dark', dark);
  root.style.colorScheme = dark ? 'dark' : 'light';
}

export function setThemePreference(preference: ThemePreference) {
  try {
    if (preference === 'system') localStorage.removeItem(THEME_STORAGE_KEY);
    else localStorage.setItem(THEME_STORAGE_KEY, preference);
  } catch {
    // Storage blocked: the theme still applies for this page view.
  }
  apply(preference, true);
  window.dispatchEvent(new Event(CHANGE_EVENT));
}

function subscribe(onChange: () => void) {
  const media = window.matchMedia(DARK_QUERY);
  const onSystemChange = () => {
    if (readPreference() === 'system') apply('system', true);
    onChange();
  };
  const onStorage = (event: StorageEvent) => {
    // Another tab switched themes.
    if (event.key === THEME_STORAGE_KEY) {
      apply(readPreference(), true);
      onChange();
    }
  };
  media.addEventListener('change', onSystemChange);
  window.addEventListener('storage', onStorage);
  window.addEventListener(CHANGE_EVENT, onChange);
  return () => {
    media.removeEventListener('change', onSystemChange);
    window.removeEventListener('storage', onStorage);
    window.removeEventListener(CHANGE_EVENT, onChange);
  };
}

const snapshot = () => `${readPreference()}:${resolve(readPreference())}`;
const serverSnapshot = () => 'system:light';

export function useTheme() {
  const value = useSyncExternalStore(subscribe, snapshot, serverSnapshot);
  const [preference, resolved] = value.split(':') as [ThemePreference, ResolvedTheme];
  const setPreference = useCallback((next: ThemePreference) => setThemePreference(next), []);
  const toggle = useCallback(() => setThemePreference(resolved === 'dark' ? 'light' : 'dark'), [resolved]);
  return { preference, resolved, setPreference, toggle };
}
