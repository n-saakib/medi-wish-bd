import { randomBytes, randomInt, randomUUID } from 'node:crypto';
import { expect, it } from 'vitest';
import { ApiError, apiRequest, endpoint } from '../src/lib/api';
import {
  deleteCartLine, loadAccountCart, markCartPricesSeen, mergeGuestCart, putCartLine, type AccountCart,
} from '../src/lib/accountCart';
import { createSessionClient, type SessionClient } from '../src/lib/session';
import { registerUser } from '../src/lib/user';

function apiBase(): string {
  const baseUrl = process.env.MEDI_WISH_API_URL;
  if (!baseUrl) throw new Error('Set MEDI_WISH_API_URL to the running test backend before integration tests.');
  return baseUrl;
}

type AuthenticatedSession = Pick<SessionClient, 'authenticatedFetch'>;

/** Sends the real client's requests without any Bearer token, so the API itself answers the anonymous call. */
function anonymousSession(baseUrl: string): AuthenticatedSession {
  return { authenticatedFetch: (path, init, readResponse) => apiRequest(fetch, endpoint(path, baseUrl), init, readResponse) };
}

const emptyCart = (cart: AccountCart['cart']) => {
  expect(cart.lines).toEqual([]);
  expect(cart.summary).toEqual({ items: '0.00', saving: '0.00', availableLines: 0, unavailableLines: 0 });
  expect(cart.pricedOn).toMatch(/^\d{4}-\d{2}-\d{2}$/);
};

it('ticket 24: every account cart route refuses an anonymous call with the bounded envelope, without echoing the request', async () => {
  const baseUrl = apiBase();
  const productId = randomUUID();
  const mergeId = randomUUID();
  const routes: { method: string; path: string; body?: string }[] = [
    { method: 'GET', path: '/api/user/me/cart' },
    { method: 'PUT', path: `/api/user/me/cart/lines/${productId}`, body: JSON.stringify({ quantity: 1 }) },
    { method: 'DELETE', path: `/api/user/me/cart/lines/${productId}` },
    { method: 'POST', path: '/api/user/me/cart/merges', body: JSON.stringify({ mergeId, lines: [{ productId, quantity: 1 }] }) },
    { method: 'PUT', path: '/api/user/me/cart/seen-prices' },
  ];
  for (const route of routes) {
    const headers = route.body ? { 'Content-Type': 'application/json' } : undefined;
    const response = await fetch(new URL(route.path, baseUrl), { method: route.method, headers, body: route.body });
    expect(response.status).toBe(401);
    expect(response.headers.get('cache-control')).toContain('no-store');
    const text = await response.text();
    expect(text).not.toContain(productId);
    expect(text).not.toContain(mergeId);
    const body = JSON.parse(text) as Record<string, unknown>;
    expect(Object.keys(body).sort()).toEqual(['code', 'message', 'requestId']);
    expect(body.code).toBe('AUTHENTICATION_REQUIRED');
    expect(body.requestId).toBe(response.headers.get('x-request-id'));
  }

  const session = anonymousSession(baseUrl);
  const calls: (() => Promise<AccountCart>)[] = [
    () => loadAccountCart(session),
    () => putCartLine(session, productId, 1),
    () => deleteCartLine(session, productId),
    () => mergeGuestCart(session, mergeId, [{ productId, quantity: 1 }]),
    () => markCartPricesSeen(session),
  ];
  for (const call of calls) {
    const failure = await call().catch((reason: unknown) => reason);
    expect(failure).toBeInstanceOf(ApiError);
    expect(failure).toMatchObject({ code: 'AUTHENTICATION_REQUIRED', status: 401 });
    expect((failure as Error).message).not.toContain(productId);
    expect((failure as Error).message).not.toContain(mergeId);
  }
});

it('ticket 24: a signed-in Customer reads, merges into and commands an empty account cart through the real client', async () => {
  const baseUrl = apiBase();
  const customer = {
    username: `cart.${randomBytes(4).toString('hex')}`,
    mobile: `018${randomInt(10_000_000, 100_000_000)}`,
    password: `Synthetic-${randomBytes(8).toString('hex')}`,
  };
  await registerUser(customer, { baseUrl });
  const session = createSessionClient({ baseUrl });
  await session.signIn(customer.username, customer.password);

  const loaded = await loadAccountCart(session);
  emptyCart(loaded.cart);
  expect(loaded.seenPrices).toEqual([]);
  expect(loaded.accountState).toBe('ACTIVE');
  expect(loaded.merge).toBeNull();

  const unlisted = randomUUID();
  const notFound = await putCartLine(session, unlisted, 1).catch((reason: unknown) => reason);
  expect(notFound).toBeInstanceOf(ApiError);
  expect(notFound).toMatchObject({ code: 'NOT_FOUND', status: 404 });
  expect((notFound as Error).message).not.toContain(unlisted);

  const mergeId = randomUUID();
  const merged = await mergeGuestCart(session, mergeId, [{ productId: unlisted, quantity: 2 }]);
  emptyCart(merged.cart);
  expect(merged.merge).toEqual({
    mergeId, replayed: false, merged: [], capped: [], notMerged: [{ productId: unlisted, reason: 'UNAVAILABLE' }],
  });
  const replay = await mergeGuestCart(session, mergeId, [{ productId: unlisted, quantity: 2 }]);
  expect(replay.merge).toEqual({ ...merged.merge, replayed: true });
  emptyCart(replay.cart);

  const deleted = await deleteCartLine(session, unlisted);
  emptyCart(deleted.cart);
  expect(deleted.merge).toBeNull();
  const seen = await markCartPricesSeen(session);
  emptyCart(seen.cart);
  expect(seen.seenPrices).toEqual([]);
  expect(await loadAccountCart(session)).toEqual(seen);
});
