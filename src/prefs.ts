import { useSyncExternalStore } from 'react';

/** Small per-device display preferences (kept in this browser, not in the data file). */
export interface Prefs { hideRemembered: boolean }
const KEY = 'people.prefs';
const listeners = new Set<() => void>();
let prefs: Prefs = (() => {
  try { return { hideRemembered: false, ...JSON.parse(localStorage.getItem(KEY) || '{}') }; } catch { return { hideRemembered: false }; }
})();

export function setPref<K extends keyof Prefs>(k: K, v: Prefs[K]) {
  prefs = { ...prefs, [k]: v };
  try { localStorage.setItem(KEY, JSON.stringify(prefs)); } catch { /* storage off */ }
  listeners.forEach((l) => l());
}
export const usePrefs = () => useSyncExternalStore((l) => { listeners.add(l); return () => { listeners.delete(l); }; }, () => prefs);
