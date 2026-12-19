// @vitest-environment jsdom

import { act, createElement } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AccountClosure } from '../src/account/AccountClosure';
import { useSession, type SessionContextValue } from '../src/auth/SessionProvider';
import { ApiError, requestFailure } from '../src/lib/api';
import type { SessionClient } from '../src/lib/session';
import { apiErrorResponse, closureBody, deferred, restoredCustomer } from './fakeApi';
import { createSessionSource, renderWithSession, requiredElement, setInputValue, settle, submitForm, unmountAll } from './renderWithSession';

// Ticket 46 U-F2: the closure page against a faked `authenticatedFetch` (the contract of implementation plan sections 4 and 10).
// Ticket 47 U-F2: the third bullet is `closure.deletion`, and a `CLOSED` view (the submit answer, the stale-form 409 reload
// and the first load) signs out with the `accountClosed` notice instead of showing the closing warning.

const router = vi.hoisted(() => ({ replace: vi.fn() }));
vi.mock('next/navigation', () => ({ useRouter: () => router, usePathname: () => '/account/closure' }));
const cart = vi.hoisted(() => ({ reload: vi.fn() }));
vi.mock('../src/cart/accountCartStore', () => ({ reloadAccountCart: cart.reload }));

const requestedAt = '2026-12-16T09:30:12.345Z';
const closing = (openItems: number) => closureBody({ state: 'CLOSURE_REQUESTED', requestedAt, openItems });
const closed = () => closureBody({ state: 'CLOSED', requestedAt, openItems: 0 });
const deletionText = {
  waiting: 'When they finish, we delete your profile, addresses and cart.',
  none: 'We delete your profile, addresses and cart straight away.',
};

beforeEach(() => { router.replace.mockClear(); cart.reload.mockClear(); });
afterEach(unmountAll);

type Answer = Response | Promise<Response> | Error;
/** Routes `GET` and `POST` of the closure route to `read` and `write` and records each call. */
function closureSource(read: () => Answer, write: () => Answer = () => Response.json(closing(2)),
  overrides: Parameters<typeof createSessionSource>[0] = {}) {
  const calls: { method: string; body: unknown }[] = [];
  const authenticatedFetch: SessionClient['authenticatedFetch'] = async (_path, init, reader) => {
    calls.push({ method: String(init.method), body: init.body ? JSON.parse(String(init.body)) : null });
    const answer = await (init.method === 'POST' ? write() : read());
    if (answer instanceof Error) throw answer;
    return reader(answer);
  };
  const posts = () => calls.filter((call) => call.method === 'POST');
  const source = createSessionSource({ restoreSession: vi.fn().mockResolvedValue(restoredCustomer), authenticatedFetch, ...overrides });
  return { calls, posts, source };
}

const render = (source: ReturnType<typeof closureSource>) => renderWithSession(createElement(AccountClosure), source.source);
/** Mounts the page beside a probe that holds the session, so a test can read the notice the sign-out left. */
async function renderWithNotice(source: ReturnType<typeof closureSource>) {
  let latest: SessionContextValue | undefined;
  function Probe() {
    latest = useSession();
    return null;
  }
  const view = await renderWithSession(createElement('div', null, createElement(AccountClosure), createElement(Probe)), source.source);
  return { view, notice: () => latest?.notice };
}
const input = (view: HTMLElement) => requiredElement<HTMLInputElement>(view, '#closure-password');
const submitButton = (view: HTMLElement) => requiredElement<HTMLButtonElement>(view, 'button[type="submit"]');
const fieldError = (view: HTMLElement) => view.querySelector('#closure-password-error')?.textContent ?? null;

