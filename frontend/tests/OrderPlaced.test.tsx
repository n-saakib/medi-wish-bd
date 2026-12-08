// @vitest-environment jsdom
import { act, createElement } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { OrderPlaced } from '../src/checkout/OrderPlaced';
import type { PlacedOrder, PlacementResult } from '../src/lib/checkout';
import { apiErrorResponse, apiRoutes, deferred } from './fakeApi';
import { createSessionSource, renderWithSession, requiredElement, settle, unmountAll } from './renderWithSession';

vi.mock('next/navigation', () => ({ usePathname: () => '/checkout', useRouter: () => ({ push: vi.fn() }) }));
vi.mock('next/link', () => ({ default: ({ href, children, ...props }: React.AnchorHTMLAttributes<HTMLAnchorElement> & { href: string }) =>
  createElement('a', { href, ...props }, children) }));

const order: PlacedOrder = {
  trackingNumber: 'MW-7K3Q-92XD', status: 'PLACED', paymentMethod: 'COD', placedAt: '2026-12-06T09:15:30.123456Z',
  summary: { items: '27.00', saving: '3.00', deliveryFee: '17.25', total: '44.25' },
};
const password = 'ABCD-EFGH-JKMN';
const draft = { recipientName: 'Sana', mobile: '01700000000', addressLine: 'House 1, Road 2', city: 'Dhaka' };
const bookBody = (items: number, limit = 5) => ({
  accountState: 'ACTIVE', limit, changeAllowance: { perWeek: 3, perMonth: 6, remainingThisWeek: 2, remainingThisMonth: 5 },
  items: Array.from({ length: items }, (_, index) => ({
    id: `0a1b2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c4${index}`, label: null, recipientName: 'Sana', mobile: '01700000000',
    addressLine: `House ${index}`, city: 'Dhaka', isDefault: index === 0, version: 0,
  })),
});

let container: HTMLElement;
const text = () => container.textContent ?? '';

async function mount(result: PlacementResult, guest: boolean, saveDraft: typeof draft | null = null,
  answer: (method: string, path: string, body: unknown) => Response = () => Response.json(bookBody(1))) {
  const requests: { method: string; path: string; body: unknown }[] = [];
  const source = createSessionSource(guest ? {} : {
    restoreSession: vi.fn().mockResolvedValue({ user: { username: 'sana', mobile: '01700000000', email: null, role: 'CUSTOMER' }, staff: false }),
    authenticatedFetch: async <T,>(path: string, init: RequestInit, read: (response: Response) => Promise<T>) => {
      const body = typeof init.body === 'string' ? JSON.parse(init.body) as unknown : undefined;
      requests.push({ method: init.method ?? 'GET', path, body });
      return read(answer(init.method ?? 'GET', path, body));
    },
  });
  container = await renderWithSession(createElement(OrderPlaced, { result, guest, saveDraft }), source);
  await settle();
  return requests;
}

beforeEach(() => sessionStorage.clear());
afterEach(async () => {
  await unmountAll();
  vi.restoreAllMocks();
});

