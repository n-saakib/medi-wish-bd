// @vitest-environment jsdom

import { act, createElement } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  initialSessionState,
  sessionReducer,
  useSession,
  type SessionContextValue,
  type SessionState,
} from '../src/auth/SessionProvider';
import { sessionRedirect, type SessionGuard } from '../src/auth/sessionRedirect';
import { ApiError } from '../src/lib/api';
import { createSessionClient } from '../src/lib/session';
import {
  adminUser,
  apiRoutes,
  deferred,
  flushTasks,
  installFakeLocks,
  restoredCustomer,
  restoredStaff,
  sessionBody,
  signedInUser,
} from './fakeApi';
import { addToCart, cartStorageKey, readCart, resetCartForTests } from '../src/cart/cartStore';
import { mergeNoticeKey, readMergeNotice, resetMergeNoticeForTests, writeMergeNotice } from '../src/cart/mergeNotice';
import { emptySearch, readSearch, resetSearchForTests, searchStorageKey, writeSearch } from '../src/storefront/searchState';
import { createSessionSource, renderWithSession, unmountAll } from './renderWithSession';

// jsdom has no Web Locks; the fake gives the real session client the cross-tab lock a secure context has.
installFakeLocks();

const expired = new ApiError('AUTHENTICATION_REQUIRED', 401);

afterEach(unmountAll);

async function mountProvider(source = createSessionSource()): Promise<{ current: () => SessionContextValue }> {
  let latest: SessionContextValue | undefined;
  function SessionProbe() {
    latest = useSession();
    return null;
  }
  await renderWithSession(createElement(SessionProbe), source);
  return {
    current: () => {
      if (!latest) throw new Error('The session probe did not render');
      return latest;
    },
  };
}

describe('SessionProvider restore', () => {
  it('shares the restored profile once the refresh cookie is accepted', async () => {
    const session = await mountProvider(createSessionSource({ restoreSession: vi.fn().mockResolvedValue(restoredCustomer) }));
    expect(session.current()).toMatchObject({ profile: signedInUser, restoring: false, notice: null });
  });

  it('stays quietly signed out when no session existed', async () => {
    const session = await mountProvider();
    expect(session.current()).toMatchObject({ profile: null, restoring: false, notice: null });
  });

  it('reports an expired session when the API rejects the refresh cookie', async () => {
    const client = createSessionClient({
      fetch: apiRoutes({ '/api/auth/refresh': () => Response.json({ code: 'AUTHENTICATION_REQUIRED' }, { status: 401 }) }).fetch,
    });
    const session = await mountProvider(client);
    expect(session.current()).toMatchObject({ profile: null, restoring: false, notice: 'sessionExpired' });
  });

  it.each([
    ['an unexpected error', new Error('private failure detail')],
    ['an API error other than 401', new ApiError('INTERNAL_ERROR', 500)],
  ])('reports a restore failure from %s without exposing its detail', async (_, failure) => {
    const session = await mountProvider(createSessionSource({ restoreSession: vi.fn().mockRejectedValue(failure) }));
    expect(session.current()).toMatchObject({ profile: null, restoring: false, notice: 'restoreError' });
  });
});

