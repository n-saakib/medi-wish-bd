import { describe, expect, it } from 'vitest';
import messages from '../messages/en.json';
import { ApiError } from '../src/lib/api';
import {
  eventLabelKey, followUpMessages, knownEvents, loadCustomerMessages, markFollowedUp, maxCustomerMessages,
  maxCustomerMessagesBytes, maxFollowUp, maxOccurrence, openItems, projectCustomerMessages, type CustomerMessage,
} from '../src/lib/customerMessages';
import contract from './fixtures/customerMessagesContract.json';
import { apiErrorResponse, apiRoutes, staffOrderBody } from './fakeApi';

type Routes = Parameters<typeof apiRoutes>[0];

/** A session whose `authenticatedFetch` sends through `apiRoutes`, so every path, method and body is recorded. */
function session(routes: Routes) {
  const api = apiRoutes(routes);
  return {
    api,
    authenticatedFetch: async <T>(path: string, init: RequestInit, read: (response: Response) => Promise<T>) =>
      read(await api.fetch(new URL(path, 'https://api.example.test'), init)),
  };
}

const orderId = staffOrderBody(1).id;
const messagesPath = `/api/staff/orders/${orderId}/customer-messages`;
const message = (overrides: Partial<CustomerMessage> = {}): CustomerMessage => ({
  event: 'ORDER_PLACED', channel: 'SMS', occurrence: 1, status: 'FAILED', reason: 'RETRIES_USED', attempts: 5,
  updatedAt: '2026-12-10T08:31:45.5Z', followedUp: null, ...overrides,
});
const body = (items: unknown[], extra: Record<string, unknown> = {}) => ({ items, totalItems: items.length, ...extra });
const queued = message({ event: 'ORDER_CONFIRMED', channel: null, status: 'PENDING', reason: null, attempts: 0 });
const sent = message({ event: 'ORDER_PLACED', channel: 'EMAIL', status: 'SENT', reason: null, attempts: 1 });
const uncertain = message({ event: 'ORDER_OUT_FOR_DELIVERY', status: 'UNCERTAIN', reason: null });
const followed = message({ event: 'ORDER_REJECTED', followedUp: { by: 'moderator.rina', at: '2026-12-10T08:50:00Z' } });
const withoutKey = (item: CustomerMessage, key: keyof CustomerMessage) =>
  Object.fromEntries(Object.entries(item).filter(([name]) => name !== key));

/**
 * `count` open messages of the largest reachable Order (plan 4.2 "Bounds"), newest first: the SMS and EMAIL of each
 * Out-for-delivery and Delivery-failed occurrence, so every `(event, channel, occurrence)` is distinct.
 */
function repeated(count: number): CustomerMessage[] {
  return Array.from({ length: count }, (_, index) => message({
    event: index % 4 < 2 ? 'ORDER_OUT_FOR_DELIVERY' : 'ORDER_DELIVERY_FAILED', channel: index % 2 === 0 ? 'SMS' : 'EMAIL',
    occurrence: Math.floor(index / 4) + 1, reason: 'REFUSED', attempts: 1,
  }));
}

/** A JSON answer of `value` padded with trailing spaces to exactly `bytes` bytes. */
function paddedAnswer(value: unknown, bytes: number): Response {
  const text = JSON.stringify(value);
  return new Response(text + ' '.repeat(bytes - new TextEncoder().encode(text).length),
    { headers: { 'Content-Type': 'application/json' } });
}

