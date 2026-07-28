'use client';

import React, { useEffect } from 'react';
import { useAuthStore } from '../store/useAuthStore';
import Login from './Login';

/**
 * Gatekeeper for the whole app. Renders the Login screen until a
 * valid session is found in storage, then renders the protected
 * `children` (the dashboard). This is what stops a user from landing
 * on the dashboard without signing in first, since `/` always mounts
 * this component first.
 */
export default function AuthGate({ children }: { children: React.ReactNode }) {
  const isAuthenticated = useAuthStore((s) => s.isAuthenticated);
  const hasHydrated = useAuthStore((s) => s.hasHydrated);
  const hydrate = useAuthStore((s) => s.hydrate);

  useEffect(() => {
    hydrate();
  }, [hydrate]);

  // Avoid a flash of the login screen (or a hydration mismatch)
  // while we check localStorage/sessionStorage for an existing session.
  if (!hasHydrated) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-gray-50 dark:bg-gray-950">
        <div className="h-8 w-8 rounded-full border-2 border-blue-600 border-t-transparent animate-spin" />
      </div>
    );
  }

  if (!isAuthenticated) {
    return <Login />;
  }

  return <>{children}</>;
}