describe('AccountClosure form (U-F2)', () => {
  it('shows a checking status first, then the three bullets, the labelled password field and the danger button', async () => {
    const read = deferred<Response>();
    const view = await render(closureSource(() => read.promise));
    expect(requiredElement(view, '[role="status"]').textContent).toBe('Checking your account…');
    expect(view.querySelector('form')).toBeNull();
    await act(async () => read.resolve(Response.json(closureBody())));
    await settle();

    expect(requiredElement(view, 'h1').textContent).toBe('Close account');
    expect([...view.querySelectorAll('li')].map((item) => item.textContent)).toEqual([
      'You can’t place new orders from now on.', 'You can still follow your 2 open orders and refunds.',
      deletionText.waiting,
    ]);
    expect(view.querySelector('label[for="closure-password"]')?.textContent).toBe('Password');
    expect(input(view).type).toBe('password');
    expect(input(view).autocomplete).toBe('current-password');
    expect(input(view).maxLength).toBe(128);
    expect(submitButton(view).className).toBe('btn btn-danger');
    expect(submitButton(view).textContent).toBe('Close my account');
    expect(view.querySelector('[role="alert"]')).toBeNull();
  });

  it.each([
    [0, 'You have no open orders or refunds.'], [1, 'You can still follow your 1 open order or refund.'],
    [5, 'You can still follow your 5 open orders and refunds.'],
  ])('says the open-work count for %i items', async (openItems, text) => {
    const view = await render(closureSource(() => Response.json(closureBody({ openItems }))));
    expect(view.querySelectorAll('li')[1].textContent).toBe(text);
  });

  it.each([
    [0, deletionText.none], [1, deletionText.waiting], [2, deletionText.waiting], [7, deletionText.waiting],
  ])('says in the third bullet what happens to the data for %i open items, and no longer says the account is read-only', async (openItems, text) => {
    const view = await render(closureSource(() => Response.json(closureBody({ openItems }))));
    expect(view.querySelectorAll('li')[2].textContent).toBe(text);
    expect(view.textContent).not.toContain('can no longer be changed');
  });

  it('refuses an empty and a whitespace-only password without a request, focuses the field and clears on input', async () => {
    const api = closureSource(() => Response.json(closureBody()));
    const view = await render(api);

    await submitForm(view);
    expect(fieldError(view)).toBe('Enter your password.');
    expect(input(view).getAttribute('aria-invalid')).toBe('true');
    expect(input(view).getAttribute('aria-describedby')).toBe('closure-password-error');
    expect(document.activeElement).toBe(input(view));

    setInputValue(view, '#closure-password', '   ');
    expect(fieldError(view)).toBeNull();
    expect(input(view).hasAttribute('aria-invalid')).toBe(false);
    await submitForm(view);
    expect(fieldError(view)).toBe('Enter your password.');
    expect(document.activeElement).toBe(input(view));
    expect(api.posts()).toHaveLength(0);
  });

  it('sends the typed password untrimmed, holds one request at a time and replaces the form with the focused warning', async () => {
    const held = deferred<Response>();
    const api = closureSource(() => Response.json(closureBody()), () => held.promise);
    const view = await render(api);
    setInputValue(view, '#closure-password', ' Synthetic Pass ');
    await submitForm(view);

    expect(submitButton(view).disabled).toBe(true);
    expect(submitButton(view).textContent).toBe('Closing your account…');
    expect(input(view).readOnly).toBe(true);
    await submitForm(view);
    expect(api.posts()).toHaveLength(1);
    expect(api.posts()[0].body).toEqual({ currentPassword: ' Synthetic Pass ' });

    await act(async () => held.resolve(Response.json(closing(2))));
    await settle();
    const alert = requiredElement(view, '[role="status"]');
    expect(alert.textContent).toBe('Closing when 2 open items finish. View them');
    expect(alert.className).toBe('alert alert-warn');
    expect(document.activeElement).toBe(alert);
    expect(requiredElement(alert, 'a').getAttribute('href')).toBe('/account/orders');
    expect(requiredElement(alert, 'a').className).toBe('closure-open-link');
    expect(view.querySelector('form')).toBeNull();
    expect(view.querySelector('ul')).toBeNull();
    expect(view.textContent).not.toContain(' Synthetic Pass ');
    expect(cart.reload).toHaveBeenCalledTimes(1);
  });

  it('says one open item after success and offers View them', async () => {
    const view = await render(closureSource(() => Response.json(closureBody()), () => Response.json(closing(1))));
    setInputValue(view, '#closure-password', 'Synthetic-Pass-1');
    await submitForm(view);
    await settle();
    expect(requiredElement(view, '[role="status"]').textContent).toBe('Closing when 1 open item finishes. View them');
    expect(view.querySelector('a') !== null).toBe(true);
  });

  // Ticket 47: E1 with nothing open answers CLOSED, so a closing view of 0 can only be a loaded CLOSURE_REQUESTED view.
  it('says "Your account is closing." without View them for a loaded closing view of 0 items', async () => {
    const view = await render(closureSource(() => Response.json(closing(0))));
    expect(requiredElement(view, '[role="status"]').textContent).toBe('Your account is closing.');
    expect(view.querySelector('a')).toBeNull();
  });

  it('shows the closing warning, with no form and no cart reload, when the page loads closing', async () => {
    const api = closureSource(() => Response.json(closing(2)));
    const view = await render(api);
    expect(requiredElement(view, '[role="status"]').textContent).toBe('Closing when 2 open items finish. View them');
    expect(view.querySelector('form')).toBeNull();
    expect(api.posts()).toHaveLength(0);
    expect(cart.reload).not.toHaveBeenCalled();
  });
});