describe('SessionProvider actions', () => {
  it('signs in, shares the profile and clears an earlier notice', async () => {
    const source = createSessionSource({ restoreSession: vi.fn().mockRejectedValue(expired) });
    const session = await mountProvider(source);
    expect(session.current().notice).toBe('sessionExpired');

    await act(async () => {
      await expect(session.current().signIn('sana', 'synthetic-password')).resolves.toEqual(signedInUser);
    });

    expect(source.signIn).toHaveBeenCalledWith('sana', 'synthetic-password');
    expect(session.current()).toMatchObject({ profile: signedInUser, signingIn: false, notice: null });
  });

  it('rethrows a failed sign-in so the form can report it, and stays signed out', async () => {
    const failure = new Error('private failure detail');
    const session = await mountProvider(createSessionSource({ signIn: vi.fn().mockRejectedValue(failure) }));

    await act(async () => {
      await expect(session.current().signIn('sana', 'wrong-password')).rejects.toBe(failure);
    });

    expect(session.current()).toMatchObject({ profile: null, signingIn: false });
  });

  it('signs out and records the result for the home page', async () => {
    const source = createSessionSource({ restoreSession: vi.fn().mockResolvedValue(restoredCustomer) });
    const session = await mountProvider(source);

    await act(async () => session.current().signOut());

    expect(source.signOut).toHaveBeenCalledOnce();
    expect(session.current()).toMatchObject({ profile: null, signingOut: false, notice: 'signedOut' });
  });

  it('ends the local session and records a failure when sign-out cannot be confirmed', async () => {
    const session = await mountProvider(createSessionSource({
      restoreSession: vi.fn().mockResolvedValue(restoredCustomer),
      signOut: vi.fn().mockRejectedValue(new Error('private failure detail')),
    }));

    await act(async () => session.current().signOut());

    expect(session.current()).toMatchObject({ profile: null, signingOut: false, notice: 'signOutError' });
  });

  it('records accountClosed instead of signedOut when the sign-out is the end of a completed account closure (Ticket 47)', async () => {
    const source = createSessionSource({ restoreSession: vi.fn().mockResolvedValue(restoredCustomer) });
    const session = await mountProvider(source);

    await act(async () => session.current().signOut({ notice: 'accountClosed' }));

    expect(source.signOut).toHaveBeenCalledOnce();
    expect(session.current()).toMatchObject({ profile: null, staff: null, signingOut: false, notice: 'accountClosed' });
  });

  it('still records accountClosed, not signOutError, when the logout call fails: every session is already revoked (Ticket 47)', async () => {
    const session = await mountProvider(createSessionSource({
      restoreSession: vi.fn().mockResolvedValue(restoredCustomer),
      signOut: vi.fn().mockRejectedValue(new Error('private failure detail')),
    }));

    await act(async () => session.current().signOut({ notice: 'accountClosed' }));

    expect(session.current()).toMatchObject({ profile: null, signingOut: false, notice: 'accountClosed' });
  });

  it('records the ordinary notices again for a later sign-out without the option (Ticket 47)', async () => {
    const source = createSessionSource({ restoreSession: vi.fn().mockResolvedValue(restoredCustomer) });
    const session = await mountProvider(source);
    await act(async () => session.current().signOut({ notice: 'accountClosed' }));
    await act(async () => session.current().signIn('customer@example.test', 'synthetic-password'));
    await act(async () => session.current().signOut());
    expect(session.current().notice).toBe('signedOut');
    await act(async () => session.current().signIn('customer@example.test', 'synthetic-password'));
    await act(async () => session.current().signOut({}));
    expect(session.current().notice).toBe('signedOut');
  });

  it('ends the session when a protected request is still unauthorized', async () => {
    const session = await mountProvider(createSessionSource({
      restoreSession: vi.fn().mockResolvedValue(restoredCustomer),
      authenticatedFetch: vi.fn().mockRejectedValue(expired),
    }));

    await act(async () => {
      await expect(session.current().authenticatedFetch('/api/user/me', { method: 'GET' }, vi.fn())).rejects.toBe(expired);
    });

    expect(session.current()).toMatchObject({ profile: null, notice: 'sessionExpired' });
  });

  it('keeps the session when a protected request fails for another reason', async () => {
    const failure = new ApiError('INTERNAL_ERROR', 500);
    const session = await mountProvider(createSessionSource({
      restoreSession: vi.fn().mockResolvedValue(restoredCustomer),
      authenticatedFetch: vi.fn().mockRejectedValue(failure),
    }));

    await act(async () => {
      await expect(session.current().authenticatedFetch('/api/user/me', { method: 'GET' }, vi.fn())).rejects.toBe(failure);
    });

    expect(session.current()).toMatchObject({ profile: signedInUser, notice: null });
  });

  it.each([
    ['keeps the sign-out result', false, { profile: null, notice: 'signedOut' }],
    ['keeps a newer sign-in', true, { profile: signedInUser, notice: null }],
  ])('%s when a request started before sign-out finishes afterwards', async (_, signInAgain, expected) => {
    const heldProfile = deferred<Response>();
    const client = createSessionClient({
      fetch: apiRoutes({
        '/api/auth/refresh': () => Response.json(sessionBody('access-old')),
        '/api/user/me': () => heldProfile.promise,
        '/api/auth/logout': () => new Response(null, { status: 204 }),
        '/api/auth/login': () => Response.json(sessionBody('access-new')),
      }).fetch,
    });
    const session = await mountProvider(client);
    let olderRequest!: Promise<unknown>;
    await act(async () => {
      olderRequest = session.current().authenticatedFetch('/api/user/me', { method: 'GET' }, (response) => response.json());
      await flushTasks();
    });

    await act(async () => session.current().signOut());
    if (signInAgain) await act(async () => void await session.current().signIn('sana', 'synthetic-password'));
    await act(async () => {
      heldProfile.resolve(Response.json(signedInUser));
      await expect(olderRequest).rejects.toMatchObject({ status: 401 });
    });

    expect(session.current()).toMatchObject(expected);
  });

  it('ends the session when a request started before a failed sign-in is still unauthorized', async () => {
    const heldProfile = deferred<Response>();
    let refreshes = 0;
    const client = createSessionClient({
      fetch: apiRoutes({
        '/api/auth/refresh': () => (refreshes++ === 0
          ? Response.json(sessionBody('access-old'))
          : Response.json({ code: 'AUTHENTICATION_REQUIRED' }, { status: 401 })),
        '/api/user/me': () => heldProfile.promise,
        '/api/auth/login': () => Response.json({ code: 'AUTHENTICATION_FAILED' }, { status: 401 }),
      }).fetch,
    });
    const session = await mountProvider(client);
    let olderRequest!: Promise<unknown>;
    await act(async () => {
      olderRequest = session.current().authenticatedFetch('/api/user/me', { method: 'GET' }, (response) => response.json());
      await flushTasks();
    });

    await act(async () => {
      await expect(session.current().signIn('sana', 'wrong-password')).rejects.toMatchObject({ status: 401 });
    });
    await act(async () => {
      heldProfile.resolve(Response.json({ code: 'AUTHENTICATION_REQUIRED' }, { status: 401 }));
      await expect(olderRequest).rejects.toMatchObject({ status: 401 });
    });

    expect(session.current()).toMatchObject({ profile: null, notice: 'sessionExpired' });
  });
});

