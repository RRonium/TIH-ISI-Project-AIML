/**
 * Lightweight client-side auth helpers.
 *
 * There is no backend in this project yet (everything else runs
 * locally in the browser via Pyodide/TF.js), so this module simulates
 * authentication and focuses on the storage/session mechanics:
 *
 *  - If "Remember Me" is checked -> session is written to localStorage
 *    (survives closing the browser/tab).
 *  - If unchecked -> session is written to sessionStorage
 *    (cleared when the tab/browser closes).
 *
 * To wire this up to a real API later, replace the body of
 * `mockAuthenticate()` in `useAuthStore.ts` with an actual fetch/axios
 * call, and keep the storage helpers below as-is.
 */

export interface AuthUser {
  email: string;
}

interface StoredAuth {
  user: AuthUser;
  remember: boolean;
}

const STORAGE_KEY = 'automl_auth';

function isBrowser() {
  return typeof window !== 'undefined';
}

export function saveAuth(user: AuthUser, remember: boolean) {
  if (!isBrowser()) return;
  const payload: StoredAuth = { user, remember };
  const target = remember ? window.localStorage : window.sessionStorage;
  const other = remember ? window.sessionStorage : window.localStorage;

  target.setItem(STORAGE_KEY, JSON.stringify(payload));
  // Make sure there isn't a stale session sitting in the other storage.
  other.removeItem(STORAGE_KEY);
}

export function loadAuth(): StoredAuth | null {
  if (!isBrowser()) return null;

  const sources = [window.localStorage, window.sessionStorage];
  for (const source of sources) {
    const raw = source.getItem(STORAGE_KEY);
    if (!raw) continue;
    try {
      const parsed = JSON.parse(raw) as StoredAuth;
      if (parsed?.user?.email) return parsed;
    } catch {
      source.removeItem(STORAGE_KEY);
    }
  }
  return null;
}

export function clearAuth() {
  if (!isBrowser()) return;
  window.localStorage.removeItem(STORAGE_KEY);
  window.sessionStorage.removeItem(STORAGE_KEY);
}