describe('AccountClosure completed account (Ticket 47 U-F2)', () => {
  const signedOutWith = (source: ReturnType<typeof closureSource>) => vi.mocked(source.source.signOut);

  it('signs out once with the accountClosed notice when the request answers CLOSED, keeping no password or closure content', async () => {
    const signOut = vi.fn().mockResolvedValue(undefined);
    const api = closureSource(() => Response.json(closureBody()), () => Response.json(closed()), { signOut });
    const { view, notice } = await renderWithNotice(api);
    setInputValue(view, '#closure-password', 'Synthetic-Pass-1');
    await submitForm(view);
    await settle();

    expect(signedOutWith(api)).toHaveBeenCalledTimes(1);
    expect(notice(), 'the sign-out carries the accountClosed notice, not signedOut').toBe('accountClosed');
    expect(api.posts()).toHaveLength(1);
    expect(view.querySelector('form')).toBeNull();
    expect(view.querySelector('input')).toBeNull();
    expect(view.querySelector('[role="status"]')).toBeNull();
    expect(view.querySelector('[role="alert"]')).toBeNull();
    expect(view.textContent).not.toContain('Synthetic-Pass-1');
    expect(view.textContent).not.toContain('Your account is closing');
    expect(cart.reload, 'the closing state is never shown, so the cart is not reloaded').not.toHaveBeenCalled();
  });

  it('sends the visitor to the home page, not to sign-in, because the session notice is accountClosed (B-UI2)', async () => {
    const api = closureSource(() => Response.json(closureBody()), () => Response.json(closed()));
    const { view, notice } = await renderWithNotice(api);
    setInputValue(view, '#closure-password', 'Synthetic-Pass-1');
    await submitForm(view);
    await settle();
    expect(notice()).toBe('accountClosed');
    expect(router.replace).toHaveBeenCalledWith('/');
    expect(router.replace).not.toHaveBeenCalledWith('/sign-in');
  });

  it('still ends the session when the logout call fails, because every session is already revoked', async () => {
    const signOut = vi.fn().mockRejectedValue(new Error('network'));
    const api = closureSource(() => Response.json(closureBody()), () => Response.json(closed()), { signOut });
    const { view, notice } = await renderWithNotice(api);
    setInputValue(view, '#closure-password', 'Synthetic-Pass-1');
    await submitForm(view);
    await settle();
    expect(signOut).toHaveBeenCalledTimes(1);
    expect(notice(), 'a failed logout still shows accountClosed, not signOutError').toBe('accountClosed');
    expect(view.querySelector('form')).toBeNull();
    expect(router.replace).toHaveBeenCalledWith('/');
  });

  it('signs out from the first load of a CLOSED view and shows no closure content', async () => {
    const api = closureSource(() => Response.json(closed()));
    const { view, notice } = await renderWithNotice(api);
    expect(signedOutWith(api)).toHaveBeenCalledTimes(1);
    expect(notice()).toBe('accountClosed');
    expect(api.posts()).toHaveLength(0);
    expect(view.querySelector('form')).toBeNull();
    expect(view.querySelector('ul')).toBeNull();
    expect(view.querySelector('[role="status"]')).toBeNull();
    expect(cart.reload).not.toHaveBeenCalled();
  });

  it('signs out when the re-read after a 409 ACCOUNT_CLOSING answers CLOSED, without showing the closing warning', async () => {
    let reads = 0;
    const api = closureSource(
      () => (reads += 1) === 1 ? Response.json(closureBody()) : Response.json(closed()),
      () => apiErrorResponse(409, 'ACCOUNT_CLOSING'),
    );
    const { view, notice } = await renderWithNotice(api);
    setInputValue(view, '#closure-password', 'Synthetic-Pass-1');
    await submitForm(view);
    await settle();
    expect(signedOutWith(api)).toHaveBeenCalledTimes(1);
    expect(notice()).toBe('accountClosed');
    expect(view.querySelector('[role="status"]')).toBeNull();
    expect(view.querySelector('[role="alert"]')).toBeNull();
    expect(cart.reload).not.toHaveBeenCalled();
  });

  it('does not sign out for an ACTIVE or a CLOSURE_REQUESTED view', async () => {
    for (const answer of [closureBody(), closing(2)]) {
      const api = closureSource(() => Response.json(answer));
      await render(api);
      expect(signedOutWith(api)).not.toHaveBeenCalled();
    }
  });
});