describe('Customer messages projection (Ticket 52 plan 4.2, amended after Ticket 41)', () => {
  it('accepts every status, a queued event, a followed-up item with and without a username and an unknown event', () => {
    const items = [queued, sent, message(), uncertain, followed,
      message({ event: 'ORDER_REFUNDED', channel: 'EMAIL', reason: 'NO_CONTACT', followedUp: { by: null, at: '2026-12-10T09:00:00.000001Z' } })];
    expect(projectCustomerMessages(body(items))).toEqual(body(items));
  });

  it('reads the contract example: repeated notices told apart by occurrence', () => {
    expect(projectCustomerMessages(contract.read)).toEqual(contract.read);
  });

  it('accepts an empty Order, two items differing only in occurrence, occurrence 200 and the 437 items of the largest Order', () => {
    expect(projectCustomerMessages(body([]))).toEqual(body([]));
    const twice = [message({ occurrence: 2 }), message()];
    expect(projectCustomerMessages(body(twice))).toEqual(body(twice));
    expect(projectCustomerMessages(body([message({ occurrence: maxOccurrence })]))?.items[0].occurrence).toBe(200);
    expect(maxCustomerMessages).toBe(contract.bounds.maxItems);
    expect(projectCustomerMessages(body(repeated(437)))?.totalItems).toBe(437);
  });

  it('recomputes the 437-item bound from the 200-entry History bound, the channel rule and 20 revisions', () => {
    // Placed, Confirmed, Ready, Out = 4 History entries; each failed attempt and retry adds 2, so 98 retries reach 200.
    const retries = (contract.bounds.maxHistoryEntries - 4) / 2;
    const smsAndEmailEvents = 1 + (retries + 1) + retries;
    // Ticket 39: each of the 20 revisions of an Order adds one ORDER_REVISED notice per channel.
    expect(2 * smsAndEmailEvents + 1 + 2 * 20).toBe(maxCustomerMessages);
    expect(retries + 1).toBeLessThanOrEqual(maxOccurrence);
  });

  it.each([
    ['an extra body key', body([message()], { page: 0 })],
    ['a missing totalItems', { items: [message()] }],
    ['a totalItems that disagrees', body([message()], { totalItems: 2 })],
    ['more than 437 items', body(repeated(438))],
    ['an extra item key (the raw outcome)', body([{ ...message(), outcome: 'REJECTED' }])],
    ['a missing item key', body([withoutKey(message(), 'attempts')])],
    ['a missing occurrence (the former pair item)', body([withoutKey(message(), 'occurrence')])],
    ['occurrence 0', body([message({ occurrence: 0 })])],
    ['a negative occurrence', body([message({ occurrence: -1 })])],
    ['occurrence 201', body([message({ occurrence: 201 })])],
    ['a fractional occurrence', body([message({ occurrence: 1.5 })])],
    ['an occurrence as text', body([message({ occurrence: '1' as never })])],
    ['a null occurrence', body([message({ occurrence: null as never })])],
    ['an unknown channel', body([message({ channel: 'PUSH' as never })])],
    ['an unknown status', body([message({ status: 'DELIVERED' as never })])],
    ['an unknown reason', body([message({ reason: 'BLOCKED' as never })])],
    ['a failure without a reason', body([message({ reason: null })])],
    ['a reason on a sent message', body([{ ...sent, reason: 'REFUSED' }])],
    ['an empty event', body([message({ event: '' })])],
    ['a negative attempts count', body([message({ attempts: -1 })])],
    ['a fractional attempts count', body([message({ attempts: 1.5 })])],
    ['an instant without Z', body([message({ updatedAt: '2026-12-10T08:31:45+06:00' })])],
    ['an unreadable instant', body([message({ updatedAt: 'later' })])],
    ['a null channel on a sent message', body([{ ...queued, status: 'SENT' }])],
    ['a null channel with attempts', body([{ ...queued, attempts: 1 }])],
    ['a followedUp with an extra key', body([message({ followedUp: { by: 'a', at: '2026-12-10T08:50:00Z', id: 1 } as never })])],
    ['a followedUp without by', body([message({ followedUp: { at: '2026-12-10T08:50:00Z' } as never })])],
    ['a followedUp with a bad instant', body([message({ followedUp: { by: 'a', at: '2026-12-10T08:50:00+06:00' } })])],
    ['a followedUp with an empty username', body([message({ followedUp: { by: '', at: '2026-12-10T08:50:00Z' } })])],
    ['a repeated event, channel and occurrence', body([message(), message({ status: 'UNCERTAIN', reason: null })])],
    ['a queued event that also has a delivery', body([queued, message({ event: 'ORDER_CONFIRMED' })])],
    ['the same event occurrence queued twice', body([queued, queued])],
    ['items that are not an array', { items: {}, totalItems: 0 }],
    ['no object', null],
  ])('refuses %s', (_, value) => {
    expect(projectCustomerMessages(value)).toBeUndefined();
  });

  it('accepts a queued later occurrence next to the delivered earlier one', () => {
    const items = [message({ event: 'ORDER_OUT_FOR_DELIVERY', channel: null, occurrence: 2, status: 'PENDING', reason: null, attempts: 0 }),
      message({ event: 'ORDER_OUT_FOR_DELIVERY' })];
    expect(projectCustomerMessages(body(items))).toEqual(body(items));
  });
});

