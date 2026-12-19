import { describe, expect, it, vi } from 'vitest';
import { ApiError, requestFailure } from '../src/lib/api';
import { loadClosure, projectClosure, requestClosure } from '../src/lib/accountClosure';
import { apiErrorResponse, closureBody } from './fakeApi';

// Ticket 46 U-F1: the closure view projection, the two requests' method, path and body, and the bounded errors.
// Ticket 47 U-F1: the projection also accepts the terminal state `CLOSED` (the answer of an immediate completion).

const requestedAt = '2026-12-16T09:30:12.345Z';

/** A session whose `authenticatedFetch` answers with `response` and records what it was asked. */
function session(response: () => Response | Promise<Response> = () => Response.json(closureBody())) {
  const calls: { path: string; init: RequestInit }[] = [];
  return {
    calls,
    async authenticatedFetch<T>(path: string, init: RequestInit, read: (response: Response) => Promise<T>): Promise<T> {
      calls.push({ path, init });
      return read(await response());
    },
  };
}

describe('projectClosure (U-F1)', () => {
  it('accepts an active account and a closing one, with or without a request time', () => {
    expect(projectClosure(closureBody())).toEqual({ state: 'ACTIVE', requestedAt: null, openItems: 2 });
    expect(projectClosure(closureBody({ state: 'CLOSURE_REQUESTED', requestedAt, openItems: 0 })))
      .toEqual({ state: 'CLOSURE_REQUESTED', requestedAt, openItems: 0 });
    expect(projectClosure(closureBody({ state: 'CLOSURE_REQUESTED', openItems: 1 }))?.requestedAt).toBeNull();
  });

  it('accepts the terminal CLOSED state, the answer of an immediate completion (Ticket 47)', () => {
    expect(projectClosure(closureBody({ state: 'CLOSED', requestedAt, openItems: 0 })))
      .toEqual({ state: 'CLOSED', requestedAt, openItems: 0 });
  });

  it('reads and requests a CLOSED view as the projected view, so the page can sign out (Ticket 47)', async () => {
    const closed = () => Response.json(closureBody({ state: 'CLOSED', requestedAt, openItems: 0 }));
    await expect(requestClosure(session(closed), 'x')).resolves.toEqual({ state: 'CLOSED', requestedAt, openItems: 0 });
    await expect(loadClosure(session(closed))).resolves.toEqual({ state: 'CLOSED', requestedAt, openItems: 0 });
  });

  it.each([
    ['a missing key', () => ({ state: 'ACTIVE', openItems: 2 })],
    ['an extra key', () => ({ ...closureBody(), id: 'x' })],
    ['an unknown state', () => closureBody({ state: 'CLOSING' })],
    ['a lower-case closed state', () => closureBody({ state: 'closed' })],
    ['a lower-case state', () => closureBody({ state: 'active' })],
    ['a non-string request time', () => ({ ...closureBody(), requestedAt: 5 })],
    ['a request time that is not an instant', () => closureBody({ requestedAt: 'yesterday' })],
    ['a request time with an offset', () => closureBody({ requestedAt: '2026-12-16T09:30:12+06:00' })],
    ['a negative count', () => closureBody({ openItems: -1 })],
    ['a fractional count', () => closureBody({ openItems: 1.5 })],
    ['a count above the safe integers', () => closureBody({ openItems: 2 ** 53 })],
    ['a string count', () => ({ ...closureBody(), openItems: '2' })],
    ['a null count', () => ({ ...closureBody(), openItems: null })],
    ['an array', () => []],
    ['null', () => null],
  ])('rejects %s', (_name, make) => {
    expect(projectClosure(make())).toBeUndefined();
  });
});

describe('closure requests (U-F1)', () => {
  it('reads the progress with a bodiless GET and returns the projected view', async () => {
    const client = session(() => Response.json(closureBody({ openItems: 3 })));
    await expect(loadClosure(client)).resolves.toEqual({ state: 'ACTIVE', requestedAt: null, openItems: 3 });
    expect(client.calls.map(({ path, init }) => [init.method, path, init.body ?? null])).toEqual([['GET', '/api/user/me/closure', null]]);
  });

  it('requests closure with exactly the one-key body, untrimmed, and returns the closing view', async () => {
    const client = session(() => Response.json(closureBody({ state: 'CLOSURE_REQUESTED', requestedAt })));
    await expect(requestClosure(client, ' Synthetic Pass ')).resolves.toEqual({ state: 'CLOSURE_REQUESTED', requestedAt, openItems: 2 });
    expect(client.calls).toHaveLength(1);
    expect(client.calls[0].path).toBe('/api/user/me/closure');
    expect(client.calls[0].init.method).toBe('POST');
    expect(client.calls[0].init.headers).toEqual({ 'Content-Type': 'application/json' });
    expect(JSON.parse(String(client.calls[0].init.body))).toEqual({ currentPassword: ' Synthetic Pass ' });
    expect(Object.keys(JSON.parse(String(client.calls[0].init.body)))).toEqual(['currentPassword']);
  });

  it.each([
    [400, 'CURRENT_PASSWORD_INVALID'], [400, 'INVALID_REQUEST'], [401, 'AUTHENTICATION_REQUIRED'], [403, 'ACCESS_DENIED'],
    [409, 'ACCOUNT_CLOSING'], [429, 'TOO_MANY_ATTEMPTS'], [500, 'INTERNAL_ERROR'],
  ])('maps %i %s to a bounded error', async (status, code) => {
    await expect(requestClosure(session(() => apiErrorResponse(status, code)), 'x')).rejects.toEqual(new ApiError(code, status));
    await expect(loadClosure(session(() => apiErrorResponse(status, code)))).rejects.toEqual(new ApiError(code, status));
  });

  it('refuses any success status but 200, and a malformed 200 answer, as bounded errors', async () => {
    await expect(requestClosure(session(() => new Response(null, { status: 204 })), 'x')).rejects.toBeInstanceOf(ApiError);
    await expect(loadClosure(session(() => Response.json({ ...closureBody(), extra: true })))).rejects
      .toMatchObject({ code: 'INVALID_RESPONSE' });
  });

  it('keeps a network failure as the session client reports it', async () => {
    const failing = { authenticatedFetch: vi.fn().mockRejectedValue(requestFailure()) };
    await expect(requestClosure(failing, 'x')).rejects.toMatchObject({ code: 'REQUEST_FAILED', status: 0 });
  });
});