describe('sessionReducer stale-result guards', () => {
  it('suppresses a restore error that arrives while sign-in is pending', () => {
    const signingIn = sessionReducer(initialSessionState, { type: 'signin-start' });
    const restoreFailed = sessionReducer(signingIn, { type: 'restore-error', notice: 'restoreError' });
    const signedIn = sessionReducer(restoreFailed, { type: 'signin-success', profile: signedInUser, staff: false });

    expect(restoreFailed.notice).toBeNull();
    expect(signedIn).toMatchObject({ profile: signedInUser, restoring: false, notice: null });
  });

  it('ignores a restore error that arrives after sign-in succeeded', () => {
    const signedIn = sessionReducer(
      sessionReducer(initialSessionState, { type: 'signin-start' }),
      { type: 'signin-success', profile: signedInUser, staff: false },
    );
    const lateFailure = sessionReducer(signedIn, { type: 'restore-error', notice: 'restoreError' });

    expect(lateFailure).toMatchObject({ profile: signedInUser, restoring: false, notice: null });
  });
});

describe('sessionReducer notice lifetime', () => {
  const signedOut = sessionReducer(initialSessionState, { type: 'signout-success' });
  const accountCreated = sessionReducer(initialSessionState, { type: 'show-notice', notice: 'accountCreated' });

  it('keeps a notice while the visitor arrives on the page that shows it', () => {
    expect(sessionReducer(signedOut, { type: 'page-change', pathname: '/' }).notice).toBe('signedOut');
    expect(sessionReducer(accountCreated, { type: 'page-change', pathname: '/sign-in' }).notice).toBe('accountCreated');
  });

  it('drops a notice once the visitor moves to another page, so it is not repeated later', () => {
    const leftHome = sessionReducer(signedOut, { type: 'page-change', pathname: '/sign-in' });

    expect(leftHome.notice).toBeNull();
    expect(sessionReducer(accountCreated, { type: 'page-change', pathname: '/register' }).notice).toBeNull();
    // A later visit to the account page then asks for sign-in instead of returning home.
    expect(sessionRedirect('account', { ...leftHome, restoring: false })).toBe('/sign-in');
  });
});

