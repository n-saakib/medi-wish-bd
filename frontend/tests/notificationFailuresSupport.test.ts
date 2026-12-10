import { readFileSync } from 'node:fs';
import path from 'node:path';
import type { APIResponse, Request } from '@playwright/test';
import { describe, expect, it, vi } from 'vitest';
import type { ApiSession } from './browser/apiSession';
import {
  acknowledge, channelLabels, customerMessagesCopy, customerMessagesPath, eventLabels, expectFollowUpRequest,
  expectMessageResponse, expectMessageStatus, failedListQuery, failedListTrackingNumbers, followUpPath, forbiddenMessageKeys, forbiddenMessageText,
  isAffectedListRequest, isFollowUpRequest, isMessageStatusRequest, isOpenMessage, looseText, messageBodyKeys,
  messageItemKeys, messagesApi, microsecondInstant, openPairs, otherEventLabel, pairKey, plainRowText, reasonLabels,
  replayPaths, rowParts, statusLabels, type MessageItem,
} from './browser/notificationFailuresSupport';
import { apiUrl } from './browser/testApi';

// The Ticket 52 browser specs trust these helpers to tell a safe, bounded customer-messages answer from a leak or a
// drift: a key check that let `outcome` through, an ordering check that compared strings or a follow-up matcher that
// also took the read would let a real defect pass.

const idA = '3f0e3c1a-6b0e-4a51-9c39-2f0b8d1f7a10';
const item = (overrides: Partial<MessageItem> = {}): MessageItem => ({
  event: 'ORDER_PLACED', channel: 'SMS', status: 'FAILED', reason: 'RETRIES_USED', attempts: 5,
  updatedAt: '2026-12-10T05:00:00.123456Z', followedUp: null, ...overrides,
});
const body = (items: MessageItem[], overrides: Record<string, unknown> = {}) => ({
  items, totalItems: items.length, ...overrides,
});

function fakeResponse(status: number, data: unknown, headers: Record<string, string> = {}): APIResponse {
  const all: Record<string, string> = {
    'cache-control': 'no-store', 'x-request-id': 'req-1', 'content-type': 'application/json', ...headers,
  };
  return { status: () => status, headers: () => all, json: async () => data, url: () => 'x' } as unknown as APIResponse;
}

describe('contract constants', () => {
  it('names the routes, the list query and the replay-shaped paths that must not exist', () => {
    expect(customerMessagesPath(idA)).toBe(`/api/staff/orders/${idA}/customer-messages`);
    expect(followUpPath(idA)).toBe(`/api/staff/orders/${idA}/customer-messages/follow-up`);
    expect(failedListQuery()).toBe('?messages=FAILED&page=0');
    expect(failedListQuery(3)).toBe('?messages=FAILED&page=3');
    expect(replayPaths(idA).map((value) => value.split('/').at(-1))).toEqual(['resend', 'retry', 'replay', 'send']);
    expect(messageBodyKeys).toEqual(['items', 'totalItems']);
    expect(messageItemKeys).toEqual(['attempts', 'channel', 'event', 'followedUp', 'reason', 'status', 'updatedAt']);
    for (const key of ['text', 'subject', 'recipient', 'mobile', 'dedupeKey', 'outcome', 'state', 'nextAttemptAt', 'id']) {
      expect(forbiddenMessageKeys, key).toContain(key);
    }
  });
});