describe('Customer messages helpers', () => {
  it('counts only failed or uncertain messages that nobody followed up as open', () => {
    expect(openItems([queued, sent, message(), uncertain, followed])).toEqual([message(), uncertain]);
    expect(openItems([queued, sent, followed])).toEqual([]);
  });

  it('names exactly the event, channel and occurrence of each open message', () => {
    expect(followUpMessages([queued, sent, message({ occurrence: 2 }), message(), uncertain, followed])).toEqual([
      { event: 'ORDER_PLACED', channel: 'SMS', occurrence: 2 }, { event: 'ORDER_PLACED', channel: 'SMS', occurrence: 1 },
      { event: 'ORDER_OUT_FOR_DELIVERY', channel: 'SMS', occurrence: 1 },
    ]);
    expect(followUpMessages([sent])).toEqual([]);
  });

  it('follows up every known event type, Ticket 41 notices included, and leaves out one the server would refuse', () => {
    const delivered = message({ event: 'ORDER_DELIVERED' });
    const failed = message({ event: 'ORDER_DELIVERY_FAILED', channel: 'EMAIL', occurrence: 3 });
    const returned = message({ event: 'ORDER_RETURNED', status: 'UNCERTAIN', reason: null });
    const cancelled = message({ event: 'ORDER_CANCELLED', channel: 'EMAIL' });
    expect(followUpMessages([delivered, failed, returned, cancelled, message({ event: 'ORDER_REFUNDED' })])).toEqual([
      { event: 'ORDER_DELIVERED', channel: 'SMS', occurrence: 1 },
      { event: 'ORDER_DELIVERY_FAILED', channel: 'EMAIL', occurrence: 3 },
      { event: 'ORDER_RETURNED', channel: 'SMS', occurrence: 1 },
      { event: 'ORDER_CANCELLED', channel: 'EMAIL', occurrence: 1 },
    ]);
    expect(followUpMessages([message({ event: 'ORDER_REFUNDED' })])).toEqual([]);
  });

  it('sends the first 200 open messages in the order received, so 397 open messages take two requests', () => {
    const items = repeated(397);
    const first = followUpMessages(items);
    expect(maxFollowUp).toBe(contract.bounds.maxFollowUpMessages);
    expect(first).toEqual(items.slice(0, 200).map(({ event, channel, occurrence }) => ({ event, channel, occurrence })));
    const marked = items.map((item, index) => index < 200 ? { ...item, followedUp: { by: 'moderator.rina', at: '2026-12-10T08:50:00Z' } } : item);
    expect(followUpMessages(marked)).toEqual(items.slice(200).map(({ event, channel, occurrence }) => ({ event, channel, occurrence })));
  });

  it('keeps the largest follow-up body inside the shared 16 KiB request limit', () => {
    const longest = Array.from({ length: maxFollowUp }, () => ({ event: 'ORDER_OUT_FOR_DELIVERY', channel: 'EMAIL', occurrence: maxOccurrence }));
    const bytes = new TextEncoder().encode(JSON.stringify({ messages: longest })).length;
    expect(bytes).toBe(contract.bounds.largestFollowUpBodyBytes);
    expect(bytes).toBeLessThanOrEqual(contract.bounds.maxFollowUpBodyBytes);
  });

  it('knows exactly the thirteen event types of the contract, each with its own English label', () => {
    expect([...knownEvents]).toEqual(contract.events);
    const labels: Record<string, string> = messages.customerMessages.events;
    expect(knownEvents.map(eventLabelKey)).toEqual([...knownEvents]);
    expect(knownEvents.every((event) => typeof labels[event] === 'string' && labels[event] !== labels.other)).toBe(true);
    // The Ticket 41 notices reuse the staff History wording of the same status change.
    const history = messages.staffOrders.historyEntry;
    expect([labels.ORDER_DELIVERED, labels.ORDER_DELIVERY_FAILED, labels.ORDER_RETURNED])
      .toEqual([history.DELIVERED, history.FAILED_DELIVERY, history.RETURNED].map((entry) => entry.split(' · ')[0]));
    expect(labels.ORDER_CANCELLED).toBe('Order cancelled');
    expect(labels.ORDER_REVISED).toBe('Order revised');
  });

  it('labels the refund events by what the customer reads', () => {
    const labels: Record<string, string> = messages.customerMessages.events;
    expect([labels.REFUND_REQUESTED, labels.REFUND_APPROVED, labels.REFUND_REJECTED, labels.REFUND_COMPLETED])
      .toEqual(['Refund requested', 'Refund approved', 'Refund not approved', 'Refund sent']);
  });

  it('labels any other event type generically', () => {
    expect(eventLabelKey('ORDER_REFUNDED')).toBe('other');
    expect(eventLabelKey('constructor')).toBe('other');
  });
});

