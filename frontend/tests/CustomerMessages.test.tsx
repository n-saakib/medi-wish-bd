// @vitest-environment jsdom
import { act, useEffect, useRef, useState } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { CustomerMessage } from '../src/lib/customerMessages';
import { CustomerMessagesSection, FollowUpAlert, useCustomerMessages } from '../src/staffOrders/CustomerMessages';
import { apiErrorResponse, deferred, restoredStaff, staffOrderBody } from './fakeApi';
import { createSessionSource, renderWithSession, requiredElement, settle, unmountAll } from './renderWithSession';

afterEach(async () => { await unmountAll(); onNotFound.mockClear(); });

const orderId = staffOrderBody(1).id;
const mobile = '01712345678';
const messagesPath = `/api/staff/orders/${orderId}/customer-messages`;
const message = (overrides: Partial<CustomerMessage> = {}): CustomerMessage => ({
  event: 'ORDER_PLACED', channel: 'SMS', status: 'FAILED', reason: 'RETRIES_USED', attempts: 5,
  updatedAt: '2026-12-10T08:31:45.5Z', followedUp: null, ...overrides,
});
const sent = message({ channel: 'EMAIL', status: 'SENT', reason: null, attempts: 1 });
const pending = message({ event: 'ORDER_CONFIRMED', channel: 'EMAIL', status: 'PENDING', reason: null, attempts: 2 });
const followedUp = { by: 'moderator.rina' as string | null, at: '2026-12-10T08:50:00Z' };
const body = (items: CustomerMessage[]) => ({ items, totalItems: items.length });

/** Moves the harness Order to its next version, as a reload of the Order detail would. */
let nextVersion: () => void = () => undefined;
const onNotFound = vi.fn();
const bumpVersion = async () => { await act(async () => nextVersion()); await settle(); };

/** The page's use of the three exports: the alert under the header, the section after the Order's cards. */
function Harness() {
  const [version, setVersion] = useState(0);
  useEffect(() => { nextVersion = () => setVersion((value) => value + 1); }, []);
  const messages = useCustomerMessages(orderId, version);
  const summary = useRef<HTMLElement>(null);
  return <div>
    <FollowUpAlert messages={messages} orderId={orderId} mobile={mobile} summary={summary} onNotFound={onNotFound} />
    <button type="button" id="other">Other</button>
    <CustomerMessagesSection messages={messages} summary={summary} />
  </div>;
}

type Answer = (path: string, init: RequestInit) => Response | Promise<Response>;

async function mount(answer: Answer) {
  const requests: { path: string; method: string; body?: string }[] = [];
  const source = createSessionSource({
    restoreSession: vi.fn().mockResolvedValue(restoredStaff),
    authenticatedFetch: async (path, init, read) => {
      requests.push({ path, method: init.method ?? 'GET', ...(init.body ? { body: String(init.body) } : {}) });
      return read(await answer(path, init));
    },
  });
  const view = await renderWithSession(<Harness />, source);
  await settle();
  return { view, requests };
}

const read = (items: CustomerMessage[]): Answer => () => Response.json(body(items));
const button = (container: ParentNode, name: string) =>
  [...container.querySelectorAll('button')].find((candidate) => candidate.textContent === name) as HTMLButtonElement;
const click = async (target: HTMLElement) => { await act(async () => { target.focus(); target.click(); }); await settle(); };
const alertMessage = (view: HTMLElement) => view.querySelector('[data-testid="customer-messages-alert-message"]')?.textContent;
const rows = (view: HTMLElement) => [...view.querySelectorAll('li')].map((row) => row.textContent);

