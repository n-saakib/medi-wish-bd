import { readFileSync } from 'node:fs';
import path from 'node:path';
import type { APIResponse, Request } from '@playwright/test';
import { describe, expect, it, vi } from 'vitest';
import type { ApiSession } from './browser/apiSession';
import {
  acknowledge, channelLabels, customerMessagesCopy, customerMessagesPath, eventLabels, expectFollowUpRequest,
  expectMessageResponse, expectMessageStatus, failedListQuery, failedListTrackingNumbers, followUpBody, followUpPath,
  forbiddenMessageKeys, forbiddenMessageText, isAffectedListRequest, isFollowUpRequest, isMessageStatusRequest, isOpenMessage,
  itemOf, looseText, maxFollowUpMessages, maxMessageItems, maxOccurrence, messageBodyKeys, messageEvents, messageItemKeys,
  messageKey, messagesApi, microsecondInstant, openTriples, otherEventLabel, plainRowText, reasonLabels, replayPaths,
  rowParts, rowStart, statusLabels, type MessageItem, type MessageTriple,
} from './browser/notificationFailuresSupport';
import { apiUrl } from './browser/testApi';

// The Ticket 52 browser specs trust these helpers to tell a safe, bounded customer-messages answer from a leak or a
// drift: a key check that let `outcome` through, an ordering check that compared strings or a follow-up matcher that
// also took the read would let a real defect pass.