describe('sessionReducer accountClosed notice lifetime (Ticket 47)', () => {
  const closed = sessionReducer(initialSessionState, { type: 'show-notice', notice: 'accountClosed' });

  it('keeps the notice on the home page it is shown on', () => {
    expect(closed.notice).toBe('accountClosed');
    expect(sessionReducer(closed, { type: 'page-change', pathname: '/' }).notice).toBe('accountClosed');
  });

  it.each(['/sign-in', '/account', '/cart', '/register'])('drops it once the visitor moves to %s, so it is not repeated later', (pathname) => {
    expect(sessionReducer(closed, { type: 'page-change', pathname }).notice).toBeNull();
  });
});

describe('sessionRedirect', () => {
  const restored: SessionState = { ...initialSessionState, restoring: false };
  const signedIn: SessionState = { ...restored, profile: signedInUser, staff: false };

  it('waits for the restore before moving anyone', () => {
    expect(sessionRedirect('account', initialSessionState)).toBeNull();
    expect(sessionRedirect('guest', { ...initialSessionState, profile: signedInUser })).toBeNull();
  });

  it('sends signed-out visitors from the account page to sign-in', () => {
    expect(sessionRedirect('account', restored)).toBe('/sign-in');
    expect(sessionRedirect('account', { ...restored, notice: 'sessionExpired' })).toBe('/sign-in');
  });

  it('keeps signed-in users on the account page, including while sign-out is pending', () => {
    expect(sessionRedirect('account', signedIn)).toBeNull();
    expect(sessionRedirect('account', { ...restored, signingOut: true })).toBeNull();
    expect(sessionRedirect('staff', { ...restored, signingOut: true })).toBeNull();
  });

  it('returns home after sign-out, whether or not the server confirmed it', () => {
    expect(sessionRedirect('account', { ...restored, notice: 'signedOut' })).toBe('/');
    expect(sessionRedirect('account', { ...restored, notice: 'signOutError' })).toBe('/');
  });

  it('sends signed-in users away from sign-in and registration', () => {
    expect(sessionRedirect('guest', signedIn)).toBe('/account');
    expect(sessionRedirect('guest', restored)).toBeNull();
  });
});

describe('sessionRedirect routing table', () => {
  const restored: SessionState = { ...initialSessionState, restoring: false };
  // Columns: no profile, a Customer session, a DeliveryPerson session (no staff access), a Moderator session; null
  // means the page stays. Ticket 40 D21: the delivery area takes DeliveryPerson and higher, and a DeliveryPerson's
  // own area stays the account page.
  const table: Record<SessionGuard, (string | null)[]> = {
    guest: [null, '/account', '/account', '/staff'],
    account: ['/sign-in', null, null, null],
    staff: ['/sign-in', '/account', '/account', null],
    delivery: ['/sign-in', '/account', null, null],
  };
  const sessions = ['no profile', 'customer', 'delivery person', 'staff'] as const;
  const roles = { customer: 'CUSTOMER', 'delivery person': 'DELIVERY_PERSON', staff: 'MODERATOR' } as const;
  const cells = Object.entries(table).flatMap(([guard, targets]) =>
    sessions.map((kind, index) => [guard, kind, targets[index]])) as [SessionGuard, typeof sessions[number], string | null][];

  it.each(cells)('guard %s with %s goes to %s', (guard, kind, target) => {
    const state: SessionState = kind === 'no profile'
      ? restored
      : { ...restored, profile: { ...signedInUser, role: roles[kind] }, staff: kind === 'staff' };

    expect(sessionRedirect(guard, state)).toBe(target);
    // Nothing moves while the refresh-cookie restore is still running.
    expect(sessionRedirect(guard, { ...state, restoring: true })).toBeNull();
  });

  it('sends a staff page to sign-in, not home, once sign-out finishes', () => {
    expect(sessionRedirect('staff', { ...restored, notice: 'signedOut' })).toBe('/sign-in');
  });
});

