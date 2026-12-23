import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type { APIResponse, Request } from '@playwright/test';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  deliveryCountSql, deliveryRowFingerprint, markDeliverySent, occurrenceFor, seedAllDeliveryOutcomes,
  seedAllPlan, seedAllSql, seedDeliveryOutcome, seedPlan, seedSql, withCaptureUnavailable,
} from './browser/notificationFailureSeeds';
import {
  expectFollowUpRequest, expectMessageResponse, expectMessageStatus, forbiddenMessageText, isAffectedListRequest,
  isFollowUpRequest, isMessageStatusRequest, looseText, microsecondInstant, rowStart, type MessageItem,
  type MessageTriple,
} from './browser/notificationFailuresSupport';
import {
  awaitDeliveryState, captureDirectoryFiles, capturedMessages, notificationRowCounts, notificationStatus,
  notificationStatusBody, notificationStatusRoute, parseCapturedMessage,
} from './browser/notificationStatus';
import { apiUrl, testNotificationCaptureVariable, testSchemaVariable } from './browser/testApi';

// Unit tests of the notification browser helpers (delivery seeds, customer messages, delivery status and capture): a
// seed that touched a row that was not SENT, a projection that let a recipient or an outcome through or a reader that
// let SQL through a literal would let a real defect pass the specs. Each helper has its own top-level describe, so it
// can be deleted together with the helper.

vi.mock('node:child_process', () => ({ execFileSync: vi.fn(), spawn: vi.fn() }));

const schema = 'mw_browser_0123456789ab';
const tracking = 'MW-7K3Q-92XD';
const psql = vi.mocked(execFileSync);

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.resetAllMocks();
});

