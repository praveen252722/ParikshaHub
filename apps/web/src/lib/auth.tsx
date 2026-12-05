import { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import type { ReactNode } from 'react';
import { SESSION_KEY, type Role, type Session } from './api';

interface AuthContextValue {
  session: Session | null;
  login: (session: Session) => void;
  logout: () => void;
}

const AuthContext = createContext<AuthContextValue | null>(null);

function readSession(): Session | null {
  try {
    const raw = localStorage.getItem(SESSION_KEY);
    if (raw === null) {
      return null;
    }
    const parsed = JSON.parse(raw) as Session;
    return typeof parsed.token === 'string' ? parsed : null;
  } catch {
    return null;
  }
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const [session, setSession] = useState<Session | null>(() => readSession());

  useEffect(() => {
    if (session === null) {
      localStorage.removeItem(SESSION_KEY);
    } else {
      localStorage.setItem(SESSION_KEY, JSON.stringify(session));
    }
  }, [session]);

  const login = useCallback((next: Session) => {
    // Write immediately: navigation happens before the effect below runs, and
    // the next page's API calls read the token from localStorage.
    localStorage.setItem(SESSION_KEY, JSON.stringify(next));
    setSession(next);
  }, []);
  const logout = useCallback(() => {
    localStorage.removeItem(SESSION_KEY);
    setSession(null);
  }, []);

  const value = useMemo<AuthContextValue>(
    () => ({ session, login, logout }),
    [session, login, logout],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthContextValue {
  const context = useContext(AuthContext);
  if (context === null) {
    throw new Error('useAuth must be used inside AuthProvider');
  }
  return context;
}

export function homeFor(role: Role): string {
  switch (role) {
    case 'CANDIDATE':
      return '/candidate';
    case 'SCANNER':
      return '/scanner';
    case 'DEPARTMENT':
      return '/department';
    default:
      return '/admin';
  }
}
