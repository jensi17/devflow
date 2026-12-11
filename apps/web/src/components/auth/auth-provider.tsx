'use client';

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from 'react';
import { useQueryClient } from '@tanstack/react-query';
import type { SessionData, UserDto } from '@devflow/shared';
import { refreshSession } from '@/lib/api';
import { logoutRequest } from '@/lib/auth';

type AuthStatus = 'loading' | 'authenticated' | 'unauthenticated';

interface AuthContextValue {
  status: AuthStatus;
  user: UserDto | null;
  /** Call after a successful login/register. */
  onSignedIn: (session: SessionData) => void;
  signOut: () => Promise<void>;
  /**
   * True after the user pressed "Sign out" (as opposed to a session that expired or never existed).
   * Route guards use it to NOT remember the page, so the next person to sign in is not sent to
   * the previous user's page.
   */
  signedOutByUser: boolean;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const queryClient = useQueryClient();
  const [status, setStatus] = useState<AuthStatus>('loading');
  const [user, setUser] = useState<UserDto | null>(null);
  const [signedOutByUser, setSignedOutByUser] = useState(false);

  // On first load there is no access token in memory, so ask the refresh cookie for one.
  // `refreshSession` is single-flight, so React Strict Mode's double effect run is harmless.
  useEffect(() => {
    let active = true;
    void refreshSession().then((session) => {
      if (!active) return;
      setUser(session?.user ?? null);
      setStatus(session ? 'authenticated' : 'unauthenticated');
    });
    return () => {
      active = false;
    };
  }, []);

  const onSignedIn = useCallback((session: SessionData) => {
    setUser(session.user);
    setSignedOutByUser(false);
    setStatus('authenticated');
  }, []);

  const signOut = useCallback(async () => {
    try {
      await logoutRequest();
    } finally {
      setSignedOutByUser(true);
      setUser(null);
      setStatus('unauthenticated');
      queryClient.clear(); // never leave one user's cached data around for the next
    }
  }, [queryClient]);

  const value = useMemo(
    () => ({ status, user, onSignedIn, signOut, signedOutByUser }),
    [status, user, onSignedIn, signOut, signedOutByUser],
  );
  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used inside <AuthProvider>');
  return ctx;
}