describe('expectMessageStatus', () => {
  it('accepts every status and reason of the mapping, a queued event, a follow-up and an unknown event', () => {
    const items = [
      item({ event: 'ORDER_OUT_FOR_DELIVERY', channel: 'EMAIL', status: 'UNCERTAIN', reason: null, attempts: 1,
        updatedAt: '2026-12-10T05:00:09Z' }),
      item({ event: 'ORDER_REJECTED', status: 'FAILED', reason: 'REFUSED', attempts: 1, updatedAt: '2026-12-10T05:00:08Z' }),
      item({ event: 'ORDER_CONFIRMED', channel: 'EMAIL', reason: 'NO_CONTACT', attempts: 1, updatedAt: '2026-12-10T05:00:07Z',
        followedUp: { by: 'moderator.m', at: '2026-12-10T05:10:00.5Z' } }),
      item({ event: 'ORDER_PLACED', channel: 'SMS', reason: 'NOT_SENT', attempts: 1, updatedAt: '2026-12-10T05:00:06Z',
        followedUp: { by: null, at: '2026-12-10T05:10:00Z' } }),
      item({ event: 'ORDER_PLACED', channel: 'EMAIL', status: 'SENT', reason: null, attempts: 1, updatedAt: '2026-12-10T05:00:05Z' }),
      item({ event: 'ORDER_PLACED', channel: 'EMAIL', status: 'PENDING', reason: null, attempts: 2, updatedAt: '2026-12-10T05:00:04Z' }),
      item({ event: 'ORDER_FUTURE_TYPE', channel: null, status: 'PENDING', reason: null, attempts: 0, updatedAt: '2026-12-10T05:00:03Z' }),
    ];
    expect(expectMessageStatus(body(items)).items).toHaveLength(7);
    expect(expectMessageStatus(body([])).totalItems).toBe(0);
  });

  it('rejects extra, missing or renamed keys at either level', () => {
    expect(() => expectMessageStatus({ ...body([item()]), page: 0 })).toThrow();
    expect(() => expectMessageStatus({ items: [item()] })).toThrow();
    expect(() => expectMessageStatus(body([{ ...item(), outcome: 'REJECTED' } as unknown as MessageItem]))).toThrow();
    expect(() => expectMessageStatus(body([{ ...item(), nextAttemptAt: null } as unknown as MessageItem]))).toThrow();
    const withoutReason: Partial<MessageItem> = item();
    delete withoutReason.reason;
    expect(() => expectMessageStatus(body([withoutReason as MessageItem]))).toThrow();
    expect(() => expectMessageStatus(body([item({ followedUp: { by: 'a', at: '2026-12-10T05:10:00Z', id: 1 } as never })])))
      .toThrow();
    expect(() => expectMessageStatus(body([item({ followedUp: { by: 'a' } as never })]))).toThrow();
    expect(() => expectMessageStatus(null)).toThrow();
    expect(() => expectMessageStatus([])).toThrow();
  });

  it('rejects unknown enums, a reason on a non-failure, a channel-less item that is not queued, and bad numbers', () => {
    expect(() => expectMessageStatus(body([item({ status: 'SENDING' as never })])), 'unknown status').toThrow();
    expect(() => expectMessageStatus(body([item({ reason: 'LOCAL_FAILURE' as never })])), 'raw outcome as reason').toThrow();
    expect(() => expectMessageStatus(body([item({ channel: 'PUSH' as never })])), 'unknown channel').toThrow();
    expect(() => expectMessageStatus(body([item({ status: 'SENT', reason: 'NOT_SENT' })])), 'reason on Sent').toThrow();
    expect(() => expectMessageStatus(body([item({ channel: null })])), 'null channel on a failure').toThrow();
    expect(() => expectMessageStatus(body([item({ channel: null, status: 'PENDING', reason: null, attempts: 1 })])),
      'null channel with attempts').toThrow();
    expect(() => expectMessageStatus(body([item({ attempts: -1 })]))).toThrow();
    expect(() => expectMessageStatus(body([item({ attempts: 1.5 })]))).toThrow();
    expect(() => expectMessageStatus(body([item({ event: '' })]))).toThrow();
    expect(() => expectMessageStatus(body([item({ updatedAt: '2026-12-10T05:00:00+06:00' })]))).toThrow();
    expect(() => expectMessageStatus(body([item()], { totalItems: 2 })), 'count mismatch').toThrow();
    expect(() => expectMessageStatus(body(Array.from({ length: 9 }, () => item()))), 'more than eight').toThrow();
  });

  it('holds the order to newest first as times, not strings', () => {
    const newer = item({ updatedAt: '2026-12-10T05:00:00.123456Z', channel: 'EMAIL' });
    const older = item({ updatedAt: '2026-12-10T05:00:00Z' });
    // '...00.123456Z' sorts before '...00Z' as a string but is the later instant.
    expect(() => expectMessageStatus(body([newer, older]))).not.toThrow();
    expect(() => expectMessageStatus(body([older, newer]))).toThrow();
    expect(() => expectMessageStatus(body([older, { ...older, channel: 'EMAIL' }]))).not.toThrow();
  });

  it('matches expected pairs in any order, with their fields', () => {
    const items = [item({ channel: 'EMAIL', status: 'SENT', reason: null, attempts: 1, updatedAt: '2026-12-10T05:00:05Z' }), item()];
    expect(() => expectMessageStatus(body(items), [
      { event: 'ORDER_PLACED', channel: 'SMS', status: 'FAILED', reason: 'RETRIES_USED', attempts: 5, followedUp: 'none' },
      { event: 'ORDER_PLACED', channel: 'EMAIL', status: 'SENT', reason: null },
    ])).not.toThrow();
    const wrong = [{ event: 'ORDER_PLACED', channel: 'SMS', status: 'FAILED' }] as const;
    expect(() => expectMessageStatus(body(items), [...wrong]), 'a missing pair').toThrow();
    expect(() => expectMessageStatus(body([item()]), [{ ...wrong[0], status: 'UNCERTAIN' }]), 'a wrong status').toThrow();
    expect(() => expectMessageStatus(body([item()]), [{ ...wrong[0], reason: 'NOT_SENT' }]), 'a wrong reason').toThrow();
    expect(() => expectMessageStatus(body([item()]), [{ ...wrong[0], attempts: 4 }]), 'wrong attempts').toThrow();
    expect(() => expectMessageStatus(body([item({ followedUp: { by: 'm', at: '2026-12-10T05:10:00Z' } })]),
      [{ ...wrong[0], followedUp: 'none' }]), 'followed up when not expected').toThrow();
    expect(() => expectMessageStatus(body([item({ followedUp: { by: 'm', at: '2026-12-10T05:10:00Z' } })]),
      [{ ...wrong[0], followedUp: { by: 'm' } }])).not.toThrow();
    expect(() => expectMessageStatus(body([item({ followedUp: { by: 'm', at: '2026-12-10T05:10:00Z' } })]),
      [{ ...wrong[0], followedUp: { by: 'other' } }])).toThrow();
  });
});