describe('SessionProvider staff access', () => {
  it('shares the staff access from the restore and from sign-in', async () => {
    const source = createSessionSource({
      restoreSession: vi.fn().mockResolvedValue(restoredStaff),
      signIn: vi.fn().mockResolvedValue({ accessToken: 'access', user: signedInUser, staff: false }),
    });
    const session = await mountProvider(source);
    expect(session.current()).toMatchObject({ profile: adminUser, staff: true });

    await act(async () => { await session.current().signIn('sana', 'password'); });

    expect(session.current()).toMatchObject({ profile: signedInUser, staff: false });
  });

  it('clears the staff access on sign-out', async () => {
    const session = await mountProvider(createSessionSource({ restoreSession: vi.fn().mockResolvedValue(restoredStaff) }));

    await act(async () => session.current().signOut());

    expect(session.current()).toMatchObject({ profile: null, staff: null });
  });
});

describe('SessionProvider clears the search when a session ends', () => {
  const searched = () => {
    writeSearch({ q: 'private medicine search', sort: 'PRICE_ASC' });
    expect(sessionStorage.getItem(searchStorageKey)).not.toBeNull();
  };
  const expectCleared = () => {
    expect(readSearch()).toEqual(emptySearch);
    expect(sessionStorage.getItem(searchStorageKey)).toBeNull();
  };

  beforeEach(() => {
    sessionStorage.clear();
    resetSearchForTests();
  });

  it.each([
    ['a confirmed sign-out', vi.fn().mockResolvedValue(undefined)],
    ['an unconfirmed sign-out', vi.fn().mockRejectedValue(new Error('private failure detail'))],
  ])('on %s', async (_, signOut) => {
    const session = await mountProvider(createSessionSource({ restoreSession: vi.fn().mockResolvedValue(restoredCustomer), signOut }));
    searched();
    await act(async () => session.current().signOut());
    expectCleared();
  });

  it('when a protected request is still unauthorized', async () => {
    const session = await mountProvider(createSessionSource({
      restoreSession: vi.fn().mockResolvedValue(restoredCustomer),
      authenticatedFetch: vi.fn().mockRejectedValue(expired),
    }));
    searched();
    await act(async () => {
      await expect(session.current().authenticatedFetch('/api/user/me', { method: 'GET' }, vi.fn())).rejects.toBe(expired);
    });
    expectCleared();
  });

  it('when the restore finds an expired session', async () => {
    searched();
    await mountProvider(createSessionSource({ restoreSession: vi.fn().mockRejectedValue(expired) }));
    expectCleared();
  });

  it('but keeps it across sign-in, a missing session and other failures', async () => {
    searched();
    const session = await mountProvider(createSessionSource({
      authenticatedFetch: vi.fn().mockRejectedValue(new ApiError('INTERNAL_ERROR', 500)),
    }));
    await act(async () => { await session.current().signIn('customer@example.test', 'synthetic-password'); });
    await act(async () => {
      await expect(session.current().authenticatedFetch('/api/user/me', { method: 'GET' }, vi.fn())).rejects.toThrow();
    });
    expect(readSearch()).toMatchObject({ q: 'private medicine search', sort: 'PRICE_ASC' });
  });
});