describe('Order placed view (U-F11)', () => {
  it('focuses the heading and shows the Tracking Number and the once-only password for a new guest Order', async () => {
    const setItem = vi.spyOn(Storage.prototype, 'setItem');
    await mount({ kind: 'placed', order, guestPassword: password, passwordEmail: false }, true);
    expect(document.activeElement).toBe(requiredElement(container, 'h1'));
    expect(text()).toContain('Pay ৳44.25 in cash on delivery.');
    expect(text()).toContain('The password is shown only once.');
    const values = [...container.querySelectorAll('.secret-value')];
    expect(values.map((value) => value.querySelector('code')?.textContent)).toEqual([order.trackingNumber, password]);
    expect(values.every((value) => value.querySelectorAll('code').length === 1 && value.querySelector('button')?.textContent === 'Copy')).toBe(true);
    expect(container.querySelectorAll('code')).toHaveLength(2);
    expect(setItem.mock.calls.some((call) => call.join(' ').includes(password))).toBe(false);
  });

  it('shows no password for an account Order', async () => {
    await mount({ kind: 'placed', order, guestPassword: null, passwordEmail: false }, false);
    expect(container.querySelectorAll('.secret-value')).toHaveLength(1);
    expect(text()).not.toContain('shown only once');
    expect(text()).not.toContain('already placed');
  });

  it('shows a replay and a conflict as already placed, without a password', async () => {
    await mount({ kind: 'replayed', order }, true);
    expect(text()).toContain(`Your order ${order.trackingNumber} was already placed.`);
    expect(text()).toContain('Contact Medi Wish support to get a new password.');
    expect(container.querySelectorAll('code')).toHaveLength(1);
    expect(requiredElement(container, '.secret-value code').textContent).toBe(order.trackingNumber);
    await unmountAll();
    await mount({ kind: 'conflict', trackingNumber: 'MW-AAAA-BBBB' }, true);
    expect(text()).toContain('Your order MW-AAAA-BBBB was already placed.');
    expect(text()).toContain('Your cart was emptied.');
    expect(text()).not.toContain('cash on delivery');
    expect(container.querySelectorAll('.secret-value')).toHaveLength(1);
    expect(requiredElement(container, '.secret-value button').textContent).toBe('Copy');
  });

  it('removes the password from the DOM on pagehide and on unmount', async () => {
    await mount({ kind: 'placed', order, guestPassword: password, passwordEmail: false }, true);
    await act(async () => { window.dispatchEvent(new Event('pagehide')); });
    expect(text()).not.toContain(password);
    expect(text()).toContain(order.trackingNumber);
    await unmountAll();
    expect(document.body.textContent).not.toContain(password);
  });

  it('copies the Tracking Number and confirms it', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText } });
    await mount({ kind: 'placed', order, guestPassword: null, passwordEmail: false }, false);
    await act(async () => { requiredElement<HTMLButtonElement>(container, '.secret-value button').click(); });
    await settle();
    expect(writeText).toHaveBeenCalledWith(order.trackingNumber);
    expect(requiredElement(container, '[aria-live="polite"]').textContent).toBe('Tracking Number copied.');
  });

  it('names each Copy button by its value and announces which value was copied', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText } });
    await mount({ kind: 'placed', order, guestPassword: password, passwordEmail: false }, true);
    const buttons = [...container.querySelectorAll<HTMLButtonElement>('.secret-value button')];
    expect(buttons.map((button) => button.getAttribute('aria-label'))).toEqual(['Copy Tracking Number', 'Copy Password']);
    const status = requiredElement(container, '[aria-live="polite"]');
    await act(async () => { buttons[0].click(); });
    await settle();
    expect(status.textContent).toBe('Tracking Number copied.');
    await act(async () => { buttons[1].click(); });
    await settle();
    expect(writeText).toHaveBeenLastCalledWith(password);
    expect(status.textContent).toBe('Password copied.');
  });
});

describe('My orders link (Ticket 33 U-F4)', () => {
  const myOrders = () => [...container.querySelectorAll('a')].filter((link) => link.textContent === 'My orders');
  const results: [string, PlacementResult][] = [
    ['new', { kind: 'placed', order, guestPassword: null, passwordEmail: false }],
    ['replay', { kind: 'replayed', order }],
    ['conflict', { kind: 'conflict', trackingNumber: 'MW-AAAA-BBBB' }],
  ];

  it.each(results)('links an account %s Order to My orders beside Continue shopping, the only primary', async (_, result) => {
    await mount(result, false);
    expect(myOrders().map((link) => [link.getAttribute('href'), link.className])).toEqual([['/account/orders', 'btn btn-secondary']]);
    expect([...container.querySelectorAll('.btn-primary')].map((link) => link.textContent)).toEqual(['Continue shopping']);
  });

  it.each(results)('shows no My orders link for a guest %s Order', async (_, result) => {
    await mount(result.kind === 'placed' ? { ...result, guestPassword: password } : result, true);
    expect(myOrders()).toEqual([]);
  });

  it.each(results)('shows no tracking link for a guest %s Order (Ticket 30 U-F4)', async (_, result) => {
    await mount(result.kind === 'placed' ? { ...result, guestPassword: password } : result, true);
    expect([...container.querySelectorAll('a')].filter((link) => /track/i.test(`${link.textContent} ${link.getAttribute('href')}`)))
      .toEqual([]);
  });
});

