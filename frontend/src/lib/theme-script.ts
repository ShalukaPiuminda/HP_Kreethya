// Shared by the server layout and the client theme hook, so no 'use client' here.

export const THEME_STORAGE_KEY = 'hp-theme';
export const DARK_QUERY = '(prefers-color-scheme: dark)';

/**
 * Runs in <head> before first paint so the page never flashes the wrong theme.
 * Kept as a string because it executes ahead of React.
 */
export const themeInitScript = `(function(){try{var p=localStorage.getItem('${THEME_STORAGE_KEY}');var d=p==='dark'||((p!=='light')&&window.matchMedia('${DARK_QUERY}').matches);var r=document.documentElement;r.classList.toggle('dark',d);r.style.colorScheme=d?'dark':'light';}catch(e){}})();`;