describe('SessionProvider clears the cart only at sign-out (U-F48)', () => {
  const cartId = '7d1c3a90-2b8e-4c7f-9e11-0a4b5c6d7e01';
  const filled = () => {
    addToCart(cartId, 2, { name: 'Cetrizol 10', saleUnit: 'Strip of 10 tablets', price: '27.00' });
    expect(sessionStorage.getItem(cartStorageKey)).not.toBeNull();
  };
  const expectKept = () => {
    expect(readCart()).toEqual([expect.objectContaining({ productId: cartId, quantity: 2 })]);
    expect(sessionStorage.getItem(cartStorageKey)).not.toBeNull();
  };

  beforeEach(() => {
    sessionStorage.clear();
    resetSearchForTests();
    resetCartForTests();
  });

  it.each([
    ['a confirmed sign-out', vi.fn().mockResolvedValue(undefined)],
    ['an unconfirmed sign-out', vi.fn().mockRejectedValue(new Error('private failure detail'))],
  ])('clears the cart with the search on %s', async (_, signOut) => {
    const session = await mountProvider(createSessionSource({ restoreSession: vi.fn().mockResolvedValue(restoredCustomer), signOut }));
    filled();
    writeSearch({ q: 'private medicine search', sort: 'PRICE_ASC' });
    await act(async () => session.current().signOut());
    expect(readCart()).toEqual([]);
    expect(sessionStorage.getItem(cartStorageKey)).toBeNull();
    expect(readSearch()).toEqual(emptySearch);
  });

  it('keeps the cart when a protected request is still unauthorized, while the search is cleared', async () => {
    const session = await mountProvider(createSessionSource({
      restoreSession: vi.fn().mockResolvedValue(restoredCustomer),
      authenticatedFetch: vi.fn().mockRejectedValue(expired),
    }));
    filled();
    writeSearch({ q: 'private medicine search', sort: 'PRICE_ASC' });
    await act(async () => {
      await expect(session.current().authenticatedFetch('/api/user/me', { method: 'GET' }, vi.fn())).rejects.toBe(expired);
    });
    expect(readSearch()).toEqual(emptySearch);
    expectKept();
  });

  it('keeps the cart when the restore finds an expired session, while the search is cleared', async () => {
    filled();
    writeSearch({ q: 'private medicine search', sort: 'PRICE_ASC' });
    await mountProvider(createSessionSource({ restoreSession: vi.fn().mockRejectedValue(expired) }));
    expect(readSearch()).toEqual(emptySearch);
    expectKept();
  });

  it('clears the cart with the search on a completed-closure sign-out too, confirmed or not (Ticket 47)', async () => {
    for (const signOut of [vi.fn().mockResolvedValue(undefined), vi.fn().mockRejectedValue(new Error('private failure detail'))]) {
      sessionStorage.clear();
      resetSearchForTests();
      resetCartForTests();
      const session = await mountProvider(createSessionSource({ restoreSession: vi.fn().mockResolvedValue(restoredCustomer), signOut }));
      filled();
      writeSearch({ q: 'private medicine search', sort: 'PRICE_ASC' });
      await act(async () => session.current().signOut({ notice: 'accountClosed' }));
      expect(readCart()).toEqual([]);
      expect(sessionStorage.getItem(cartStorageKey)).toBeNull();
      expect(readSearch()).toEqual(emptySearch);
      await unmountAll();
    }
  });

  it('keeps the cart across sign-in', async () => {
    filled();
    const session = await mountProvider(createSessionSource());
    // The provider keeps it; since Ticket 24 the account cart sync merges it into the account and then removes it.
    await act(async () => { await session.current().signIn('customer@example.test', 'synthetic-password'); });
    expectKept();
  });
});

describe('SessionProvider forgets the merge notice when a session ends (T24 U-F41)', () => {
  const notice = [{ kind: 'unavailable', name: 'Cetrizol 10' }] as const;
  const expectCleared = () => {
    expect(sessionStorage.getItem(mergeNoticeKey)).toBeNull();
    expect(readMergeNotice()).toBeNull();
  };

  beforeEach(() => {
    sessionStorage.clear();
    resetMergeNoticeForTests();
    writeMergeNotice([...notice]);
  });

  it('on sign-out', async () => {
    const session = await mountProvider(createSessionSource({ restoreSession: vi.fn().mockResolvedValue(restoredCustomer) }));
    await act(async () => session.current().signOut());
    expectCleared();
  });

  it('on a completed-closure sign-out (Ticket 47)', async () => {
    const session = await mountProvider(createSessionSource({ restoreSession: vi.fn().mockResolvedValue(restoredCustomer) }));
    await act(async () => session.current().signOut({ notice: 'accountClosed' }));
    expectCleared();
  });

  it('when a protected request is still unauthorized', async () => {
    const session = await mountProvider(createSessionSource({
      restoreSession: vi.fn().mockResolvedValue(restoredCustomer),
      authenticatedFetch: vi.fn().mockRejectedValue(expired),
    }));
    await act(async () => {
      await expect(session.current().authenticatedFetch('/api/user/me', { method: 'GET' }, vi.fn())).rejects.toBe(expired);
    });
    expectCleared();
  });

  it('when the restore finds an expired session', async () => {
    await mountProvider(createSessionSource({ restoreSession: vi.fn().mockRejectedValue(expired) }));
    expectCleared();
  });

  it('but keeps it across a sign-in and a restored session', async () => {
    const session = await mountProvider(createSessionSource({ restoreSession: vi.fn().mockResolvedValue(restoredCustomer) }));
    await act(async () => { await session.current().signIn('customer@example.test', 'synthetic-password'); });
    expect(readMergeNotice()).toEqual(notice);
  });
});