describe('ONLINE Order (Ticket 27 U-F4)', () => {
  const online: PlacedOrder = { ...order, paymentMethod: 'ONLINE' };
  const primaries = () => [...container.querySelectorAll('.btn-primary')].map((element) => element.textContent);

  it('keeps a COD Order without Pay, with Continue shopping as the primary', async () => {
    await mount({ kind: 'placed', order, guestPassword: password, passwordEmail: false }, true);
    expect(primaries()).toEqual(['Continue shopping']);
    expect(text()).not.toContain('online');
  });

  it.each([
    ['new guest', { kind: 'placed', order: online, guestPassword: password, passwordEmail: false } as PlacementResult, true],
    ['new account', { kind: 'placed', order: online, guestPassword: null, passwordEmail: false } as PlacementResult, false],
    ['replayed', { kind: 'replayed', order: online } as PlacementResult, true],
  ])('offers Pay as the one primary action for a %s ONLINE Order', async (_, result, guest) => {
    await mount(result, guest);
    expect(text()).toContain('Pay ৳44.25 online to complete your order.');
    expect(text()).not.toContain('cash on delivery');
    expect(primaries()).toEqual(['Pay ৳44.25 online']);
    expect([...container.querySelectorAll('a')].find((link) => link.textContent === 'Continue shopping')?.className)
      .toBe('btn btn-secondary');
  });

  it('keeps Pay the one primary action when a new guest ONLINE Order may also email its password (Ticket 32)', async () => {
    await mount({ kind: 'placed', order: online, guestPassword: password, passwordEmail: true }, true);
    const email = [...container.querySelectorAll('button')].find((button) => button.textContent === 'Email it to me')!;
    expect(email.className).toBe('btn btn-secondary');
    expect(primaries()).toEqual(['Pay ৳44.25 online']);
  });

  it('keeps the password above Pay and offers no Pay on a conflict', async () => {
    await mount({ kind: 'placed', order: online, guestPassword: password, passwordEmail: false }, true);
    const secret = requiredElement(container, '.secret');
    const pay = [...container.querySelectorAll('button')].find((button) => button.textContent === 'Pay ৳44.25 online')!;
    expect(secret.compareDocumentPosition(pay) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    await unmountAll();
    await mount({ kind: 'conflict', trackingNumber: 'MW-AAAA-BBBB' }, true);
    expect([...container.querySelectorAll('button')].some((button) => button.textContent?.startsWith('Pay'))).toBe(false);
  });
});

describe('save the typed address (U-F12)', () => {
  it('offers the save with the change notice and creates the address', async () => {
    const requests = await mount({ kind: 'placed', order, guestPassword: null, passwordEmail: false }, false, draft, (method) =>
      Response.json(bookBody(method === 'POST' ? 2 : 1), { status: method === 'POST' ? 201 : 200 }));
    expect(text()).toContain('Save this address to your address book?');
    expect(text()).toMatch(/2.*week/);
    const save = [...container.querySelectorAll('button')].find((button) => button.textContent === 'Save address')!;
    await act(async () => { save.click(); });
    await settle();
    expect(requests.at(-1)).toMatchObject({
      method: 'POST', path: '/api/user/me/addresses', body: { label: null, ...draft, isDefault: false, id: expect.any(String) },
    });
    expect(text()).toContain('Address saved.');
    expect(text()).not.toMatch(/week/);
  });

  it('is not offered without a draft, for a guest, or when the book is full', async () => {
    await mount({ kind: 'placed', order, guestPassword: null, passwordEmail: false }, false);
    expect(text()).not.toContain('Save this address');
    await unmountAll();
    await mount({ kind: 'placed', order, guestPassword: password, passwordEmail: false }, true, draft);
    expect(text()).not.toContain('Save this address');
    await unmountAll();
    await mount({ kind: 'placed', order, guestPassword: null, passwordEmail: false }, false, draft, () => Response.json(bookBody(5)));
    expect(text()).not.toContain('Save this address');
  });

  it.each([
    ['ADDRESS_BOOK_FULL', 'This address book is full.'],
    ['ADDRESS_CHANGE_LIMIT_REACHED', "You've reached the address change limit"],
  ])('shows %s and keeps the Order shown', async (code, message) => {
    await mount({ kind: 'placed', order, guestPassword: null, passwordEmail: false }, false, draft, (method) =>
      (method === 'POST' ? apiErrorResponse(409, code) : Response.json(bookBody(1))));
    const save = [...container.querySelectorAll('button')].find((button) => button.textContent === 'Save address')!;
    await act(async () => { save.click(); });
    await settle();
    expect(requiredElement(container, '.alert').textContent).toContain(message);
    expect(requiredElement(container, 'h1').textContent).toBe('Order placed');
    expect(text()).toContain(order.trackingNumber);
  });
});

describe('Email it to me (Ticket 32 D11)', () => {
  const sendPath = '/api/checkout/guest-orders/password-email';
  const baseUrl = 'https://api.example.test';
  type SendAnswer = (body: { commandId: string }) => Response | Promise<Response>;
  let sends: { body: Record<string, unknown>; token: string | null; credentials: RequestCredentials }[];

  async function mountEmail(answer: SendAnswer, result: PlacementResult = { kind: 'placed', order, guestPassword: password, passwordEmail: true }) {
    sends = [];
    const api = apiRoutes({
      [sendPath]: async (request) => {
        const body = await request.clone().json() as Record<string, unknown>;
        sends.push({ body, token: request.headers.get('X-XSRF-TOKEN'), credentials: request.credentials });
        return answer(body as { commandId: string });
      },
    });
    container = await renderWithSession(createElement(OrderPlaced, { result, guest: true, api: { baseUrl, fetch: api.fetch } }));
    await settle();
  }
  const button = (name: string) => [...container.querySelectorAll<HTMLButtonElement>('button')].find((item) => item.textContent === name);
  const press = async (name: string) => {
    const target = button(name);
    if (!target) throw new Error(`No ${name} button`);
    await act(async () => { target.click(); });
    await settle();
  };
  const outcome = (commandId: string, value: string, replayed = false) => Response.json({ commandId, outcome: value, replayed });
  const alertText = () => [...container.querySelectorAll('.alert')].map((alert) => [alert.getAttribute('role'), alert.textContent]);

  it('shows one secondary button after the password Copy only with the flag and the password, and no address input', async () => {
    await mountEmail(() => outcome('x', 'SENT'));
    const action = button('Email it to me')!;
    expect(action.className).toBe('btn btn-secondary');
    const buttons = [...container.querySelectorAll('button')];
    expect(buttons.indexOf(action)).toBe(buttons.findIndex((item) => item.getAttribute('aria-label') === 'Copy Password') + 1);
    expect([...container.querySelectorAll('.btn-primary')].map((item) => item.textContent)).toEqual(['Continue shopping']);
    expect(container.querySelector('input')).toBeNull();
    expect(container.querySelector('.alert')).toBeNull();
    await unmountAll();
    await mountEmail(() => outcome('x', 'SENT'), { kind: 'placed', order, guestPassword: password, passwordEmail: false });
    expect(button('Email it to me')).toBeUndefined();
    await unmountAll();
    await mountEmail(() => outcome('x', 'SENT'), { kind: 'replayed', order });
    expect(button('Email it to me')).toBeUndefined();
  });

  it('sends exactly the command with the CSRF token and the cookies, then shows the sent alert with no button', async () => {
    await mountEmail(({ commandId }) => outcome(commandId, 'SENT'));
    await press('Email it to me');
    expect(sends).toHaveLength(1);
    expect(Object.keys(sends[0].body).sort()).toEqual(['commandId', 'password', 'trackingNumber']);
    expect(sends[0].body).toMatchObject({ trackingNumber: order.trackingNumber, password, commandId: expect.stringMatching(/^[0-9a-f-]{36}$/) });
    expect([sends[0].token, sends[0].credentials]).toEqual(['csrf', 'include']);
    expect(alertText()).toEqual([['status', 'We emailed your Tracking Number and password to the address you gave.']]);
    expect(document.activeElement).toBe(container.querySelector('.alert'));
    expect(button('Email it to me')).toBeUndefined();
    expect(button('Try again')).toBeUndefined();
    expect(text()).toContain(password);
  });

  it.each([
    ['FAILED', "We couldn't send the email. Your password still works; copy it before leaving."],
    ['UNKNOWN', "We couldn't confirm the email was sent. Check your inbox; your password still works."],
  ])('shows %s with Try again, which sends a new command id', async (value, message) => {
    await mountEmail(({ commandId }) => outcome(commandId, sends.length === 1 ? value : 'SENT'));
    await press('Email it to me');
    expect(alertText()).toEqual([['status', message]]);
    expect(button('Email it to me')).toBeUndefined();
    await press('Try again');
    expect(sends).toHaveLength(2);
    expect(sends[1].body.commandId).not.toBe(sends[0].body.commandId);
    expect(alertText()).toEqual([['status', 'We emailed your Tracking Number and password to the address you gave.']]);
  });

  it.each([
    ['no answer', () => Promise.reject(new TypeError('Failed to fetch'))],
    ['a 5xx', () => apiErrorResponse(503, 'UNAVAILABLE')],
    ['an unreadable answer', () => Response.json({ commandId: 'other', outcome: 'SENT', replayed: false, extra: 1 })],
  ] as [string, SendAnswer][])('treats %s as uncertain: Try again sends the same command id', async (_, first) => {
    await mountEmail((body) => (sends.length === 1 ? first(body) : outcome(body.commandId, 'SENT', true)));
    await press('Email it to me');
    expect(alertText()).toEqual([['status', "We couldn't confirm the email was sent. Check your inbox; your password still works."]]);
    await press('Try again');
    expect(sends).toHaveLength(2);
    expect(sends[1].body.commandId).toBe(sends[0].body.commandId);
    expect(alertText()).toEqual([['status', 'We emailed your Tracking Number and password to the address you gave.']]);
  });

  it.each([
    [403, 'ACCESS_DENIED'], [400, 'INVALID_REQUEST'], [415, 'UNSUPPORTED_MEDIA_TYPE'], [409, 'ID_CONFLICT'],
    [409, 'PASSWORD_EMAIL_UNAVAILABLE'], [401, 'AUTHENTICATION_FAILED'], [429, 'TOO_MANY_ATTEMPTS'],
  ])('ends the offer on %i %s with the unavailable alert and no button', async (status, code) => {
    await mountEmail(() => apiErrorResponse(status, code));
    await press('Email it to me');
    expect(alertText()).toEqual([['status', "Email isn't available for this order now. Copy your password before leaving."]]);
    expect(container.querySelectorAll('.secret button')).toHaveLength(2);
    expect(text()).toContain(password);
  });

  it('disables the button while the send is in flight and sends once', async () => {
    const held = deferred<Response>();
    await mountEmail(() => held.promise);
    await press('Email it to me');
    const action = button('Email it to me')!;
    expect([action.disabled, action.getAttribute('aria-busy')]).toEqual([true, 'true']);
    await act(async () => { action.click(); });
    await settle();
    expect(sends).toHaveLength(1);
    held.resolve(outcome(sends[0].body.commandId as string, 'SENT'));
    await settle();
    expect(alertText()).toHaveLength(1);
  });

  it('removes the button with the password on pagehide', async () => {
    await mountEmail(() => outcome('x', 'SENT'));
    expect(button('Email it to me')).toBeDefined();
    await act(async () => { window.dispatchEvent(new Event('pagehide')); });
    expect(button('Email it to me')).toBeUndefined();
    expect(text()).not.toContain(password);
  });
});
