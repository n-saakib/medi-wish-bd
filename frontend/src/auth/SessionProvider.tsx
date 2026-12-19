'use client';

import { createContext, useCallback, useContext, useEffect, useMemo, useReducer, useRef } from 'react';
import { usePathname } from 'next/navigation';
import { clearCart } from '../cart/cartStore';
import { clearMergeNotice } from '../cart/mergeNotice';
import { ApiError } from '../lib/api';
import { authenticatedFetch, restoreSession, signIn, signOut, type SessionClient, type SessionUser } from '../lib/session';
import { clearSearch } from '../storefront/searchState';

export type SessionSource = Pick<SessionClient, 'signIn' | 'restoreSession' | 'signOut' | 'authenticatedFetch'>;

/** Feedback that outlives the page that caused it, until the visitor leaves the page that shows it. */
export type SessionNotice = 'sessionExpired' | 'restoreError' | 'accountCreated' | 'signedOut' | 'signOutError' | 'accountClosed';

const noticePages: Record<SessionNotice, string> = {
  sessionExpired: '/sign-in',
  restoreError: '/sign-in',
  accountCreated: '/sign-in',
  signedOut: '/',
  signOutError: '/',
  accountClosed: '/',
};

/** Ends the session as the last step of a completed account closure: every session is already revoked server-side. */
export type SignOutOptions = { notice?: 'accountClosed' };

export type SessionState = {
  /** Changes when the signed-in session changes, but not on token refresh. */
  generation: number;
  profile: SessionUser | null;
  /** Whether the session may use the staff area; set whenever `profile` is. */
  staff: boolean | null;
  restoring: boolean;
  signingIn: boolean;
  signingOut: boolean;
  notice: SessionNotice | null;
};

export const initialSessionState: SessionState = {
  generation: 0,
  profile: null,
  staff: null,
  restoring: true,
  signingIn: false,
  signingOut: false,
  notice: null,
};

type SessionAction =
  | { type: 'restore-success'; profile: SessionUser; staff: boolean }
  | { type: 'restore-empty' }
  | { type: 'restore-error'; notice: 'sessionExpired' | 'restoreError' }
  | { type: 'expire' }
  | { type: 'signin-start' }
  | { type: 'signin-success'; profile: SessionUser; staff: boolean }
  | { type: 'signin-error' }
  | { type: 'signout-start' }
  | { type: 'signout-success'; notice?: 'accountClosed' }
  | { type: 'signout-error'; notice?: 'accountClosed' }
  | { type: 'show-notice'; notice: SessionNotice }
  | { type: 'page-change'; pathname: string | null };

export function sessionReducer(state: SessionState, action: SessionAction): SessionState {
  switch (action.type) {
    case 'restore-success':
      return { ...state, generation: state.generation + 1, profile: action.profile, staff: action.staff, restoring: false };
    case 'restore-empty':
      return { ...state, profile: null, staff: null, restoring: false };
    case 'restore-error':
      // A restore that fails after, or while, the user signs in must not report a stale failure.
      return { ...state, restoring: false, notice: state.profile || state.signingIn ? state.notice : action.notice };
    case 'expire':
      return { ...state, generation: state.generation + 1, profile: null, staff: null, notice: 'sessionExpired' };
    case 'signin-start':
      return { ...state, signingIn: true, notice: null };
    case 'signin-success':
      return { ...state, generation: state.generation + 1, profile: action.profile, staff: action.staff, restoring: false, signingIn: false, notice: null };
    case 'signin-error':
      return { ...state, signingIn: false };
    case 'signout-start':
      // Only a failed sign-out's retry starts with a notice, and its alert stays until the retry settles.
      return { ...state, generation: state.generation + 1, signingOut: true };
    case 'signout-success':
      return { ...state, profile: null, staff: null, signingOut: false, notice: action.notice ?? 'signedOut' };
    case 'signout-error':
      // The client has already dropped its in-memory token, so the local session ends either way.
      return { ...state, profile: null, staff: null, signingOut: false, notice: action.notice ?? 'signOutError' };
    case 'show-notice':
      return { ...state, notice: action.notice };
    case 'page-change':
      // Arriving on the notice's page shows it; any other page drops it so it is not repeated later.
      return state.notice && noticePages[state.notice] !== action.pathname ? { ...state, notice: null } : state;
    default:
      return state;
  }
}

/** A 401 from the API means the refresh cookie, or the session behind it, is no longer accepted. */
function isSessionExpired(reason: unknown): boolean {
  return reason instanceof ApiError && reason.status === 401;
}