describe('expectMessageResponse', () => {
  it('accepts a bounded 200 and returns the body', async () => {
    expect((await expectMessageResponse(fakeResponse(200, body([item()])))).items).toHaveLength(1);
  });

  it('refuses a cacheable answer, a missing request id, another status, a cookie and a non-JSON type', async () => {
    const ok = body([item()]);
    await expect(expectMessageResponse(fakeResponse(200, ok, { 'cache-control': 'private' }))).rejects.toThrow();
    await expect(expectMessageResponse(fakeResponse(200, ok, { 'x-request-id': '' }))).rejects.toThrow();
    await expect(expectMessageResponse(fakeResponse(403, ok))).rejects.toThrow();
    await expect(expectMessageResponse(fakeResponse(200, ok, { 'set-cookie': 'a=b' }))).rejects.toThrow();
    await expect(expectMessageResponse(fakeResponse(200, ok, { 'content-type': 'text/plain' }))).rejects.toThrow();
  });

  it('tolerates only a cleared XSRF-TOKEN cookie, the framework\'s answer to the first staff read after a refresh', async () => {
    const ok = body([item()]);
    const cleared = 'XSRF-TOKEN=; Expires=Thu, 01 Jan 1970 00:00:10 GMT; Path=/api; SameSite=Lax';
    await expect(expectMessageResponse(fakeResponse(200, ok, { 'set-cookie': cleared }))).resolves.toBeDefined();
    await expect(expectMessageResponse(fakeResponse(200, ok, { 'set-cookie': `${cleared}\nMW_REFRESH=abc; Path=/api` }))).rejects.toThrow();
    await expect(expectMessageResponse(fakeResponse(200, ok, { 'set-cookie': 'XSRF-TOKEN=abc; Path=/api' }))).rejects.toThrow();
  });
});

describe('open messages', () => {
  it('counts only failed or uncertain items that are not followed up', () => {
    const followed = { by: 'moderator.m', at: '2026-12-10T05:10:00Z' };
    const items = [
      item({ event: 'ORDER_PLACED', channel: 'SMS' }),
      item({ event: 'ORDER_PLACED', channel: 'EMAIL', status: 'UNCERTAIN', reason: null }),
      item({ event: 'ORDER_CONFIRMED', channel: 'EMAIL', followedUp: followed }),
      item({ event: 'ORDER_CONFIRMED', channel: 'SMS', status: 'SENT', reason: null }),
      item({ event: 'ORDER_REJECTED', channel: 'SMS', status: 'PENDING', reason: null }),
      item({ event: 'ORDER_OUT_FOR_DELIVERY', channel: null, status: 'PENDING', reason: null, attempts: 0 }),
    ];
    expect(items.map(isOpenMessage)).toEqual([true, true, false, false, false, false]);
    expect(openPairs(items)).toEqual([{ event: 'ORDER_PLACED', channel: 'SMS' }, { event: 'ORDER_PLACED', channel: 'EMAIL' }]);
    expect(pairKey(items[5])).toBe('ORDER_OUT_FOR_DELIVERY/-');
  });
});

