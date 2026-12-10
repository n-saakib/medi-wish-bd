import { describe, expect, it } from 'vitest';
import { ApiError } from '../src/lib/api';
import {
  eventLabelKey, followUpMessages, loadCustomerMessages, markFollowedUp, openItems, projectCustomerMessages,
  type CustomerMessage,
} from '../src/lib/customerMessages';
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
  event: 'ORDER_PLACED', channel: 'SMS', status: 'FAILED', reason: 'RETRIES_USED', attempts: 5,
  updatedAt: '2026-12-10T08:31:45.5Z', followedUp: null, ...overrides,
});
const body = (items: unknown[], extra: Record<string, unknown> = {}) => ({ items, totalItems: items.length, ...extra });
const queued = message({ event: 'ORDER_CONFIRMED', channel: null, status: 'PENDING', reason: null, attempts: 0 });
const sent = message({ event: 'ORDER_PLACED', channel: 'EMAIL', status: 'SENT', reason: null, attempts: 1 });
const uncertain = message({ event: 'ORDER_OUT_FOR_DELIVERY', status: 'UNCERTAIN', reason: null });
const followed = message({ event: 'ORDER_REJECTED', followedUp: { by: 'moderator.rina', at: '2026-12-10T08:50:00Z' } });

describe('Customer messages projection (Ticket 52 plan 4.2)', () => {
  it('accepts every status, a queued event, a followed-up item with and without a username and an unknown event', () => {
    const items = [queued, sent, message(), uncertain, followed,
      message({ event: 'ORDER_DELIVERED', channel: 'EMAIL', reason: 'NO_CONTACT', followedUp: { by: null, at: '2026-12-10T09:00:00.000001Z' } })];
    expect(projectCustomerMessages(body(items))).toEqual(body(items));
  });

  it('accepts an empty Order and eight messages', () => {
    expect(projectCustomerMessages(body([]))).toEqual(body([]));
    const eight = Array.from({ length: 8 }, (_, index) => message({ event: `EVENT_${index}` }));
    expect(projectCustomerMessages(body(eight))).toEqual(body(eight));
  });

  it.each([
    ['an extra body key', body([message()], { page: 0 })],
    ['a missing totalItems', { items: [message()] }],
    ['a totalItems that disagrees', body([message()], { totalItems: 2 })],
    ['more than eight items', body(Array.from({ length: 9 }, (_, index) => message({ event: `EVENT_${index}` })))],
    ['an extra item key (the raw outcome)', body([{ ...message(), outcome: 'REJECTED' }])],
    ['a missing item key', body([Object.fromEntries(Object.entries(message()).filter(([key]) => key !== 'attempts'))])],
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
    ['a repeated event and channel', body([message(), message({ status: 'UNCERTAIN', reason: null })])],
    ['a queued event that also has a delivery', body([queued, message({ event: 'ORDER_CONFIRMED' })])],
    ['the same event queued twice', body([queued, queued])],
    ['items that are not an array', { items: {}, totalItems: 0 }],
    ['no object', null],
  ])('refuses %s', (_, value) => {
    expect(projectCustomerMessages(value)).toBeUndefined();
  });
});

describe('Customer messages helpers', () => {
  it('counts only failed or uncertain messages that nobody followed up as open', () => {
    expect(openItems([queued, sent, message(), uncertain, followed])).toEqual([message(), uncertain]);
    expect(openItems([queued, sent, followed])).toEqual([]);
  });

  it('names exactly the event and channel of each open message', () => {
    expect(followUpMessages([queued, sent, message(), uncertain, followed])).toEqual([
      { event: 'ORDER_PLACED', channel: 'SMS' }, { event: 'ORDER_OUT_FOR_DELIVERY', channel: 'SMS' },
    ]);
    expect(followUpMessages([sent])).toEqual([]);
  });

  it('leaves out an open message of an event type the server would refuse', () => {
    expect(followUpMessages([message({ event: 'ORDER_DELIVERED' }), uncertain])).toEqual([
      { event: 'ORDER_OUT_FOR_DELIVERY', channel: 'SMS' },
    ]);
    expect(followUpMessages([message({ event: 'ORDER_DELIVERED' })])).toEqual([]);
  });

  it('labels the four known event types by name and any other generically', () => {
    expect(['ORDER_PLACED', 'ORDER_CONFIRMED', 'ORDER_REJECTED', 'ORDER_OUT_FOR_DELIVERY'].map(eventLabelKey))
      .toEqual(['ORDER_PLACED', 'ORDER_CONFIRMED', 'ORDER_REJECTED', 'ORDER_OUT_FOR_DELIVERY']);
    expect(eventLabelKey('ORDER_DELIVERED')).toBe('other');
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

  it('refuses an unreadable messages answer', async () => {
    const client = session({ [messagesPath]: () => Response.json(body([message()], { extra: true })) });
    await expect(loadCustomerMessages(client, orderId)).rejects.toEqual(new ApiError('INVALID_RESPONSE', 200));
  });

  it.each([[401, 'AUTHENTICATION_FAILED'], [403, 'ACCESS_DENIED'], [404, 'NOT_FOUND'], [500, 'INTERNAL_ERROR']])(
    'keeps only the code of a %i read refusal', async (status, code) => {
      const client = session({ [messagesPath]: () => apiErrorResponse(status, code) });
      await expect(loadCustomerMessages(client, orderId)).rejects.toEqual(new ApiError(code, status));
    });

  it('posts a JSON body of exactly the listed pairs and reads the fresh messages', async () => {
    const fresh = body([message({ followedUp: { by: 'moderator.rina', at: '2026-12-10T08:50:00Z' } }), sent]);
    const client = session({ [`${messagesPath}/follow-up`]: () => Response.json(fresh) });
    await expect(markFollowedUp(client, orderId, [
      { event: 'ORDER_PLACED', channel: 'SMS', extra: 1 } as never,
    ])).resolves.toEqual(fresh);
    const request = client.api.requests[0];
    expect(request.method).toBe('POST');
    expect(request.headers.get('Content-Type')).toBe('application/json');
    expect(await request.text()).toBe('{"messages":[{"event":"ORDER_PLACED","channel":"SMS"}]}');
  });

  it.each([[403, 'ACCESS_DENIED'], [404, 'NOT_FOUND'], [400, 'INVALID_REQUEST'], [503, 'INTERNAL_ERROR']])(
    'keeps only the code of a %i follow-up refusal', async (status, code) => {
      const client = session({ [`${messagesPath}/follow-up`]: () => apiErrorResponse(status, code) });
      await expect(markFollowedUp(client, orderId, [{ event: 'ORDER_PLACED', channel: 'SMS' }]))
        .rejects.toEqual(new ApiError(code, status));
    });

  it('refuses an unreadable follow-up answer', async () => {
    const client = session({ [`${messagesPath}/follow-up`]: () => Response.json({ items: [] }) });
    await expect(markFollowedUp(client, orderId, [{ event: 'ORDER_PLACED', channel: 'SMS' }]))
      .rejects.toEqual(new ApiError('INVALID_RESPONSE', 200));
  });
});
