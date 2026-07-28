import { create } from 'zustand';
import { AuthUser, saveAuth, loadAuth, clearAuth } from '../lib/auth';

interface AuthState {
  isAuthenticated: boolean;
  user: AuthUser | null;
  /** True once we've checked localStorage/sessionStorage on the client. */
  hasHydrated: boolean;

  /** Reads any existing session from storage. Call once on mount. */
  hydrate: () => void;
  /**
   * Simulates a login call. No backend exists yet, so this simply
   * accepts any well-formed email/password (validated by the Login
   * form) and persists the session. Swap the inside of this function
   * for a real API call when a backend is available.
   */
  login: (email: string, password: string, remember: boolean) => Promise<{ success: boolean; error?: string }>;
  logout: () => void;
}

export const useAuthStore = create<AuthState>()((set) => ({
  isAuthenticated: false,
  user: null,
  hasHydrated: false,

  hydrate: () => {
    const stored = loadAuth();
    set({
      isAuthenticated: !!stored,
      user: stored?.user ?? null,
      hasHydrated: true,
    });
  },

  login: async (email, password, remember) => {
    // --- Mock authentication ---
    // Replace this block with a real API call, e.g.:
    //   const res = await fetch('/api/login', { method: 'POST', body: ... });
    //   if (!res.ok) return { success: false, error: 'Invalid credentials' };
    await new Promise((resolve) => setTimeout(resolve, 400));
    if (!email || !password) {
      return { success: false, error: 'Email and password are required.' };
    }
    // --- end mock ---

    const user: AuthUser = { email };
    saveAuth(user, remember);
    set({ isAuthenticated: true, user });
    return { success: true };
  },

  logout: () => {
    clearAuth();
    set({ isAuthenticated: false, user: null });
  },
}));