describe('forbiddenMessageText', () => {
  const captures = [
    { channel: 'EMAIL' as const, dedupeKey: 'KEY-ONE', recipient: 'a@example.test', subject: 'Order MW-1', text: 'Body A' },
    { channel: 'SMS' as const, dedupeKey: 'KEY-TWO', recipient: '01711111111', text: 'Body A' },
    { channel: 'SMS' as const, dedupeKey: 'X', recipient: '', text: '' },
  ];

  it('collects every distinct text, subject, email recipient and dedupe key, without empty or one-character values', () => {
    expect(forbiddenMessageText(captures).sort()).toEqual(['Body A', 'KEY-ONE', 'KEY-TWO', 'Order MW-1', 'a@example.test'].sort());
  });

  it('leaves the SMS recipient (the delivery mobile the alert shows) out unless asked for it', () => {
    expect(forbiddenMessageText(captures)).not.toContain('01711111111');
    expect(forbiddenMessageText(captures, { withSmsRecipients: true })).toContain('01711111111');
  });
});

describe('microsecondInstant', () => {
  it('pads the fraction to six digits so database and API text compare exactly', () => {
    expect(microsecondInstant('2026-12-10T05:00:00Z')).toBe('2026-12-10T05:00:00.000000Z');
    expect(microsecondInstant('2026-12-10T05:00:00.1Z')).toBe('2026-12-10T05:00:00.100000Z');
    expect(microsecondInstant('2026-12-10T05:00:00.123456Z')).toBe('2026-12-10T05:00:00.123456Z');
    expect(microsecondInstant('2026-12-10T05:00:00.12Z')).toBe(microsecondInstant('2026-12-10T05:00:00.120000Z'));
  });

  it('refuses anything but a Z instant with at most microseconds', () => {
    for (const value of ['2026-12-10 05:00:00+00', '2026-12-10T05:00:00.1234567Z', '2026-12-10T05:00:00+06:00', '']) {
      expect(() => microsecondInstant(value)).toThrow('Not a UTC instant with at most microseconds');
    }
  });
});

