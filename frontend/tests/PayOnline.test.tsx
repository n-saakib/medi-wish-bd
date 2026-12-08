// @vitest-environment jsdom
import { act, createElement } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { PayOnline } from '../src/checkout/PayOnline';
import { openGatewayPage } from '../src/lib/checkout';
import { apiErrorResponse, apiRoutes, deferred, restoredCustomer } from './fakeApi';
import { createSessionSource, renderWithSession, requiredElement, settle, unmountAll } from './renderWithSession';

vi.mock('next/navigation', () => ({ usePathname: () => '/checkout', useRouter: () => ({ push: vi.fn() }) }));
vi.mock('next/link', () => ({ default: ({ href, children, ...props }: React.AnchorHTMLAttributes<HTMLAnchorElement> & { href: string }) =>
  createElement('a', { href, ...props }, children) }));
vi.mock('../src/lib/checkout', async (importOriginal) => ({ ...await importOriginal(), openGatewayPage: vi.fn() }));

const baseUrl = 'https://api.example.test';
const trackingNumber = 'MW-7K3Q-92XD';
const total = '117.25';
const gatewayUrl = 'https://gateway.example.test/gateway/0123456789abcdef0123456789abcdef';
const opened = (replayed = false) =>
  Response.json({ attempt: { state: 'OPEN', amount: total, currency: 'BDT', gatewayUrl }, replayed }, { status: replayed ? 200 : 201 });
const verifying = (replayed = false) =>
  Response.json({ attempt: { state: 'VERIFYING', amount: total, currency: 'BDT' }, replayed }, { status: replayed ? 200 : 201 });

type Answer = () => Response | Promise<Response>;
type Sent = { body: { trackingNumber: string; attemptKey: string; expectedAmount: string }; csrf: string | null; options?: unknown };
let answer: Answer;
let sent: Sent[];
let container: HTMLElement;

beforeEach(() => {
  sent = [];
  answer = () => opened();
  vi.mocked(openGatewayPage).mockClear();
});
afterEach(unmountAll);

async function mountGuest() {
  const api = apiRoutes({
    '/api/checkout/guest-orders/payment-attempts': async (request) => {
      sent.push({ body: await request.json() as Sent['body'], csrf: request.headers.get('X-XSRF-TOKEN') });
      return answer();
    },
  });
  container = await renderWithSession(createElement(PayOnline, { trackingNumber, total, guest: true, api: { baseUrl, fetch: api.fetch } }));
}

async function mountAccount() {
  const source = createSessionSource({
    restoreSession: vi.fn().mockResolvedValue(restoredCustomer),
    authenticatedFetch: async (path, init, read, options) => {
      expect(path).toBe('/api/user/me/orders/payment-attempts');
      sent.push({ body: JSON.parse(String(init.body)) as Sent['body'], csrf: new Headers(init.headers).get('X-XSRF-TOKEN'), options });
      return read(await answer());
    },
  });
  container = await renderWithSession(createElement(PayOnline, { trackingNumber, total, guest: false }), source);
}

const buttons = () => [...container.querySelectorAll('button')];
const button = (name: string) => buttons().find((candidate) => candidate.textContent === name);
const links = () => [...container.querySelectorAll('a')].map((link) => [link.textContent, link.getAttribute('href')]);
const press = async (name: string) => {
  const target = button(name);
  if (!target) throw new Error(`No ${name} button`);
  await act(async () => { target.click(); });
  await settle();
};
const keys = () => sent.map((request) => request.body.attemptKey);