const idA = '3f0e3c1a-6b0e-4a51-9c39-2f0b8d1f7a10';
const item = (overrides: Partial<MessageItem> = {}): MessageItem => ({
  event: 'ORDER_PLACED', channel: 'SMS', occurrence: 1, status: 'FAILED', reason: 'RETRIES_USED', attempts: 5,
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
    expect(messageItemKeys).toEqual(['attempts', 'channel', 'event', 'followedUp', 'occurrence', 'reason', 'status', 'updatedAt']);
    for (const key of ['text', 'subject', 'recipient', 'mobile', 'dedupeKey', 'outcome', 'state', 'nextAttemptAt', 'id', 'note']) {
      expect(forbiddenMessageKeys, key).toContain(key);
    }
  });

  it('knows the thirteen event types and the Ticket 41 bounds, as the shared contract fixture does', () => {
    const contract = JSON.parse(readFileSync(path.join(import.meta.dirname, 'fixtures/customerMessagesContract.json'), 'utf8')) as {
      events: string[]; bounds: Record<string, number>;
    };
    expect([...messageEvents]).toEqual(['ORDER_PLACED', 'ORDER_CONFIRMED', 'ORDER_REJECTED', 'ORDER_OUT_FOR_DELIVERY',
      'ORDER_DELIVERED', 'ORDER_DELIVERY_FAILED', 'ORDER_RETURNED', 'ORDER_CANCELLED', 'ORDER_REVISED', 'REFUND_REQUESTED',
      'REFUND_APPROVED', 'REFUND_REJECTED', 'REFUND_COMPLETED']);
    expect([...messageEvents].sort()).toEqual([...contract.events].sort());
    expect([maxMessageItems, maxOccurrence, maxFollowUpMessages])
      .toEqual([contract.bounds.maxItems, contract.bounds.maxOccurrence, contract.bounds.maxFollowUpMessages]);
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
      item({ event: 'ORDER_DELIVERY_FAILED', channel: 'EMAIL', occurrence: 2, status: 'PENDING', reason: null, attempts: 2,
        updatedAt: '2026-12-10T05:00:04Z' }),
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
  });

  // About 4 000 Playwright assertions per call: slow under a parallel unit run, hence its own timeout.
  it('accepts the 437 items of the largest Order and rejects 438', { timeout: 60_000 }, () => {
    const many = (length: number) => Array.from({ length }, (_, index) => item({
      event: index % 2 === 0 ? 'ORDER_OUT_FOR_DELIVERY' : 'ORDER_DELIVERY_FAILED', channel: index % 4 < 2 ? 'SMS' : 'EMAIL',
      occurrence: Math.floor(index / 4) + 1,
    }));
    expect(expectMessageStatus(body(many(437))).items, 'Order L\'s 437 items').toHaveLength(437);
    expect(() => expectMessageStatus(body(many(438))), 'more than 437').toThrow();
  });

  it('requires an occurrence from 1 to 200 and a unique (event, channel, occurrence)', () => {
    expect(() => expectMessageStatus(body([item({ occurrence: 200 })]))).not.toThrow();
    for (const occurrence of [0, 201, 1.5, -1]) {
      expect(() => expectMessageStatus(body([item({ occurrence })])), `occurrence ${occurrence}`).toThrow();
    }
    expect(() => expectMessageStatus(body([item({ occurrence: '1' as never })])), 'a string occurrence').toThrow();
    const withoutOccurrence: Partial<MessageItem> = item();
    delete withoutOccurrence.occurrence;
    expect(() => expectMessageStatus(body([withoutOccurrence as MessageItem])), 'a missing occurrence').toThrow();
    const out = { event: 'ORDER_OUT_FOR_DELIVERY', status: 'SENT', reason: null } as const;
    expect(() => expectMessageStatus(body([item({ ...out, occurrence: 2 }), item({ ...out, occurrence: 1 })]))).not.toThrow();
    expect(() => expectMessageStatus(body([item({ ...out, occurrence: 2 }), item({ ...out, occurrence: 2 })])), 'a repeated triple')
      .toThrow();
    expect(() => expectMessageStatus(body([item({ ...out, occurrence: 2 }), item({ ...out, channel: 'EMAIL', occurrence: 2 })])),
      'SMS and EMAIL of one event share it').not.toThrow();
  });

  it('holds the order to newest first as times, not strings', () => {
    const newer = item({ updatedAt: '2026-12-10T05:00:00.123456Z', channel: 'EMAIL' });
    const older = item({ updatedAt: '2026-12-10T05:00:00Z' });
    // '...00.123456Z' sorts before '...00Z' as a string but is the later instant.
    expect(() => expectMessageStatus(body([newer, older]))).not.toThrow();
    expect(() => expectMessageStatus(body([older, newer]))).toThrow();
    expect(() => expectMessageStatus(body([older, { ...older, channel: 'EMAIL' }]))).not.toThrow();
  });

  it('matches expected triples in any order, with their fields, occurrence 1 when left out', () => {
    const items = [item({ channel: 'EMAIL', status: 'SENT', reason: null, attempts: 1, updatedAt: '2026-12-10T05:00:05Z' }), item()];
    expect(() => expectMessageStatus(body(items), [
      { event: 'ORDER_PLACED', channel: 'SMS', status: 'FAILED', reason: 'RETRIES_USED', attempts: 5, followedUp: 'none' },
      { event: 'ORDER_PLACED', channel: 'EMAIL', status: 'SENT', reason: null },
    ])).not.toThrow();
    const wrong = [{ event: 'ORDER_PLACED', channel: 'SMS', status: 'FAILED' }] as const;
    expect(() => expectMessageStatus(body(items), [...wrong]), 'a missing triple').toThrow();
    const out = item({ event: 'ORDER_OUT_FOR_DELIVERY', occurrence: 2 });
    expect(() => expectMessageStatus(body([out]), [{ event: 'ORDER_OUT_FOR_DELIVERY', channel: 'SMS', occurrence: 2, status: 'FAILED' }]))
      .not.toThrow();
    expect(() => expectMessageStatus(body([out]), [{ event: 'ORDER_OUT_FOR_DELIVERY', channel: 'SMS', status: 'FAILED' }]),
      'another occurrence').toThrow();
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
    expect(openTriples(items)).toEqual([{ event: 'ORDER_PLACED', channel: 'SMS', occurrence: 1 },
      { event: 'ORDER_PLACED', channel: 'EMAIL', occurrence: 1 }]);
    expect(messageKey(items[5])).toBe('ORDER_OUT_FOR_DELIVERY/-#1');
    expect(messageKey({ event: 'ORDER_DELIVERY_FAILED', channel: 'EMAIL', occurrence: 98 })).toBe('ORDER_DELIVERY_FAILED/EMAIL#98');
  });

  it('sends the first 200 open items of a known type in server order, never re-sorted, never an unknown type', () => {
    const open = Array.from({ length: 397 }, (_, index) => item({
      event: index === 0 ? 'ORDER_FUTURE_TYPE' : index % 2 === 0 ? 'ORDER_OUT_FOR_DELIVERY' : 'ORDER_DELIVERY_FAILED',
      channel: index % 4 < 2 ? 'SMS' : 'EMAIL', occurrence: 200 - Math.floor(index / 4),
    }));
    const sent = openTriples(open);
    expect(sent).toHaveLength(200);
    expect(sent.map(messageKey)).toEqual(open.slice(1, 201).map(messageKey));
    expect(sent.some((triple) => triple.event === 'ORDER_FUTURE_TYPE'), 'the unknown type stays open').toBe(false);
    expect(openTriples(open.slice(201)).map(messageKey), 'the rest go on the next click').toEqual(open.slice(201).map(messageKey));
  });

  it('finds an item by event and channel, and needs the occurrence when the event repeats', () => {
    const read = body([item({ event: 'ORDER_OUT_FOR_DELIVERY', occurrence: 2, status: 'SENT', reason: null }),
      item({ event: 'ORDER_OUT_FOR_DELIVERY', occurrence: 1 }), item()]);
    expect(itemOf(read, 'ORDER_PLACED', 'SMS')).toBe(read.items[2]);
    expect(itemOf(read, 'ORDER_OUT_FOR_DELIVERY', 'SMS', 1)).toBe(read.items[1]);
    expect(() => itemOf(read, 'ORDER_OUT_FOR_DELIVERY', 'SMS'), 'two occurrences').toThrow();
    expect(() => itemOf(read, 'ORDER_OUT_FOR_DELIVERY', 'SMS', 3), 'no third').toThrow();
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
      .toBe('“Order placed” SMS wasn’t delivered. Call the customer on 01711111111 to follow up. The Order itself is unchanged.');
    expect(customerMessagesCopy.singleAlert('ORDER_CONFIRMED', 'EMAIL', '01711111111', 'UNCERTAIN'))
      .toBe('“Order confirmed” Email may not have arrived. Call the customer on 01711111111 to follow up. The Order itself is unchanged.');
    expect(customerMessagesCopy.pluralAlert(3, '01711111111'))
      .toBe('3 customer messages weren’t delivered. Call the customer on 01711111111 to follow up. The Order itself is unchanged.');
    expect(customerMessagesCopy.singleAlert('ORDER_DELIVERY_FAILED', 'SMS', '01711111111'))
      .toBe('“Delivery failed” SMS wasn’t delivered. Call the customer on 01711111111 to follow up. The Order itself is unchanged.');
    expect(customerMessagesCopy.pluralAlert(2, '01711111111', true))
      .toBe('2 customer messages may not have arrived. Call the customer on 01711111111 to follow up. The Order itself is unchanged.');
    expect(customerMessagesCopy.followedUp('moderator.m', '2 Jan 2026, 12:30 am')).toBe('Followed up by moderator.m, 2 Jan 2026, 12:30 am');
    expect(customerMessagesCopy.followedUp(null, '2 Jan 2026, 12:30 am'))
      .toBe('Followed up by a former staff member, 2 Jan 2026, 12:30 am');
    expect(customerMessagesCopy.tries(5)).toBe('5 tries');
    expect(customerMessagesCopy.tries(1)).toBe('1 try');
    expect(customerMessagesCopy.eventLabel('ORDER_REJECTED')).toBe('Order rejected');
    expect(['ORDER_DELIVERED', 'ORDER_DELIVERY_FAILED', 'ORDER_RETURNED'].map(customerMessagesCopy.eventLabel))
      .toEqual(['Delivered', 'Delivery failed', 'Returned']);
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
    expect(rowParts(failed)).toEqual(['Order placed', 'SMS', 'Not delivered', 'Couldn’t be sent after retries', '5 tries',
      '2 Jan 2026, 12:30 am']);
    expect(rowParts(item({ channel: null, status: 'PENDING', reason: null, attempts: 0, updatedAt: '2026-01-01T18:30:00Z' })))
      .toEqual(['Order placed', 'Sending', '2 Jan 2026, 12:30 am']);
    expect(plainRowText('  Order placed · SMS\n·  Not delivered • x ')).toBe('Order placed SMS Not delivered x');
  });

  it('finds a row by its leading event and channel, case-sensitively, so "Delivered" never matches "Not delivered"', () => {
    const delivered = rowStart('Delivered', 'SMS');
    expect(delivered.test('Delivered · SMS · Sent · 1 try · 2 Jan 2026, 12:30 am')).toBe(true);
    expect(delivered.test('\n Delivered ·\nSMS · Sent')).toBe(true);
    expect(delivered.test('Order placed · SMS · Not delivered · 1 try')).toBe(false);
    expect(delivered.test('Delivered · Email · Sent')).toBe(false);
    expect(rowStart('Delivery failed', 'Email').test('Delivery failed · Email · Not delivered')).toBe(true);
    expect(rowStart('a.b', 'SMS').test('axb · SMS ·')).toBe(false);
  });

  it('matches straight and typographic apostrophes and quotes, and nothing else', () => {
    expect(looseText('“Order placed” SMS wasn\'t delivered.').test('"Order placed" SMS wasn’t delivered.')).toBe(true);
    expect(looseText('Couldn\'t save.').test('Couldn’t save.')).toBe(true);
    expect(looseText('Couldn\'t save.').test('Could not save.')).toBe(false);
    expect(looseText('Sent').test('Not Sent')).toBe(false);
    expect(looseText('Sent', false).test('Not Sent')).toBe(true);
    expect(looseText('a.b').test('axb')).toBe(false);
  });

  it('reads every string from messages/en.json, as the page does', () => {
    const messages = JSON.parse(readFileSync(path.join(import.meta.dirname, '../messages/en.json'), 'utf8')) as {
      customerMessages: Record<string, string> & Record<'events' | 'channels' | 'status' | 'reasons', Record<string, string>>;
    };
    const copy = messages.customerMessages;
    expect(eventLabels).toEqual(Object.fromEntries(messageEvents.map((event) => [event, copy.events[event]])));
    expect(otherEventLabel).toBe(copy.events.other);
    expect(channelLabels).toEqual(copy.channels);
    expect(statusLabels).toEqual(copy.status);
    expect(reasonLabels).toEqual(copy.reasons);
    expect([customerMessagesCopy.section, customerMessagesCopy.markFollowedUp, customerMessagesCopy.saveFailed,
      customerMessagesCopy.loadFailed, customerMessagesCopy.loading, customerMessagesCopy.retry, customerMessagesCopy.formerStaff])
      .toEqual([copy.section, copy.markFollowedUp, copy.saveFailed, copy.loadFailed, copy.loading, copy.retry, copy.formerStaff]);
    // The pinned copy (implementation plan section 8), typographic apostrophes as the page shows them.
    expect([customerMessagesCopy.loading, customerMessagesCopy.loadFailed, customerMessagesCopy.saveFailed])
      .toEqual(['Loading customer messages…', 'Couldn’t load customer messages.', 'Couldn’t save. Try again.']);
    expect(Object.values(eventLabels)).toEqual(['Order placed', 'Order confirmed', 'Order rejected', 'Out for delivery', 'Delivered',
      'Delivery failed', 'Returned', 'Order cancelled', 'Order revised', 'Refund requested', 'Refund approved',
      'Refund not approved', 'Refund sent']);
    expect(Object.values(reasonLabels)).toEqual(['No email on file', 'Refused by the provider — check the contact details',
      'Couldn’t be sent after retries', 'Couldn’t be sent']);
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
  const triples: MessageTriple[] = [
    { event: 'ORDER_OUT_FOR_DELIVERY', channel: 'SMS', occurrence: 2 }, { event: 'ORDER_PLACED', channel: 'SMS', occurrence: 1 },
  ];

  it('accepts exactly {messages} of the shown triples in their order without a CSRF header, and returns the size', () => {
    const sent = JSON.stringify({ messages: triples });
    expect(expectFollowUpRequest(request(sent, { authorization: 'Bearer x' }), triples)).toBe(Buffer.byteLength(sent));
  });

  it('refuses another order, an extra key, another triple set, a missing or extra item key and a CSRF header', () => {
    expect(() => expectFollowUpRequest(request(JSON.stringify({ messages: [...triples].reverse() })), triples), 'reordered').toThrow();
    expect(() => expectFollowUpRequest(request(JSON.stringify({ messages: triples, version: 1 })), triples)).toThrow();
    expect(() => expectFollowUpRequest(request(JSON.stringify({ messages: [] })), triples)).toThrow();
    expect(() => expectFollowUpRequest(request(JSON.stringify({ messages: triples.map((triple) => ({ ...triple, id: 1 })) })), triples))
      .toThrow();
    expect(() => expectFollowUpRequest(request(JSON.stringify({ messages: triples.map(({ event, channel }) => ({ event, channel })) })),
      triples), 'no occurrence').toThrow();
    expect(() => expectFollowUpRequest(request(JSON.stringify({ messages: triples }), { 'X-XSRF-TOKEN': 'x' }), triples)).toThrow();
    expect(() => expectFollowUpRequest(request(null), triples)).toThrow();
  });

  it('holds the largest follow-up (200 triples) inside the 16 KiB limit', () => {
    const largest = Array.from({ length: 200 }, (_, index): MessageTriple => ({
      event: 'ORDER_DELIVERY_FAILED', channel: index % 2 === 0 ? 'EMAIL' : 'SMS', occurrence: 200 - Math.floor(index / 2),
    }));
    const text = followUpBody(largest);
    expect(Buffer.byteLength(text)).toBeLessThanOrEqual(16 * 1024);
    expect(expectFollowUpRequest(request(text), largest)).toBe(Buffer.byteLength(text));
  });
});