describe('copy', () => {
  it('words the alerts, rows and follow-up line as the plan pins them', () => {
    expect(customerMessagesCopy.singleAlert('ORDER_PLACED', 'SMS', '01711111111'))
      .toBe('“Order placed” SMS wasn\'t delivered. Call the customer on 01711111111 to follow up. The Order itself is unchanged.');
    expect(customerMessagesCopy.singleAlert('ORDER_CONFIRMED', 'EMAIL', '01711111111', 'UNCERTAIN'))
      .toBe('“Order confirmed” Email may not have arrived. Call the customer on 01711111111 to follow up. The Order itself is unchanged.');
    expect(customerMessagesCopy.pluralAlert(3, '01711111111'))
      .toBe('3 customer messages weren\'t delivered. Call the customer on 01711111111 to follow up. The Order itself is unchanged.');
    expect(customerMessagesCopy.followedUp('moderator.m', '2 Jan 2026, 12:30 am')).toBe('Followed up by moderator.m, 2 Jan 2026, 12:30 am');
    expect(customerMessagesCopy.followedUp(null, '2 Jan 2026, 12:30 am'))
      .toBe('Followed up by a former staff member, 2 Jan 2026, 12:30 am');
    expect(customerMessagesCopy.tries(5)).toBe('5 tries');
    expect(customerMessagesCopy.tries(1)).toBe('1 try');
    expect(customerMessagesCopy.eventLabel('ORDER_REJECTED')).toBe('Order rejected');
    expect(customerMessagesCopy.eventLabel('ORDER_SOMETHING_NEW')).toBe('Customer message');
    expect(customerMessagesCopy.tab).toBe('Failed messages');
    expect(customerMessagesCopy.caption).toBe('Orders with a customer message to follow up, newest first');
    expect(customerMessagesCopy.empty).toBe('No failed customer messages.');
  });

  it('shows the fixed past time in Asia/Dhaka on the next calendar day', () => {
    expect(customerMessagesCopy.time('2026-01-01T18:30:00Z')).toBe('2 Jan 2026, 12:30 am');
  });

  it('builds a row from its parts, leaving out the channel of a queued event and the tries of none', () => {
    const failed = item({ updatedAt: '2026-01-01T18:30:00Z' });
    expect(rowParts(failed)).toEqual(['Order placed', 'SMS', 'Not delivered', 'Couldn\'t be sent after retries', '5 tries',
      '2 Jan 2026, 12:30 am']);
    expect(rowParts(item({ channel: null, status: 'PENDING', reason: null, attempts: 0, updatedAt: '2026-01-01T18:30:00Z' })))
      .toEqual(['Order placed', 'Sending', '2 Jan 2026, 12:30 am']);
    expect(plainRowText('  Order placed · SMS\n·  Not delivered • x ')).toBe('Order placed SMS Not delivered x');
  });

  it('matches straight and typographic apostrophes and quotes, and nothing else', () => {
    expect(looseText('“Order placed” SMS wasn\'t delivered.').test('"Order placed" SMS wasn’t delivered.')).toBe(true);
    expect(looseText('Couldn\'t save.').test('Couldn’t save.')).toBe(true);
    expect(looseText('Couldn\'t save.').test('Could not save.')).toBe(false);
    expect(looseText('Sent').test('Not Sent')).toBe(false);
    expect(looseText('Sent', false).test('Not Sent')).toBe(true);
    expect(looseText('a.b').test('axb')).toBe(false);
  });

  it('carries the Ticket 52 strings in messages/en.json (fails until the T3 task adds them)', () => {
    const messages = JSON.parse(readFileSync(path.join(import.meta.dirname, '../messages/en.json'), 'utf8')) as unknown;
    const strings: string[] = [];
    const walk = (value: unknown) => {
      if (typeof value === 'string') strings.push(value);
      else if (value !== null && typeof value === 'object') Object.values(value).forEach(walk);
    };
    walk(messages);
    const has = (text: string) => strings.some((candidate) => looseText(text).test(candidate));
    const wanted = [
      customerMessagesCopy.tab, customerMessagesCopy.caption, customerMessagesCopy.empty, customerMessagesCopy.section,
      customerMessagesCopy.markFollowedUp, customerMessagesCopy.saveFailed, customerMessagesCopy.loading,
      customerMessagesCopy.loadFailed, 'Sending', 'Sent', 'Not delivered', 'May not have arrived', 'No email on file',
      'Refused by the provider — check the contact details', 'Couldn\'t be sent after retries', 'Couldn\'t be sent',
      'Order placed', 'Order confirmed', 'Order rejected', 'Out for delivery', 'Customer message', 'SMS', 'Email',
    ];
    // The literals above are the plan's pinned copy; the test-owned tables must say the same.
    expect([...Object.values(eventLabels), otherEventLabel, ...Object.values(channelLabels), ...Object.values(statusLabels),
      ...Object.values(reasonLabels)].every((text) => wanted.includes(text)), 'the copy tables match the pinned strings').toBe(true);
    expect([customerMessagesCopy.loading, customerMessagesCopy.loadFailed], 'loading and load-failure copy')
      .toEqual(['Loading customer messages…', 'Couldn\'t load customer messages.']);
    expect(wanted.filter((text) => !has(text)), 'strings missing from messages/en.json').toEqual([]);
  });
});

describe('request matchers', () => {
  const url = (value: string) => new URL(value);
  const base = `${apiUrl}/api/staff/orders`;

  it('takes only the customer-messages read, the follow-up post and the failed-list read', () => {
    expect(isMessageStatusRequest(url(`${base}/${idA}/customer-messages`), 'GET')).toBe(true);
    expect(isMessageStatusRequest(url(`${base}/${idA}/customer-messages`), 'POST')).toBe(false);
    expect(isMessageStatusRequest(url(`${base}/${idA}`), 'GET')).toBe(false);
    expect(isMessageStatusRequest(url(`${base}/${idA}/customer-messages/follow-up`), 'GET')).toBe(false);
    expect(isMessageStatusRequest(url(`http://other.test/api/staff/orders/${idA}/customer-messages`), 'GET')).toBe(false);
    expect(isFollowUpRequest(url(`${base}/${idA}/customer-messages/follow-up`), 'POST')).toBe(true);
    expect(isFollowUpRequest(url(`${base}/${idA}/customer-messages/follow-up`), 'GET')).toBe(false);
    expect(isFollowUpRequest(url(`${base}/${idA}/confirm`), 'POST')).toBe(false);
    expect(isAffectedListRequest(url(`${base}?messages=FAILED&page=0`), 'GET')).toBe(true);
    expect(isAffectedListRequest(url(`${base}?status=PLACED&page=0`), 'GET')).toBe(false);
    expect(isAffectedListRequest(url(`${base}/${idA}?messages=FAILED`), 'GET')).toBe(false);
  });
});