describe('Pay online (Ticket 27 U-F3)', () => {
  it('sends the Order, a new key and the amount with a guest CSRF token, then opens the gateway page', async () => {
    await mountGuest();
    expect(buttons().map((candidate) => [candidate.textContent, candidate.className])).toEqual([['Pay ৳117.25 online', 'btn btn-primary btn-block']]);
    expect(container.textContent).toContain('Pay ৳117.25 online to complete your order.');
    await press('Pay ৳117.25 online');
    expect(sent).toEqual([{ body: { trackingNumber, attemptKey: expect.stringMatching(/^[0-9a-f-]{36}$/), expectedAmount: total }, csrf: 'csrf' }]);
    expect(openGatewayPage).toHaveBeenCalledWith(gatewayUrl);
    expect(button('Opening payment…')?.disabled).toBe(true);
  });

  it('makes Pay pressable again with the same key if the tab has not left 10 s after OPEN, and not after unmount', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      await mountGuest();
      await press('Pay ৳117.25 online');
      await act(async () => { vi.advanceTimersByTime(9_000); });
      expect(button('Opening payment…')?.disabled).toBe(true);
      await act(async () => { vi.advanceTimersByTime(1_000); });
      const pay = button('Pay ৳117.25 online');
      expect(pay?.disabled).toBe(false);
      expect(pay?.hasAttribute('aria-busy')).toBe(false);
      answer = () => opened(true);
      await press('Pay ৳117.25 online');
      expect(sent.map((request) => request.body)).toEqual([sent[0].body, sent[0].body]);
      expect(openGatewayPage).toHaveBeenCalledTimes(2);
      await unmountAll();
      expect(vi.getTimerCount()).toBe(0);
    } finally {
      vi.useRealTimers();
    }
  });

  it('sends one request for a double click and reads "Opening payment…" while busy', async () => {
    const held = deferred<Response>();
    answer = () => held.promise;
    await mountGuest();
    const pay = button('Pay ৳117.25 online')!;
    await act(async () => { pay.click(); pay.click(); });
    await settle();
    expect(pay.textContent).toBe('Opening payment…');
    expect(pay.getAttribute('aria-busy')).toBe('true');
    expect(pay.disabled).toBe(true);
    held.resolve(opened());
    await settle();
    expect(sent).toHaveLength(1);
  });

  it('sends an account initiation through the session with the 30 s timeout and no CSRF', async () => {
    await mountAccount();
    await press('Pay ৳117.25 online');
    expect(sent).toEqual([{ body: expect.objectContaining({ trackingNumber, expectedAmount: total }), csrf: null, options: { timeoutMs: 30_000 } }]);
    expect(openGatewayPage).toHaveBeenCalledWith(gatewayUrl);
  });

  it('shows the focused notice with My orders and Check again on VERIFYING; Check again resends the key and opens a later OPEN', async () => {
    answer = () => verifying();
    await mountAccount();
    await press('Pay ৳117.25 online');
    const notice = requiredElement<HTMLElement>(container, 'section');
    expect(document.activeElement).toBe(notice);
    expect(requiredElement(notice, 'h2').textContent).toBe('Confirming your payment');
    expect(notice.textContent).toContain('Please don’t pay again.');
    expect([...notice.querySelectorAll('a')].map((link) => link.getAttribute('href'))).toEqual(['/account/orders']);
    expect(buttons().map((candidate) => candidate.textContent)).toEqual(['Check again']);
    expect(container.textContent, 'no "pay to complete" note beside the notice').not.toContain('to complete your order');
    answer = () => verifying(true);
    await press('Check again');
    expect(container.textContent).toContain('Confirming your payment');
    answer = () => opened(true);
    await press('Check again');
    expect(new Set(keys()).size).toBe(1);
    expect(sent.map((request) => request.body)).toEqual([sent[0].body, sent[0].body, sent[0].body]);
    expect(openGatewayPage).toHaveBeenCalledWith(gatewayUrl);
  });

  it('names the notice and describes it with "Please don’t pay again."', async () => {
    answer = () => verifying();
    await mountGuest();
    await press('Pay ৳117.25 online');
    const notice = requiredElement<HTMLElement>(container, 'section');
    expect(document.getElementById(notice.getAttribute('aria-describedby')!)?.textContent).toBe('Please don’t pay again.');
  });

  it.each([
    ['a lost answer', () => Promise.reject(new TypeError('Failed to fetch'))],
    ['a 5xx', () => apiErrorResponse(500, 'INTERNAL_ERROR')],
    ['ACCESS_DENIED', () => apiErrorResponse(403, 'ACCESS_DENIED')],
    ['PAYMENT_CHANGED', () => apiErrorResponse(409, 'PAYMENT_CHANGED')],
    ['a repeated VERIFYING', () => verifying(true)],
  ])('keeps the notice and Check again after %s on Check again, and focuses it again', async (_, outcome: Answer) => {
    answer = () => verifying();
    await mountGuest();
    await press('Pay ৳117.25 online');
    (document.activeElement as HTMLElement).blur();
    answer = outcome;
    await press('Check again');
    const notice = requiredElement<HTMLElement>(container, 'section');
    expect(notice.textContent).toContain('Please don’t pay again.');
    expect(document.activeElement).toBe(notice);
    expect(container.querySelector('[role="alert"]')).toBeNull();
    expect(buttons().map((candidate) => [candidate.textContent, candidate.disabled])).toEqual([['Check again', false]]);
    expect(new Set(keys()).size).toBe(1);
  });

  it('leaves the notice for a definite PAYMENT_UNAVAILABLE on Check again, and Try again uses a new key', async () => {
    answer = () => verifying();
    await mountGuest();
    await press('Pay ৳117.25 online');
    answer = () => apiErrorResponse(503, 'PAYMENT_UNAVAILABLE');
    await press('Check again');
    expect(container.textContent).toContain('Online payment isn’t available right now.');
    answer = () => opened();
    await press('Try again');
    expect(new Set(keys()).size).toBe(2);
  });

  it('does not open the gateway page when the OPEN answer arrives after the view is gone', async () => {
    const held = deferred<Response>();
    answer = () => held.promise;
    await mountGuest();
    await press('Pay ৳117.25 online');
    await unmountAll();
    held.resolve(opened());
    await settle();
    expect(sent).toHaveLength(1);
    expect(openGatewayPage).not.toHaveBeenCalled();
  });

  it('moves focus to the alert again when Try again fails the same way', async () => {
    answer = () => apiErrorResponse(500, 'INTERNAL_ERROR');
    await mountGuest();
    await press('Pay ৳117.25 online');
    (document.activeElement as HTMLElement).blur();
    await press('Try again');
    expect(document.activeElement).toBe(requiredElement(container, '[role="alert"]'));
  });

  it('links a guest notice to Track order', async () => {
    answer = () => verifying();
    await mountGuest();
    await press('Pay ৳117.25 online');
    expect(links()).toEqual([['Track order', '/track']]);
  });

  it.each([
    ['a lost answer', () => Promise.reject(new TypeError('Failed to fetch'))],
    ['a 5xx', () => apiErrorResponse(500, 'INTERNAL_ERROR')],
    ['an unreadable answer', () => Response.json({ attempt: { state: 'OPEN' }, replayed: false }, { status: 201 })],
  ])('after %s shows Try again, which resends the same key and body', async (_, failure: Answer) => {
    answer = failure;
    await mountGuest();
    await press('Pay ৳117.25 online');
    expect(requiredElement(container, '[role="alert"]').textContent).toBe('We couldn’t reach Medi Wish. Try again.');
    expect(document.activeElement).toBe(requiredElement(container, '[role="alert"]'));
    expect(button('Pay ৳117.25 online')).toBeUndefined();
    answer = () => opened(true);
    await press('Try again');
    expect(sent[1].body).toEqual(sent[0].body);
    expect(openGatewayPage).toHaveBeenCalledWith(gatewayUrl);
  });

  it('after PAYMENT_UNAVAILABLE shows its message, and Try again uses a new key', async () => {
    answer = () => apiErrorResponse(503, 'PAYMENT_UNAVAILABLE');
    await mountAccount();
    await press('Pay ৳117.25 online');
    expect(container.textContent).toContain('Online payment isn’t available right now. Your order is saved; try again shortly.');
    answer = () => opened();
    await press('Try again');
    expect(new Set(keys()).size).toBe(2);
    expect(openGatewayPage).toHaveBeenCalledWith(gatewayUrl);
  });

  it('after PAYMENT_IN_PROGRESS shows the notice with the link only', async () => {
    answer = () => apiErrorResponse(409, 'PAYMENT_IN_PROGRESS');
    await mountGuest();
    await press('Pay ৳117.25 online');
    expect(container.textContent).toContain('Confirming your payment');
    expect(document.activeElement).toBe(requiredElement(container, 'section'));
    expect(links()).toEqual([['Track order', '/track']]);
    expect(buttons()).toEqual([]);
  });

  it.each([
    ['PAYMENT_CHANGED', 409, 'This order can’t be paid online at this amount now. Check your order and try again.'],
    ['NOT_FOUND', 404, 'This could not be found.'],
    ['ACCESS_DENIED', 403, 'You don’t have permission to do that.'],
  ])('after %s shows its message and the actor link, with no Pay or Try again', async (code, status, message) => {
    answer = () => apiErrorResponse(status, code);
    await mountAccount();
    await press('Pay ৳117.25 online');
    expect(requiredElement(container, '[role="alert"]').textContent).toBe(message);
    expect(links()).toEqual([['My orders', '/account/orders']]);
    expect(buttons()).toEqual([]);
    await unmountAll();
    await mountGuest();
    await press('Pay ৳117.25 online');
    expect(links()).toEqual([['Track order', '/track']]);
  });

  it('keeps the key out of browser storage', async () => {
    const setItem = vi.spyOn(Storage.prototype, 'setItem');
    answer = () => verifying();
    await mountGuest();
    await press('Pay ৳117.25 online');
    expect(setItem.mock.calls.some((call) => call.join(' ').includes(keys()[0]))).toBe(false);
    setItem.mockRestore();
  });
});