export type SessionContextValue = SessionState & Pick<SessionClient, 'authenticatedFetch'> & {
  signIn(identifier: string, password: string): Promise<SessionUser>;
  signOut(options?: SignOutOptions): Promise<void>;
  showNotice(notice: SessionNotice): void;
};

const SessionContext = createContext<SessionContextValue | null>(null);

const defaultSource: SessionSource = { signIn, restoreSession, signOut, authenticatedFetch };

type SessionProviderProps = {
  children: React.ReactNode;
  source?: SessionSource;
};

/** Restores the refresh-cookie session once on load and shares the signed-in state across pages. */
export function SessionProvider({ children, source = defaultSource }: SessionProviderProps) {
  const [state, dispatch] = useReducer(sessionReducer, initialSessionState);
  const pathname = usePathname();
  // Counts successful sign-ins and started sign-outs, so a request started before one cannot expire the session
  // that follows it. A failed sign-in leaves the session as it was, so it does not count.
  const sessionChanges = useRef(0);

  useEffect(() => dispatch({ type: 'page-change', pathname }), [pathname]);

  useEffect(() => {
    let mounted = true;
    void source.restoreSession().then(
      (restored) => {
        if (!mounted) return;
        dispatch(restored ? { type: 'restore-success', profile: restored.user, staff: restored.staff } : { type: 'restore-empty' });
      },
      (reason: unknown) => {
        if (!mounted) return;
        // An expired session's search and merge notice belong to whoever used it, not to the next visitor.
        if (isSessionExpired(reason)) {
          clearSearch();
          clearMergeNotice();
        }
        dispatch({ type: 'restore-error', notice: isSessionExpired(reason) ? 'sessionExpired' : 'restoreError' });
      },
    );
    return () => {
      mounted = false;
    };
  }, [source]);

  const signInWithPassword = useCallback(async (identifier: string, password: string) => {
    dispatch({ type: 'signin-start' });
    try {
      const { user, staff } = await source.signIn(identifier, password);
      sessionChanges.current += 1;
      dispatch({ type: 'signin-success', profile: user, staff });
      return user;
    } catch (reason) {
      dispatch({ type: 'signin-error' });
      throw reason;
    }
  }, [source]);

  const signOutOfSession = useCallback(async (options?: SignOutOptions) => {
    const notice = options?.notice;
    sessionChanges.current += 1;
    // The local session ends whether or not the server confirms, so its search, the tab cart and a merge notice go now.
    // An expired session keeps the tab cart: only signing out clears it.
    clearSearch();
    clearCart();
    clearMergeNotice();
    dispatch({ type: 'signout-start' });
    try {
      await source.signOut();
      dispatch({ type: 'signout-success', notice });
    } catch {
      // After a completed closure a failed logout call changes nothing: every session is already revoked.
      dispatch({ type: 'signout-error', notice });
    }
  }, [source]);

  // A protected request that is still unauthorized after its single refresh ends the session here too.
  const expireWhenUnauthorized = useCallback(<T,>(request: () => Promise<T>): Promise<T> => {
    const changesAtStart = sessionChanges.current;
    return request().catch((reason: unknown) => {
      if (isSessionExpired(reason) && sessionChanges.current === changesAtStart) {
        clearSearch();
        clearMergeNotice();
        dispatch({ type: 'expire' });
      }
      throw reason;
    });
  }, []);

  const authenticatedFetchOrExpire = useCallback<SessionClient['authenticatedFetch']>(
    (path, init, readResponse) => expireWhenUnauthorized(() => source.authenticatedFetch(path, init, readResponse)),
    [source, expireWhenUnauthorized],
  );

  const showNotice = useCallback((notice: SessionNotice) => dispatch({ type: 'show-notice', notice }), []);

  const value = useMemo(() => ({
    ...state,
    signIn: signInWithPassword,
    signOut: signOutOfSession,
    authenticatedFetch: authenticatedFetchOrExpire,
    showNotice,
  }), [state, signInWithPassword, signOutOfSession, authenticatedFetchOrExpire, showNotice]);

  return <SessionContext value={value}>{children}</SessionContext>;
}

export function useSession(): SessionContextValue {
  const session = useContext(SessionContext);
  if (!session) throw new Error('useSession must be used inside SessionProvider');
  return session;
}

/** The session, or `null` outside `SessionProvider` (a component that also works without one, such as the cart). */
export function useOptionalSession(): SessionContextValue | null {
  return useContext(SessionContext);
}