describe('AccountClosure failures (U-F2)', () => {
  it('shows a wrong password on the field, keeps the form and the typed value, and clears the error on input', async () => {
    const api = closureSource(() => Response.json(closureBody()), () => apiErrorResponse(400, 'CURRENT_PASSWORD_INVALID'));
    const view = await render(api);
    setInputValue(view, '#closure-password', 'Synthetic-wrong');
    await submitForm(view);
    await settle();
    expect(fieldError(view)).toBe('That password isn’t correct.');
    expect(input(view).getAttribute('aria-invalid')).toBe('true');
    expect(document.activeElement).toBe(input(view));
    expect(input(view).value).toBe('Synthetic-wrong');
    expect(submitButton(view).disabled).toBe(false);
    expect(requiredElement(view, '[role="alert"]').id).toBe('closure-password-error');
    setInputValue(view, '#closure-password', 'Synthetic-wrong2');
    expect(fieldError(view)).toBeNull();
    expect(cart.reload).not.toHaveBeenCalled();
  });

  it.each([
    ['429', () => apiErrorResponse(429, 'TOO_MANY_ATTEMPTS'), 'Too many attempts. Try again later.'],
    ['500', () => apiErrorResponse(500, 'INTERNAL_ERROR'), 'The request could not be completed.'],
    ['a lost answer', () => requestFailure(), 'The request could not be completed.'],
    ['400 INVALID_REQUEST', () => apiErrorResponse(400, 'INVALID_REQUEST'), 'Check your details and try again.'],
    ['403', () => apiErrorResponse(403, 'ACCESS_DENIED'), 'You don’t have permission to do that.'],
  ])('maps %s to its message on the field, keeps the password and re-enables the button', async (_name, answer, text) => {
    const api = closureSource(() => Response.json(closureBody()), answer);
    const view = await render(api);
    setInputValue(view, '#closure-password', 'Synthetic-Pass-1');
    await submitForm(view);
    await settle();
    expect(fieldError(view)).toBe(text);
    expect(input(view).value).toBe('Synthetic-Pass-1');
    expect(submitButton(view).disabled).toBe(false);
    expect(requiredElement(view, '[role="alert"]').id).toBe('closure-password-error');
  });

  it('hands a 401 after a failed refresh to the session, which expires and sends the visitor to sign in', async () => {
    const view = await render(closureSource(() => Response.json(closureBody()), () => new ApiError('AUTHENTICATION_REQUIRED', 401)));
    setInputValue(view, '#closure-password', 'Synthetic-Pass-1');
    await submitForm(view);
    await settle();
    expect(view.querySelector('form')).toBeNull();
    expect(router.replace).toHaveBeenCalledWith('/sign-in');
  });

  it('answers a retry after a lost response with 409 by reading the request and showing the warning without an error', async () => {
    let writes = 0;
    let reads = 0;
    const api = closureSource(
      () => (reads += 1) === 1 ? Response.json(closureBody()) : Response.json(closing(2)),
      () => (writes += 1) === 1 ? requestFailure() : apiErrorResponse(409, 'ACCOUNT_CLOSING'),
    );
    const view = await render(api);
    setInputValue(view, '#closure-password', 'Synthetic-Pass-1');
    await submitForm(view);
    await settle();
    expect(fieldError(view)).toBe('The request could not be completed.');
    await submitForm(view);
    await settle();
    expect(requiredElement(view, '[role="status"]').textContent).toBe('Closing when 2 open items finish. View them');
    expect(view.querySelector('[role="alert"]')).toBeNull();
    expect(view.querySelector('form')).toBeNull();
    expect(api.posts()).toHaveLength(2);
    expect(api.calls.filter((call) => call.method === 'GET')).toHaveLength(2);
    expect(cart.reload).toHaveBeenCalledTimes(1);
  });

  it('shows the field error when the re-read after a 409 fails', async () => {
    let reads = 0;
    const api = closureSource(
      () => (reads += 1) === 1 ? Response.json(closureBody()) : apiErrorResponse(500, 'INTERNAL_ERROR'),
      () => apiErrorResponse(409, 'ACCOUNT_CLOSING'),
    );
    const view = await render(api);
    setInputValue(view, '#closure-password', 'Synthetic-Pass-1');
    await submitForm(view);
    await settle();
    expect(fieldError(view)).toBe('The request could not be completed.');
    expect(view.querySelector('form')).not.toBeNull();
  });

  it('shows the load error with Try again, no form and no request, and Try again reads again', async () => {
    let reads = 0;
    const api = closureSource(() => (reads += 1) === 1 ? apiErrorResponse(500, 'INTERNAL_ERROR') : Response.json(closureBody()));
    const view = await render(api);
    expect(requiredElement(view, '[role="alert"]').textContent).toBe('The request could not be completed.');
    expect(view.querySelector('form')).toBeNull();
    expect(view.querySelector('[role="status"]')).toBeNull();
    expect(api.posts()).toHaveLength(0);
    const retry = requiredElement<HTMLButtonElement>(view, 'button');
    expect(retry.textContent).toBe('Try again');
    await act(async () => retry.click());
    await settle();
    expect(view.querySelector('[role="alert"]')).toBeNull();
    expect(input(view)).toBeTruthy();
  });

  it('shows access denied with no form and no Try again for a user who may not close an account', async () => {
    const view = await render(closureSource(() => apiErrorResponse(403, 'ACCESS_DENIED')));
    expect(requiredElement(view, '[role="alert"]').textContent).toBe('You don’t have permission to do that.');
    expect(view.querySelector('form')).toBeNull();
    expect(view.querySelector('button')).toBeNull();
  });

  it('shows nothing and sends no request for a signed-out visitor, who is sent to sign in', async () => {
    const authenticatedFetch = vi.fn();
    const view = await renderWithSession(createElement(AccountClosure), createSessionSource({ authenticatedFetch }));
    expect(view.querySelector('h1')).toBeNull();
    expect(authenticatedFetch).not.toHaveBeenCalled();
    expect(router.replace).toHaveBeenCalledWith('/sign-in');
  });
});