describe('Customer messages follow-up alert (Ticket 52 U1)', () => {
  it.each([
    ['only sending and sent messages', [pending, sent]],
    ['only followed-up failures', [message({ followedUp }), sent]],
    ['no messages', []],
  ])('shows no alert and no button for %s', async (_, items) => {
    const { view } = await mount(read(items));
    expect(view.querySelector('.alert')).toBeNull();
    expect(button(view, 'Mark followed up')).toBeUndefined();
  });

  it('names one undelivered message, its channel and the delivery mobile in a polite alert that takes no focus', async () => {
    const { view } = await mount(read([sent, message()]));
    expect(alertMessage(view)).toBe(
      '“Order placed” SMS wasn’t delivered. Call the customer on 01712345678 to follow up. The Order itself is unchanged.');
    const alert = requiredElement(view, '.alert');
    expect(alert.getAttribute('role')).toBe('status');
    expect(alert.classList.contains('alert-warn')).toBe(true);
    expect(alert.contains(document.activeElement)).toBe(false);
    expect([...alert.querySelectorAll('button')].map((control) => control.textContent)).toEqual(['Mark followed up']);
  });

  it('says an uncertain message may not have arrived, and counts several open messages', async () => {
    const one = await mount(read([message({ status: 'UNCERTAIN', reason: null, event: 'ORDER_OUT_FOR_DELIVERY' })]));
    expect(alertMessage(one.view)).toBe('“Out for delivery” SMS may not have arrived. Call the customer on 01712345678 to follow up. '
      + 'The Order itself is unchanged.');
    await unmountAll();
    const mixed = await mount(read([message(), message({ channel: 'EMAIL', reason: 'NO_CONTACT', attempts: 1 }),
      message({ event: 'ORDER_REJECTED', status: 'UNCERTAIN', reason: null })]));
    expect(alertMessage(mixed.view)).toBe('3 customer messages weren’t delivered. Call the customer on 01712345678 to follow up. '
      + 'The Order itself is unchanged.');
    await unmountAll();
    const uncertainOnly = await mount(read([message({ status: 'UNCERTAIN', reason: null }),
      message({ channel: 'EMAIL', status: 'UNCERTAIN', reason: null })]));
    expect(alertMessage(uncertainOnly.view)).toBe('2 customer messages may not have arrived. Call the customer on 01712345678 '
      + 'to follow up. The Order itself is unchanged.');
  });

  it('labels an unknown event type generically', async () => {
    const { view } = await mount(read([message({ event: 'ORDER_DELIVERED' })]));
    expect(alertMessage(view)).toContain('“Customer message” SMS wasn’t delivered.');
  });

  it('posts exactly the open pairs shown, disables the button while saving and removes the alert with focus on the summary', async () => {
    const open = [message(), message({ event: 'ORDER_REJECTED', status: 'UNCERTAIN', reason: null, channel: 'EMAIL' })];
    const answered = deferred<Response>();
    const { view, requests } = await mount((path, init) => init.method === 'POST' ? answered.promise
      : Response.json(body([...open, sent, message({ event: 'ORDER_CONFIRMED', followedUp })])));
    await click(button(view, 'Mark followed up'));
    expect(button(view, 'Mark followed up').disabled).toBe(true);
    await click(button(view, 'Mark followed up'));
    const posts = requests.filter((request) => request.method === 'POST');
    expect(posts).toEqual([{
      path: `${messagesPath}/follow-up`, method: 'POST',
      body: '{"messages":[{"event":"ORDER_PLACED","channel":"SMS"},{"event":"ORDER_REJECTED","channel":"EMAIL"}]}',
    }]);
    answered.resolve(Response.json(body(open.map((item) => ({ ...item, followedUp })))));
    await settle();
    expect(view.querySelector('.alert')).toBeNull();
    expect(document.activeElement).toBe(requiredElement(view, 'summary'));
    expect(requests.filter((request) => request.method === 'GET')).toHaveLength(1);
    const details = requiredElement<HTMLDetailsElement>(view, 'details');
    expect(details.open).toBe(false);
  });

  it('keeps the alert, and focus where it was, when an unlisted newer failure is still open', async () => {
    const newer = message({ event: 'ORDER_CONFIRMED', channel: 'EMAIL', reason: 'NOT_SENT', attempts: 1 });
    const { view } = await mount((_, init) => Response.json(init.method === 'POST'
      ? body([{ ...message(), followedUp }, newer]) : body([message()])));
    await click(button(view, 'Mark followed up'));
    expect(alertMessage(view)).toContain('“Order confirmed” Email wasn’t delivered.');
    expect(button(view, 'Mark followed up').disabled).toBe(false);
    expect(document.activeElement).not.toBe(requiredElement(view, 'summary'));
  });

  it('keeps focus after a save that left a message open, even when a later read clears it', async () => {
    const newer = message({ event: 'ORDER_CONFIRMED', channel: 'EMAIL', reason: 'NOT_SENT', attempts: 1 });
    let reads = 0;
    const { view } = await mount((_, init) => Response.json(init.method === 'POST' ? body([{ ...message(), followedUp }, newer])
      : ++reads === 1 ? body([message()]) : body([{ ...message(), followedUp }, { ...newer, followedUp }])));
    await click(button(view, 'Mark followed up'));
    await bumpVersion();
    expect(view.querySelector('.alert')).toBeNull();
    expect(document.activeElement).not.toBe(requiredElement(view, 'summary'));
  });

  it('never lets a read that finishes after the save bring back the followed-up messages', async () => {
    const late = deferred<Response>();
    let reads = 0;
    const { view } = await mount((_, init) => init.method === 'POST' ? Response.json(body([{ ...message(), followedUp }]))
      : ++reads === 1 ? Response.json(body([message()])) : late.promise);
    await bumpVersion();
    await click(button(view, 'Mark followed up'));
    expect(view.querySelector('.alert')).toBeNull();
    late.resolve(Response.json(body([message()])));
    await settle();
    expect(view.querySelector('.alert')).toBeNull();
    expect(rows(view)[0]).toContain('Followed up by moderator.rina');
  });

  it('sends only known event types and offers no button when only an unknown type is open', async () => {
    const unknown = message({ event: 'ORDER_DELIVERED', channel: 'EMAIL' });
    const { view, requests } = await mount((_, init) => Response.json(init.method === 'POST'
      ? body([{ ...message(), followedUp }, unknown]) : body([message(), unknown])));
    await click(button(view, 'Mark followed up'));
    expect(requests.filter((request) => request.method === 'POST').map((request) => request.body))
      .toEqual(['{"messages":[{"event":"ORDER_PLACED","channel":"SMS"}]}']);
    expect(alertMessage(view)).toContain('“Customer message” Email wasn’t delivered.');
    expect(button(view, 'Mark followed up')).toBeUndefined();
  });

  it.each([[503, 'INTERNAL_ERROR', 'Couldn’t save. Try again.'], [409, 'STALE_UPDATE', 'Couldn’t save. Try again.'],
    [403, 'ACCESS_DENIED', 'You don’t have permission to do that.']])(
    'keeps the alert and shows a bounded error when the follow-up fails with %i', async (status, code, text) => {
      const { view } = await mount((_, init) => init.method === 'POST' ? apiErrorResponse(status, code) : Response.json(body([message()])));
      await click(button(view, 'Mark followed up'));
      expect(view.querySelector('.alert')?.textContent).toContain(text);
      expect(button(view, 'Mark followed up').disabled).toBe(false);
      expect(rows(view)).toHaveLength(1);
    });

  it('sends one follow-up when the button is clicked twice before it re-renders', async () => {
    const { view, requests } = await mount((_, init) => Response.json(init.method === 'POST'
      ? body([{ ...message(), followedUp }]) : body([message()])));
    const control = button(view, 'Mark followed up');
    await act(async () => { control.click(); control.click(); });
    await settle();
    expect(requests.filter((request) => request.method === 'POST')).toHaveLength(1);
  });

  it('moves focus back to the button once a failed save re-enables it', async () => {
    const answered = deferred<Response>();
    const { view } = await mount((_, init) => init.method === 'POST' ? answered.promise : Response.json(body([message()])));
    await click(button(view, 'Mark followed up'));
    // A real browser drops focus from the disabled button; jsdom keeps it, so move it away by hand.
    await act(async () => { button(view, 'Other').focus(); });
    answered.resolve(apiErrorResponse(503, 'INTERNAL_ERROR'));
    await settle();
    expect(document.activeElement).toBe(button(view, 'Mark followed up'));
  });

  it('hands a 404 to the page as not found, with no inline error', async () => {
    const { view } = await mount((_, init) => init.method === 'POST' ? apiErrorResponse(404, 'NOT_FOUND')
      : Response.json(body([message()])));
    await click(button(view, 'Mark followed up'));
    expect(onNotFound).toHaveBeenCalledTimes(1);
    expect(view.querySelector('.alert p:not([data-testid])')).toBeNull();
  });

  it('is a polite status region named by its sentence', async () => {
    const { view } = await mount(read([message()]));
    const alert = requiredElement(view, '.follow-up-alert');
    expect(alert.getAttribute('role')).toBe('status');
    const sentence = requiredElement(view, '[data-testid="customer-messages-alert-message"]');
    expect(sentence.id).not.toBe('');
    expect(alert.getAttribute('aria-labelledby')).toBe(sentence.id);
  });

  it('offers no resend, retry or replay control', async () => {
    const { view } = await mount(read([message(), sent]));
    expect([...view.querySelectorAll('button')].map((control) => control.textContent)).toEqual(['Mark followed up', 'Other']);
  });
});