describe('notificationFailureSeeds', () => {
  const inputs = () => psql.mock.calls.map(([, , options]) => (options as { input: string }).input);

  beforeEach(() => {
    vi.stubEnv('TEST_DB_HOST', '127.0.0.1');
    vi.stubEnv('TEST_DB_PORT', '55433');
    vi.stubEnv(testSchemaVariable, schema);
  });

  describe('seedPlan', () => {
    it('refuses SQL in updatedAt', () => {
      expect(() => seedPlan('SMS', 'REJECTED', { updatedAt: `2026-01-01T00:00:00Z'; DROP TABLE x; --` })).toThrow('UTC ISO instant');
    });
  });

  describe('seedSql', () => {
    it('updates only a SENT row of that Order, event and channel, clears the claim and returns it', () => {
      const sql = seedSql(schema, tracking, 'ORDER_PLACED', 'SMS', seedPlan('SMS', 'REJECTED'));
      expect(sql).toContain(`UPDATE ${schema}.notification_deliveries d SET state = 'FAILED', outcome = 'REJECTED',`
        + ` next_attempt_at = NULL, claimed_until = NULL, updated_at = now()`);
      expect(sql).toContain(`o.tracking_number = '${tracking}' AND e.event_type = 'ORDER_PLACED' AND d.channel = 'SMS'`);
      expect(sql).toContain(`AND d.state = 'SENT'`);
      expect(sql).not.toContain('customer_user_id');
      expect(sql).not.toContain('attempts =');
      expect(sql).toContain('RETURNING');

      // A repeated type: only the ranked event of the given occurrence, by created_at then id.
      const ranked = seedSql(schema, tracking, 'ORDER_OUT_FOR_DELIVERY', 'SMS', seedPlan('SMS', 'REJECTED'), 3);
      expect(ranked).toContain(`AND e.id = (SELECT r.id FROM ${schema}.outbox_events r WHERE r.order_id = o.id`
        + ` AND r.event_type = 'ORDER_OUT_FOR_DELIVERY' ORDER BY r.created_at, r.id OFFSET 2 LIMIT 1)`);
      expect(ranked).toContain(`AND d.state = 'SENT'`);
      expect(seedSql(schema, tracking, 'ORDER_PLACED', 'SMS', seedPlan('SMS', 'REJECTED'))).not.toContain('OFFSET');
      expect(() => seedSql(schema, tracking, 'ORDER_OUT_FOR_DELIVERY', 'SMS', seedPlan('SMS', 'REJECTED'), 0)).toThrow('occurrence');
    });
  });

  describe('seedDeliveryOutcome', () => {
    it('refuses an unnumbered seed of a type the Order holds twice, before waiting or updating', async () => {
      psql.mockReturnValueOnce('2\n');
      await expect(seedDeliveryOutcome(tracking, 'ORDER_OUT_FOR_DELIVERY', 'SMS', 'REJECTED')).rejects.toThrow('pass options.occurrence');
      expect(psql).toHaveBeenCalledTimes(1);

      // An occurrence is optional for a type the Order holds at most once.
      expect(occurrenceFor(0)).toBeUndefined();
      expect(occurrenceFor(1)).toBeUndefined();
      expect(occurrenceFor(2, 2)).toBe(2);
      expect(occurrenceFor(1, 1)).toBe(1);
      expect(() => occurrenceFor(2)).toThrow('pass options.occurrence');
      expect(() => occurrenceFor(2, 0)).toThrow('occurrence must be');
    });

    it('fails when the update changes no row (a guest NO_RECIPIENT) and names the account-Order rule', async () => {
      psql.mockReturnValueOnce('1\n').mockReturnValueOnce('SENT\n').mockReturnValueOnce('');
      await expect(seedDeliveryOutcome(tracking, 'ORDER_PLACED', 'EMAIL', 'NO_RECIPIENT'))
        .rejects.toThrow('0 rows instead of one (NO_RECIPIENT needs an account Order)');

      psql.mockReturnValueOnce('1\n').mockReturnValueOnce('SENT\n').mockReturnValueOnce('{"state":"FAILED"}\n{"state":"FAILED"}\n');
      await expect(seedDeliveryOutcome(tracking, 'ORDER_PLACED', 'SMS', 'REJECTED')).rejects.toThrow('2 rows instead of one');
    });

    it.each([
      ['SQL in the Tracking Number', `MW-7K3Q-92XD' OR '1'='1`, 'ORDER_PLACED'],
      ['SQL in the event type', tracking, `ORDER_PLACED' OR '1'='1`],
    ])('refuses %s before any SQL', async (_, trackingNumber, eventType) => {
      await expect(seedDeliveryOutcome(trackingNumber, eventType, 'SMS', 'REJECTED')).rejects.toThrow('accepts only');
      expect(psql).not.toHaveBeenCalled();
    });
  });

  describe('markDeliverySent', () => {
    it('fails unless one row changed, and refuses a bad key before any SQL', () => {
      // Exactly one UNKNOWN row becomes SENT with no outcome.
      psql.mockReturnValueOnce('1\n').mockReturnValue('7b0f6a52-0000-4000-8000-000000000001\n');
      markDeliverySent(tracking, 'ORDER_PLACED', 'SMS');
      expect(inputs()[1]).toContain(`SET state = 'SENT', outcome = NULL, next_attempt_at = NULL, claimed_until = NULL,`);
      expect(inputs()[1]).toContain(`AND d.state = 'UNKNOWN' RETURNING`);
      psql.mockReset();

      psql.mockReturnValueOnce('1\n').mockReturnValue('');
      expect(() => markDeliverySent(tracking, 'ORDER_PLACED', 'SMS')).toThrow('0 rows instead of one');
      psql.mockClear();
      expect(() => markDeliverySent('nope', 'ORDER_PLACED', 'SMS')).toThrow('accepts only a Tracking Number');
      expect(psql).not.toHaveBeenCalled();
    });
  });

  describe('deliveryRowFingerprint', () => {
    it('reads every delivery of the Order, SMS before EMAIL, without the follow-up columns by default', () => {
      psql.mockReturnValue('[{"eventType":"ORDER_PLACED","channel":"SMS"}]\n');
      expect(deliveryRowFingerprint(tracking)).toEqual([{ eventType: 'ORDER_PLACED', channel: 'SMS' }]);
      const sql = inputs()[0];
      expect(sql).toContain(`o.tracking_number = '${tracking}'`);
      for (const column of ['dedupe_key', 'state', 'attempts', 'outcome', 'next_attempt_at', 'claimed_until', 'updated_at']) {
        expect(sql, column).toContain(`d.${column}`);
      }
      expect(sql).toContain('ORDER BY e.created_at, e.event_type, d.channel DESC');
      expect(sql).not.toContain('followed_up');

      // The follow-up columns only on request.
      psql.mockClear();
      psql.mockReturnValue('[]');
      deliveryRowFingerprint(tracking, { withFollowUp: true });
      expect(inputs()[0]).toContain(`to_char(d.followed_up_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"')`);
      expect(inputs()[0]).toContain('d.followed_up_by::text');
      psql.mockClear();
      expect(() => deliveryRowFingerprint(`${tracking}'`)).toThrow('accepts only a Tracking Number');
      expect(psql).not.toHaveBeenCalled();
    });
  });

  describe('withCaptureUnavailable', () => {
    let root: string;
    let directory: string;

    beforeEach(() => {
      root = mkdtempSync(path.join(tmpdir(), 'mw-capture-'));
      directory = path.join(root, 'capture');
      mkdirSync(directory);
      writeFileSync(path.join(directory, 'kept.json'), '{}');
      vi.stubEnv(testNotificationCaptureVariable, directory);
    });

    afterEach(() => {
      rmSync(root, { recursive: true, force: true });
    });

    it('restores the directory when the work throws, and rethrows', async () => {
      // The directory is hidden while the work runs.
      const seen = await withCaptureUnavailable(async () => existsSync(directory));
      expect(seen, 'the directory is missing during the work').toBe(false);
      expect(existsSync(path.join(directory, 'kept.json')), 'restored with its files').toBe(true);
      expect(existsSync(`${directory}.aside`)).toBe(false);

      await expect(withCaptureUnavailable(async () => { throw new Error('boom'); })).rejects.toThrow('boom');
      expect(existsSync(path.join(directory, 'kept.json'))).toBe(true);
    });

    it('refuses an unset directory and a leftover aside directory without touching anything', async () => {
      mkdirSync(`${directory}.aside`);
      await expect(withCaptureUnavailable(async () => 1)).rejects.toThrow('already set aside');
      expect(existsSync(directory)).toBe(true);
      vi.stubEnv(testNotificationCaptureVariable, '');
      await expect(withCaptureUnavailable(async () => 1)).rejects.toThrow('needs the capture directory');
    });
  });

  describe('seedAllDeliveryOutcomes', () => {
    it('fails at once on more deliveries than expected, and when the update changes another count', async () => {
      psql.mockReturnValueOnce('398/398\n');
      await expect(seedAllDeliveryOutcomes(tracking, 'REJECTED', 397)).rejects.toThrow('398 deliveries instead of 397');
      psql.mockReset();
      psql.mockReturnValueOnce('397/397\n').mockReturnValueOnce('396\n');
      await expect(seedAllDeliveryOutcomes(tracking, 'REJECTED', 397)).rejects.toThrow('changed 396 rows instead of 397');

      // A Tracking Number that could change the SQL reaches no query.
      psql.mockReset();
      await expect(seedAllDeliveryOutcomes('nope', 'REJECTED', 397)).rejects.toThrow('accepts only a Tracking Number');
      expect(psql).not.toHaveBeenCalled();

      // The count query covers that Order only, and one statement changes only its SENT rows.
      expect(deliveryCountSql(schema, tracking)).toBe(`SELECT count(*) || '/' || count(*) FILTER (WHERE d.state = 'SENT')`
        + ` FROM ${schema}.notification_deliveries d JOIN ${schema}.outbox_events e ON e.id = d.outbox_event_id`
        + ` JOIN ${schema}.orders o ON o.id = e.order_id WHERE o.tracking_number = '${tracking}';`);
      const sql = seedAllSql(schema, tracking, seedAllPlan('REJECTED', 397));
      expect(sql).toMatch(/^WITH changed AS \(UPDATE /);
      expect(sql).toContain(`SET state = 'FAILED', outcome = 'REJECTED', next_attempt_at = NULL, claimed_until = NULL`);
      expect(sql).toContain(`o.tracking_number = '${tracking}' AND d.state = 'SENT' RETURNING 1) SELECT count(*) FROM changed;`);
      expect(sql).not.toContain('event_type');
    });
  });
});

describe('notificationFailuresSupport', () => {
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

      // One more than the largest reachable Order's items, each of them valid.
      const many = (length: number) => Array.from({ length }, (_, index) => item({
        event: index % 2 === 0 ? 'ORDER_OUT_FOR_DELIVERY' : 'ORDER_DELIVERY_FAILED', channel: index % 4 < 2 ? 'SMS' : 'EMAIL',
        occurrence: Math.floor(index / 4) + 1,
      }));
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
    it('refuses a cacheable answer, a missing request id, another status, a cookie and a non-JSON type', async () => {
      const ok = body([item()]);
      await expect(expectMessageResponse(fakeResponse(200, ok, { 'cache-control': 'private' }))).rejects.toThrow();
      await expect(expectMessageResponse(fakeResponse(200, ok, { 'x-request-id': '' }))).rejects.toThrow();
      await expect(expectMessageResponse(fakeResponse(403, ok))).rejects.toThrow();
      await expect(expectMessageResponse(fakeResponse(200, ok, { 'set-cookie': 'a=b' }))).rejects.toThrow();
      await expect(expectMessageResponse(fakeResponse(200, ok, { 'content-type': 'text/plain' }))).rejects.toThrow();
      // A bounded 200 is accepted and returns the body.
      expect((await expectMessageResponse(fakeResponse(200, body([item()])))).items).toHaveLength(1);
    });

    it('tolerates only a cleared XSRF-TOKEN cookie, the framework\'s answer to the first staff read after a refresh', async () => {
      const ok = body([item()]);
      const cleared = 'XSRF-TOKEN=; Expires=Thu, 01 Jan 1970 00:00:10 GMT; Path=/api; SameSite=Lax';
      await expect(expectMessageResponse(fakeResponse(200, ok, { 'set-cookie': cleared }))).resolves.toBeDefined();
      await expect(expectMessageResponse(fakeResponse(200, ok, { 'set-cookie': `${cleared}\nMW_REFRESH=abc; Path=/api` }))).rejects.toThrow();
      await expect(expectMessageResponse(fakeResponse(200, ok, { 'set-cookie': 'XSRF-TOKEN=abc; Path=/api' }))).rejects.toThrow();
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

      // The SMS recipient (the delivery mobile the alert shows) only when asked for it.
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
  });

  describe('copy', () => {
    it('finds a row by its leading event and channel, case-sensitively, so "Delivered" never matches "Not delivered"', () => {
      const delivered = rowStart('Delivered', 'SMS');
      expect(delivered.test('Delivered · SMS · Sent · 1 try · 2 Jan 2026, 12:30 am')).toBe(true);
      expect(delivered.test('\n Delivered ·\nSMS · Sent')).toBe(true);
      expect(delivered.test('Order placed · SMS · Not delivered · 1 try')).toBe(false);
      expect(delivered.test('Delivered · Email · Sent')).toBe(false);
      expect(rowStart('Delivery failed', 'Email').test('Delivery failed · Email · Not delivered')).toBe(true);
      expect(rowStart('a.b', 'SMS').test('axb · SMS ·')).toBe(false);

      // Straight and typographic apostrophes and quotes match, and nothing else.
      expect(looseText('“Order placed” SMS wasn\'t delivered.').test('"Order placed" SMS wasn’t delivered.')).toBe(true);
      expect(looseText('Couldn\'t save.').test('Couldn’t save.')).toBe(true);
      expect(looseText('Couldn\'t save.').test('Could not save.')).toBe(false);
      expect(looseText('Sent').test('Not Sent')).toBe(false);
      expect(looseText('Sent', false).test('Not Sent')).toBe(true);
      expect(looseText('a.b').test('axb')).toBe(false);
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

      // Exactly the shown triples without a CSRF header are accepted and give the size.
      const exact = JSON.stringify({ messages: triples });
      expect(expectFollowUpRequest(request(exact, { authorization: 'Bearer x' }), triples)).toBe(Buffer.byteLength(exact));
    });
  });
});

describe('notificationStatus', () => {
  const createdAt = '2026-12-06T09:15:30.123456Z';
  const sent = { channel: 'SMS', state: 'SENT', attempts: 1, outcome: null, nextAttemptAt: null, updatedAt: '2026-12-06T09:15:35.004211Z' };
  const pendingEmail = {
    channel: 'EMAIL', state: 'PENDING', attempts: 1, outcome: 'PROVIDER_UNAVAILABLE',
    nextAttemptAt: '2026-12-06T09:16:05.010Z', updatedAt: '2026-12-06T09:15:35.010Z',
  };
  const processed = { events: [{ type: 'ORDER_PLACED', state: 'PROCESSED', createdAt, deliveries: [sent, pendingEmail] }] };
  const queued = { events: [{ type: 'ORDER_PLACED', state: 'QUEUED', createdAt, deliveries: [] }] };

  function statusWith(deliveries: object[]) {
    return { events: [{ type: 'ORDER_PLACED', state: deliveries.length ? 'PROCESSED' : 'QUEUED', createdAt, deliveries }] };
  }

  describe('notificationStatusBody', () => {
    it('accepts the plan 3.1 examples, processed and queued', () => {
      expect(notificationStatusBody(processed)).toEqual(processed);
      expect(notificationStatusBody(queued)).toEqual(queued);
      expect(notificationStatusBody({ events: [] })).toEqual({ events: [] });
    });

    it('refuses one wrong value per check', () => {
      expect(() => notificationStatusBody(processed)).not.toThrow();
      const cases: [string, object][] = [
        ['an extra top-level key', { ...processed, trackingNumber: tracking }],
        ['no events list', { events: null }],
        ['an extra event key', { events: [{ ...queued.events[0], id: 'x' }] }],
        ['a missing event key', { events: [{ type: 'ORDER_PLACED', state: 'QUEUED', deliveries: [] }] }],
        ['an unknown event state', { events: [{ ...queued.events[0], state: 'DONE' }] }],
        ['a QUEUED event with deliveries', { events: [{ ...processed.events[0], state: 'QUEUED' }] }],
        ['a recipient in a delivery', statusWith([{ ...sent, recipient: '01712345678' }])],
        ['a dedupe key in a delivery', statusWith([{ ...sent, dedupeKey: '0123456789ABCDEFGHJK' }])],
        ['a missing delivery key', statusWith([{ channel: 'SMS', state: 'SENT', attempts: 1, outcome: null, updatedAt: sent.updatedAt }])],
        ['an unknown channel', statusWith([{ ...sent, channel: 'PUSH' }])],
        ['an unknown delivery state', statusWith([{ ...sent, state: 'DELIVERED' }])],
        ['an unknown outcome', statusWith([{ ...pendingEmail, outcome: 'RETRIES_EXHAUSTED' }])],
        ['an outcome on SENT', statusWith([{ ...sent, outcome: 'PROVIDER_UNKNOWN' }])],
        ['a negative attempt count', statusWith([{ ...sent, attempts: -1 }])],
        ['a fractional attempt count', statusWith([{ ...sent, attempts: 1.5 }])],
        ['PENDING without a next attempt', statusWith([{ ...pendingEmail, nextAttemptAt: null }])],
        ['a next attempt when not PENDING', statusWith([{ ...sent, nextAttemptAt: pendingEmail.nextAttemptAt }])],
        ['a time that is not UTC ISO-8601', statusWith([{ ...sent, updatedAt: '06/12/2026' }])],
        ['EMAIL before SMS', statusWith([pendingEmail, sent])],
        ['two SMS deliveries', statusWith([sent, sent])],
      ];
      for (const [what, wrong] of cases) expect(() => notificationStatusBody(wrong), what).toThrow();
    });

    it('never puts a value from the body into its error', () => {
      const marker = 'MW-SECR-ETXX';
      for (const body of [{ events: [{ ...queued.events[0], type: 7, state: marker }] }, statusWith([{ ...sent, state: marker }])]) {
        expect(() => notificationStatusBody(body)).toThrow(expect.objectContaining({
          message: expect.not.stringContaining(marker) as unknown as string,
        }));
      }
    });
  });

  describe('notificationStatus', () => {
    it('posts the Tracking Number in a JSON body with the Bearer token, never in the URL', async () => {
      const fetchMock = vi.fn().mockResolvedValue(new Response(JSON.stringify(queued), { status: 200 }));
      vi.stubGlobal('fetch', fetchMock);

      const answer = await notificationStatus('access-token', tracking);

      expect(answer.response.status).toBe(200);
      expect(answer.body).toEqual(queued);
      expect(answer.text).toBe(JSON.stringify(queued));
      const [url, init] = fetchMock.mock.calls[0] as [URL, RequestInit];
      expect(url.href).toBe(`${apiUrl}${notificationStatusRoute}`);
      expect(init).toEqual({
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: 'Bearer access-token' },
        body: JSON.stringify({ trackingNumber: tracking }),
      });
    });
  });

  describe('awaitDeliveryState', () => {
    beforeEach(() => {
      vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });
      vi.setSystemTime(0);
    });

    /**
     * The status route answers queued until `sentAt` (fake ms), then the SMS delivery as `sentState`; returns every read
     * with its fake time and Authorization header.
     */
    function statusUntil(sentAt: number, sentState: object = sent) {
      const reads: { at: number; authorization: string }[] = [];
      vi.stubGlobal('fetch', vi.fn((_url: URL, init: RequestInit) => {
        reads.push({ at: Date.now(), authorization: (init.headers as Record<string, string>).Authorization });
        return Promise.resolve(new Response(JSON.stringify(Date.now() >= sentAt ? statusWith([sentState]) : queued),
          { status: 200 }));
      }));
      return reads;
    }

    it('fails at the deadline, naming only the channel and the states', async () => {
      statusUntil(Number.MAX_SAFE_INTEGER);
      const pending = awaitDeliveryState(() => Promise.resolve('token'), tracking, 'SMS', 'SENT', 1_000);
      const failure = expect(pending).rejects.toThrow('The SMS delivery was absent, not SENT, after 1000 ms');
      await vi.advanceTimersByTimeAsync(1_500);
      await failure;
      expect(vi.getTimerCount()).toBe(0);
    });

    it('fails at once when the delivery ends in another terminal state', async () => {
      statusUntil(0, { ...sent, state: 'FAILED', outcome: 'REJECTED' });
      await expect(awaitDeliveryState(() => Promise.resolve('token'), tracking, 'SMS', 'SENT', 15_000))
        .rejects.toThrow('The SMS delivery ended FAILED instead of SENT');
    });

    it('fails on any answer other than 200', async () => {
      vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(
        JSON.stringify({ code: 'ACCESS_DENIED', message: 'Access is denied.', requestId: 'r1' }), { status: 403 })));
      await expect(awaitDeliveryState(() => Promise.resolve('token'), tracking, 'EMAIL', 'SENT', 15_000))
        .rejects.toThrow('The notification status answered 403');
    });

    it('counts only the named event deliveries when an event type is given', async () => {
      const placedSent = { type: 'ORDER_PLACED', state: 'PROCESSED', createdAt, deliveries: [{ ...sent, channel: 'EMAIL' }] };
      const confirmedPending = {
        type: 'ORDER_CONFIRMED', state: 'PROCESSED', createdAt,
        deliveries: [{ ...pendingEmail, nextAttemptAt: '2026-12-06T09:16:05.010Z' }],
      };
      const confirmedSent = { ...confirmedPending, deliveries: [{ ...sent, channel: 'EMAIL', updatedAt: '2026-12-06T09:20:00Z' }] };
      vi.stubGlobal('fetch', vi.fn(() => Promise.resolve(new Response(JSON.stringify({
        events: Date.now() >= 1_000 ? [placedSent, confirmedSent] : [placedSent, confirmedPending],
      }), { status: 200 }))));

      // Unfiltered, the placement email (the first EMAIL delivery) is SENT at once.
      await expect(awaitDeliveryState(() => Promise.resolve('token'), tracking, 'EMAIL', 'SENT', 15_000))
        .resolves.toEqual(placedSent.deliveries[0]);
      const pending = awaitDeliveryState(() => Promise.resolve('token'), tracking, 'EMAIL', 'SENT', 15_000, apiUrl,
        'ORDER_CONFIRMED');
      await vi.advanceTimersByTimeAsync(1_500);
      await expect(pending).resolves.toEqual(confirmedSent.deliveries[0]);
      // An event type the Order does not have is absent until the deadline.
      const absent = awaitDeliveryState(() => Promise.resolve('token'), tracking, 'EMAIL', 'SENT', 1_000, apiUrl, 'ORDER_CANCELLED');
      const failure = expect(absent).rejects.toThrow('The EMAIL delivery was absent, not SENT, after 1000 ms');
      await vi.advanceTimersByTimeAsync(1_500);
      await failure;
    });
  });

  describe('capture files', () => {
    const smsName = 'SMS-0123456789ABCDEFGHJK-3f2a7c1e-9b4d-4e8a-a1b2-c3d4e5f60718.json';
    const emailName = 'EMAIL-ABCDEFGHJK0123456789-0f2a7c1e-9b4d-4e8a-a1b2-c3d4e5f60718.json';
    const sms = { channel: 'SMS', dedupeKey: '0123456789ABCDEFGHJK', recipient: '01712345678', text: `Order ${tracking} placed.` };
    const email = { channel: 'EMAIL', dedupeKey: 'ABCDEFGHJK0123456789', recipient: 'a@example.test', subject: 'Order placed', text: 'Body' };
    let directory = '';

    beforeEach(() => { directory = mkdtempSync(path.join(tmpdir(), 'mw-capture-')); });
    afterEach(() => { rmSync(directory, { recursive: true, force: true }); });

    it('reads every file for the secret scan, a .json.tmp and any other file included, by name with raw text', () => {
      writeFileSync(path.join(directory, smsName), JSON.stringify(sms));
      writeFileSync(path.join(directory, `${smsName}.tmp`), '{"half":');
      writeFileSync(path.join(directory, 'notes.txt'), 'other');

      expect(captureDirectoryFiles(directory)).toEqual([
        { file: smsName, text: JSON.stringify(sms) },
        { file: `${smsName}.tmp`, text: '{"half":' },
        { file: 'notes.txt', text: 'other' },
      ]);

      // The message reader lists only the complete *.json files, by name.
      writeFileSync(path.join(directory, emailName), JSON.stringify(email));
      expect(capturedMessages(directory)).toEqual([
        { file: emailName, text: JSON.stringify(email) },
        { file: smsName, text: JSON.stringify(sms) },
      ]);
    });

    it('parses the frozen SMS and email formats, with a UUID in either case', () => {
      expect(parseCapturedMessage({ file: smsName, text: JSON.stringify(sms) })).toEqual(sms);
      expect(parseCapturedMessage({ file: emailName, text: JSON.stringify(email) })).toEqual(email);
      const upperUuid = smsName.replace('3f2a7c1e-9b4d-4e8a-a1b2-c3d4e5f60718', '3F2A7C1E-9B4D-4E8A-A1B2-C3D4E5F60718');
      expect(parseCapturedMessage({ file: upperUuid, text: JSON.stringify(sms) })).toEqual(sms);
    });

    it('refuses a name or body that breaks the frozen format', () => {
      expect(() => parseCapturedMessage({ file: smsName, text: JSON.stringify(sms) })).not.toThrow();
      const cases: [string, string, object][] = [
        ['a name without a UUID', 'SMS-0123456789ABCDEFGHJK.json', sms],
        ['a lower-case channel', smsName.replace('SMS', 'sms'), sms],
        ['a lower-case dedupe key', smsName.replace('ABCDEFGHJK', 'abcdefghjk'), { ...sms, dedupeKey: '0123456789abcdefghjk' }],
        ['an upper-case extension', smsName.replace('.json', '.JSON'), sms],
        ['a key outside the alphabet', smsName.replace('0123456789ABCDEFGHJK', '0123456789ABCDEFGHJU'), { ...sms, dedupeKey: '0123456789ABCDEFGHJU' }],
        ['an extra key', smsName, { ...sms, password: 'x' }],
        ['a subject on an SMS', smsName, { ...sms, subject: 'x' }],
        ['no subject on an email', emailName, { ...email, subject: undefined }],
        ['a non-string value', smsName, { ...sms, recipient: 1712345678 }],
        ['another channel than the name', smsName, { ...sms, channel: 'EMAIL' }],
        ['another dedupe key than the name', smsName, { ...sms, dedupeKey: 'ABCDEFGHJK0123456789' }],
      ];
      for (const [what, file, message] of cases) {
        expect(() => parseCapturedMessage({ file, text: JSON.stringify(message) }), what).toThrow();
      }
    });

    it('refuses text that is not JSON without echoing it', () => {
      expect(() => parseCapturedMessage({ file: smsName, text: `${tracking} not json` }))
        .toThrow(expect.objectContaining({ message: 'A capture file is not JSON' }));
    });
  });

  describe('notificationRowCounts', () => {
    beforeEach(() => {
      vi.stubEnv('TEST_DB_HOST', '127.0.0.1');
      vi.stubEnv('TEST_DB_PORT', '55433');
      vi.stubEnv(testSchemaVariable, schema);
    });

    it("counts the outbox rows and deliveries of that one Order in the run's schema", () => {
      psql.mockReturnValue('{"outbox" : 1, "deliveries" : 2}\n');

      expect(notificationRowCounts(tracking)).toEqual({ outbox: 1, deliveries: 2 });
      const events = `${schema}.outbox_events e WHERE e.order_id = (SELECT id FROM ${schema}.orders`
        + ` WHERE tracking_number = '${tracking}')`;
      expect(psql.mock.calls.map(([, , options]) => (options as { input: string }).input)).toEqual([
        `SELECT json_build_object('outbox', (SELECT count(*) FROM ${events}), 'deliveries', (SELECT count(*) FROM`
        + ` ${schema}.notification_deliveries d WHERE d.outbox_event_id IN (SELECT e.id FROM ${events})));`,
      ]);
    });

    it('refuses a lower-case Tracking Number without calling psql', () => {
      for (const [what, trackingNumber] of [
        ['lower case', 'mw-7k3q-92xd'],
        ['SQL after a Tracking Number', "MW-7K3Q-92XD'; DROP TABLE orders; --"],
      ]) {
        expect(() => notificationRowCounts(trackingNumber), what).toThrow('accepts only a Tracking Number');
      }
      expect(psql).not.toHaveBeenCalled();
    });
  });
});