describe('Customer messages requests', () => {
  it('reads the messages with a GET and keeps the contract', async () => {
    const client = session({ [messagesPath]: () => Response.json(body([message(), sent])) });
    await expect(loadCustomerMessages(client, orderId)).resolves.toEqual(body([message(), sent]));
    expect(client.api.requests).toHaveLength(1);
    expect(client.api.requests[0].method).toBe('GET');
  });

  it('reads an answer of up to 256 KiB and refuses a larger one', async () => {
    expect(maxCustomerMessagesBytes).toBe(contract.bounds.maxResponseBytes);
    const largest = body(repeated(437));
    const fits = session({ [messagesPath]: () => paddedAnswer(largest, maxCustomerMessagesBytes) });
    await expect(loadCustomerMessages(fits, orderId)).resolves.toEqual(largest);
    const over = session({ [messagesPath]: () => paddedAnswer(body([message()]), maxCustomerMessagesBytes + 1) });
    await expect(loadCustomerMessages(over, orderId)).rejects.toEqual(new ApiError('INVALID_RESPONSE', 200));
  });

  it('refuses an unreadable messages answer and a 438-item answer', async () => {
    const client = session({ [messagesPath]: () => Response.json(body([message()], { extra: true })) });
    await expect(loadCustomerMessages(client, orderId)).rejects.toEqual(new ApiError('INVALID_RESPONSE', 200));
    const tooMany = session({ [messagesPath]: () => Response.json(body(repeated(438))) });
    await expect(loadCustomerMessages(tooMany, orderId)).rejects.toEqual(new ApiError('INVALID_RESPONSE', 200));
  });

  it.each([[401, 'AUTHENTICATION_FAILED'], [403, 'ACCESS_DENIED'], [404, 'NOT_FOUND'], [500, 'INTERNAL_ERROR']])(
    'keeps only the code of a %i read refusal', async (status, code) => {
      const client = session({ [messagesPath]: () => apiErrorResponse(status, code) });
      await expect(loadCustomerMessages(client, orderId)).rejects.toEqual(new ApiError(code, status));
    });

  it('posts a JSON body of exactly the listed triples and reads the fresh messages', async () => {
    const fresh = body([message({ followedUp: { by: 'moderator.rina', at: '2026-12-10T08:50:00Z' } }), sent]);
    const client = session({ [`${messagesPath}/follow-up`]: () => Response.json(fresh) });
    await expect(markFollowedUp(client, orderId, [
      { event: 'ORDER_PLACED', channel: 'SMS', occurrence: 1, extra: 1 } as never,
    ])).resolves.toEqual(fresh);
    const request = client.api.requests[0];
    expect(request.method).toBe('POST');
    expect(request.headers.get('Content-Type')).toBe('application/json');
    expect(await request.text()).toBe('{"messages":[{"event":"ORDER_PLACED","channel":"SMS","occurrence":1}]}');
  });

  it('posts the contract follow-up request for the open messages of the contract read', async () => {
    const read = projectCustomerMessages(contract.read)!;
    const client = session({ [`${messagesPath}/follow-up`]: () => Response.json(contract.read) });
    await markFollowedUp(client, orderId, followUpMessages(read.items));
    expect(JSON.parse(await client.api.requests[0].text())).toEqual(contract.followUpRequest);
  });

  it.each([[403, 'ACCESS_DENIED'], [404, 'NOT_FOUND'], [400, 'INVALID_REQUEST'], [503, 'INTERNAL_ERROR']])(
    'keeps only the code of a %i follow-up refusal', async (status, code) => {
      const client = session({ [`${messagesPath}/follow-up`]: () => apiErrorResponse(status, code) });
      await expect(markFollowedUp(client, orderId, [{ event: 'ORDER_PLACED', channel: 'SMS', occurrence: 1 }]))
        .rejects.toEqual(new ApiError(code, status));
    });

  it('refuses an unreadable follow-up answer', async () => {
    const client = session({ [`${messagesPath}/follow-up`]: () => Response.json({ items: [] }) });
    await expect(markFollowedUp(client, orderId, [{ event: 'ORDER_PLACED', channel: 'SMS', occurrence: 1 }]))
      .rejects.toEqual(new ApiError('INVALID_RESPONSE', 200));
  });
});