describe('Customer messages section (Ticket 52 U1)', () => {
  it('is a collapsed Customer messages disclosure listing every message as one line', async () => {
    const { view } = await mount(read([pending, message({ followedUp }), sent]));
    const details = requiredElement<HTMLDetailsElement>(view, 'details');
    expect(details.open).toBe(false);
    expect(requiredElement(view, 'summary').textContent).toBe('Customer messages');
    expect(rows(view)).toEqual([
      'Order confirmed · Email · Sending · 2 tries · 10 Dec 2026, 2:31 pm',
      'Order placed · SMS · Not delivered · Couldn’t be sent after retries · 5 tries · 10 Dec 2026, 2:31 pmFollowed up by moderator.rina, 10 Dec 2026, 2:50 pm',
      'Order placed · Email · Sent · 1 try · 10 Dec 2026, 2:31 pm',
    ]);
  });

  it('shows every reason and the uncertain status, and omits the channel of a queued event', async () => {
    const { view } = await mount(read([
      message({ reason: 'NO_CONTACT', channel: 'EMAIL', attempts: 1 }),
      message({ reason: 'REFUSED' }),
      message({ reason: 'NOT_SENT', event: 'ORDER_OUT_FOR_DELIVERY', attempts: 1 }),
      message({ status: 'UNCERTAIN', reason: null, event: 'ORDER_CONFIRMED' }),
      message({ channel: null, status: 'PENDING', reason: null, attempts: 0, event: 'ORDER_REJECTED' }),
    ]));
    const text = rows(view).join('\n');
    expect(text).toContain('No email on file');
    expect(text).toContain('Refused by the provider — check the contact details');
    expect(text).toContain('Couldn’t be sent · 1 try');
    expect(text).toContain('Order confirmed · SMS · May not have arrived · 5 tries');
    expect(rows(view)[4]).toBe('Order rejected · Sending · 10 Dec 2026, 2:31 pm');
  });

  it('tells a deleted staff account as a former staff member', async () => {
    const { view } = await mount(read([message({ followedUp: { ...followedUp, by: null } })]));
    expect(view.querySelector('li p')?.textContent).toBe('Followed up by a former staff member, 10 Dec 2026, 2:50 pm');
  });

  it('says there is nothing yet for an Order without messages', async () => {
    const { view } = await mount(read([]));
    expect(requiredElement(view, 'details').textContent).toContain('No customer messages yet.');
  });

  it('shows a loading line, then a bounded error with Try again that focuses the summary, reads once more and recovers', async () => {
    const first = deferred<Response>();
    let reads = 0;
    const { view, requests } = await mount(() => ++reads === 1 ? first.promise : Response.json(body([message()])));
    expect(requiredElement(view, 'details [role="status"]').textContent).toBe('Loading customer messages…');
    first.resolve(apiErrorResponse(500, 'INTERNAL_ERROR'));
    await settle();
    expect(requiredElement(view, 'details').textContent).toContain('Couldn’t load customer messages.');
    expect(view.querySelector('.alert')).toBeNull();
    expect(button(view, 'Mark followed up')).toBeUndefined();
    await click(button(view, 'Try again'));
    expect(document.activeElement).toBe(requiredElement(view, 'summary'));
    expect(requests).toHaveLength(2);
    expect(rows(view)).toHaveLength(1);
    expect(view.querySelector('.alert')).not.toBeNull();
  });
});