describe('API client', () => {
  function fakeSession(answers: APIResponse[]) {
    const call = vi.fn(async () => answers.shift() ?? fakeResponse(500, {}));
    return { session: { call } as unknown as ApiSession, call };
  }

  it('sends the read, the list and the triple body as JSON with no other header', async () => {
    const { session, call } = fakeSession([]);
    const api = messagesApi(session);
    await api.messages(idA);
    await api.affected(2);
    await api.followUp(idA, [{ occurrence: 2, channel: 'SMS', event: 'ORDER_OUT_FOR_DELIVERY' }]);
    await api.raw('POST', followUpPath(idA), 'x', { 'Content-Type': 'text/plain' }, null);
    expect(call.mock.calls).toEqual([
      ['GET', `/api/staff/orders/${idA}/customer-messages`],
      ['GET', '/api/staff/orders?messages=FAILED&page=2'],
      ['POST', `/api/staff/orders/${idA}/customer-messages/follow-up`, {
        data: '{"messages":[{"event":"ORDER_OUT_FOR_DELIVERY","channel":"SMS","occurrence":2}]}',
        headers: { 'Content-Type': 'application/json' },
      }],
      ['POST', `/api/staff/orders/${idA}/customer-messages/follow-up`,
        { data: 'x', headers: { 'Content-Type': 'text/plain' }, token: null }],
    ]);
  });

  it('acknowledges the open triples of a fresh read by default, and the given triples otherwise', async () => {
    const read = body([item(), item({ channel: 'EMAIL', status: 'SENT', reason: null, attempts: 1, updatedAt: '2026-12-10T04:00:00Z' })]);
    const { session, call } = fakeSession([fakeResponse(200, read), fakeResponse(200, body([]))]);
    await acknowledge(session, idA);
    expect(call.mock.calls[1]).toEqual(['POST', `/api/staff/orders/${idA}/customer-messages/follow-up`, {
      data: '{"messages":[{"event":"ORDER_PLACED","channel":"SMS","occurrence":1}]}', headers: { 'Content-Type': 'application/json' },
    }]);
    const explicit = fakeSession([fakeResponse(200, body([]))]);
    await acknowledge(explicit.session, idA, [{ event: 'ORDER_CONFIRMED', channel: 'EMAIL', occurrence: 1 }]);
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