describe('expectFollowUpRequest', () => {
  const request = (postData: string | null, headers: Record<string, string> = {}) =>
    ({ postData: () => postData, headers: () => headers }) as unknown as Request;
  const pairs = [{ event: 'ORDER_PLACED', channel: 'SMS' as const }];

  it('accepts exactly {messages} of the shown pairs without a CSRF header', () => {
    expect(() => expectFollowUpRequest(request(JSON.stringify({ messages: pairs }), { authorization: 'Bearer x' }), pairs))
      .not.toThrow();
  });

  it('refuses an extra key, another pair set, an extra pair key and a CSRF header', () => {
    expect(() => expectFollowUpRequest(request(JSON.stringify({ messages: pairs, version: 1 })), pairs)).toThrow();
    expect(() => expectFollowUpRequest(request(JSON.stringify({ messages: [] })), pairs)).toThrow();
    expect(() => expectFollowUpRequest(request(JSON.stringify({ messages: [{ ...pairs[0], id: 1 }] })), pairs)).toThrow();
    expect(() => expectFollowUpRequest(request(JSON.stringify({ messages: pairs }), { 'X-XSRF-TOKEN': 'x' }), pairs)).toThrow();
    expect(() => expectFollowUpRequest(request(null), pairs)).toThrow();
  });
});

describe('API client', () => {
  function fakeSession(answers: APIResponse[]) {
    const call = vi.fn(async () => answers.shift() ?? fakeResponse(500, {}));
    return { session: { call } as unknown as ApiSession, call };
  }

  it('sends the read, the list and the pair body as JSON with no other header', async () => {
    const { session, call } = fakeSession([]);
    const api = messagesApi(session);
    await api.messages(idA);
    await api.affected(2);
    await api.followUp(idA, [{ event: 'ORDER_PLACED', channel: 'SMS' }]);
    await api.raw('POST', followUpPath(idA), 'x', { 'Content-Type': 'text/plain' }, null);
    expect(call.mock.calls).toEqual([
      ['GET', `/api/staff/orders/${idA}/customer-messages`],
      ['GET', '/api/staff/orders?messages=FAILED&page=2'],
      ['POST', `/api/staff/orders/${idA}/customer-messages/follow-up`, {
        data: '{"messages":[{"event":"ORDER_PLACED","channel":"SMS"}]}', headers: { 'Content-Type': 'application/json' },
      }],
      ['POST', `/api/staff/orders/${idA}/customer-messages/follow-up`,
        { data: 'x', headers: { 'Content-Type': 'text/plain' }, token: null }],
    ]);
  });

  it('acknowledges the open pairs of a fresh read by default, and the given pairs otherwise', async () => {
    const read = body([item(), item({ channel: 'EMAIL', status: 'SENT', reason: null, attempts: 1, updatedAt: '2026-12-10T04:00:00Z' })]);
    const { session, call } = fakeSession([fakeResponse(200, read), fakeResponse(200, body([]))]);
    await acknowledge(session, idA);
    expect(call.mock.calls[1]).toEqual(['POST', `/api/staff/orders/${idA}/customer-messages/follow-up`, {
      data: '{"messages":[{"event":"ORDER_PLACED","channel":"SMS"}]}', headers: { 'Content-Type': 'application/json' },
    }]);
    const explicit = fakeSession([fakeResponse(200, body([]))]);
    await acknowledge(explicit.session, idA, [{ event: 'ORDER_CONFIRMED', channel: 'EMAIL' }]);
    expect(explicit.call).toHaveBeenCalledTimes(1);
  });

  it('walks the failed list to its last page', async () => {
    const page = (numbers: string[], total: number) => fakeResponse(200, { items: numbers.map((trackingNumber) => ({ trackingNumber })), totalItems: total });
    const { session, call } = fakeSession([page(['MW-A', 'MW-B'], 3), page(['MW-C'], 3)]);
    expect(await failedListTrackingNumbers(session)).toEqual(['MW-A', 'MW-B', 'MW-C']);
    expect(call.mock.calls.map((args) => (args as unknown[])[1])).toEqual([
      '/api/staff/orders?messages=FAILED&page=0', '/api/staff/orders?messages=FAILED&page=1',
    ]);
    const empty = fakeSession([page([], 0)]);
    expect(await failedListTrackingNumbers(empty.session)).toEqual([]);
  });
});
