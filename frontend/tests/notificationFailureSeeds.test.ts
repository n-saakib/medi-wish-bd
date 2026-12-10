import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  deliveryRowFingerprint, isoInstant, markDeliverySent, seedDeliveryOutcome, seedOutcomes, seedPlan, seedSql,
  withCaptureUnavailable,
} from './browser/notificationFailureSeeds';
import { testNotificationCaptureVariable, testSchemaVariable } from './browser/testApi';

vi.mock('node:child_process', () => ({ execFileSync: vi.fn(), spawn: vi.fn() }));

// The Ticket 52 browser specs trust these seeds to stand in for provider outcomes the jar cannot produce: a seed that
// touched a row that was not `SENT`, wrote a shape the database refuses, put an alert-raising row inside Ticket 53's
// window or let SQL through a literal would make the fixtures lie.

const schema = 'mw_browser_0123456789ab';
const tracking = 'MW-7K3Q-92XD';
const psql = vi.mocked(execFileSync);
const inputs = () => psql.mock.calls.map(([, , options]) => (options as { input: string }).input);

beforeEach(() => {
  vi.stubEnv('TEST_DB_HOST', '127.0.0.1');
  vi.stubEnv('TEST_DB_PORT', '55433');
  vi.stubEnv(testSchemaVariable, schema);
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.useRealTimers();
  psql.mockReset();
});

describe('seedPlan', () => {
  it('maps each allowed target to a state the shape check accepts', () => {
    expect(seedOutcomes).toEqual(['REJECTED', 'LOCAL_FAILURE', 'PROVIDER_UNAVAILABLE', 'NO_RECIPIENT', 'PROVIDER_UNKNOWN',
      'INTERRUPTED', 'RETRYING']);
    const states = Object.fromEntries(seedOutcomes.map((outcome) => {
      const plan = seedPlan('EMAIL', outcome);
      return [outcome, [plan.state, plan.outcome]];
    }));
    expect(states).toEqual({
      REJECTED: ['FAILED', 'REJECTED'], LOCAL_FAILURE: ['FAILED', 'LOCAL_FAILURE'],
      PROVIDER_UNAVAILABLE: ['FAILED', 'PROVIDER_UNAVAILABLE'], NO_RECIPIENT: ['FAILED', 'NO_RECIPIENT'],
      PROVIDER_UNKNOWN: ['UNKNOWN', 'PROVIDER_UNKNOWN'], INTERRUPTED: ['UNKNOWN', 'INTERRUPTED'],
      RETRYING: ['PENDING', 'PROVIDER_UNAVAILABLE'],
    });
  });

  it('gives FAILED and UNKNOWN no next attempt and a retry one an hour ahead', () => {
    for (const outcome of seedOutcomes.filter((name) => name !== 'RETRYING')) {
      expect(seedPlan('SMS', outcome === 'NO_RECIPIENT' ? 'REJECTED' : outcome).nextAttemptSql, outcome).toBe('NULL');
    }
    const retry = seedPlan('SMS', 'RETRYING');
    expect(retry.nextAttemptSql).toBe(`now() + interval '1 hour'`);
    expect(retry.attempts).toBe(1);
  });

  it('spends the retries of PROVIDER_UNAVAILABLE and keeps the attempts of the other targets', () => {
    expect(seedPlan('SMS', 'PROVIDER_UNAVAILABLE').attempts).toBe(5);
    expect(seedPlan('SMS', 'PROVIDER_UNAVAILABLE', { attempts: 3 }).attempts).toBe(3);
    for (const outcome of ['REJECTED', 'LOCAL_FAILURE', 'PROVIDER_UNKNOWN', 'INTERRUPTED'] as const) {
      expect(seedPlan('SMS', outcome).attempts, outcome).toBeNull();
    }
    expect(seedPlan('SMS', 'REJECTED', { attempts: 2 }).attempts).toBe(2);
  });

  it('defaults updated_at to two hours ago for every terminal target that Ticket 53 would count', () => {
    for (const outcome of ['LOCAL_FAILURE', 'PROVIDER_UNAVAILABLE', 'PROVIDER_UNKNOWN', 'INTERRUPTED'] as const) {
      expect(seedPlan('SMS', outcome).updatedAtSql, outcome).toBe(`now() - interval '2 hours'`);
    }
    for (const outcome of ['REJECTED', 'RETRYING'] as const) expect(seedPlan('SMS', outcome).updatedAtSql, outcome).toBe('now()');
    expect(seedPlan('EMAIL', 'NO_RECIPIENT').updatedAtSql).toBe('now()');
  });

  it('takes an explicit updated_at as a typed literal, for any target', () => {
    expect(seedPlan('SMS', 'REJECTED', { updatedAt: '2026-01-01T18:30:00Z' }).updatedAtSql)
      .toBe(`'2026-01-01T18:30:00Z'::timestamptz`);
    expect(seedPlan('SMS', 'LOCAL_FAILURE', { updatedAt: '2026-12-10T05:00:00.123456Z' }).updatedAtSql)
      .toBe(`'2026-12-10T05:00:00.123456Z'::timestamptz`);
  });

  it('refuses NO_RECIPIENT on SMS and marks it account-Order-only on EMAIL', () => {
    expect(() => seedPlan('SMS', 'NO_RECIPIENT')).toThrow('EMAIL only');
    expect(seedPlan('EMAIL', 'NO_RECIPIENT').accountOrderOnly).toBe(true);
    expect(seedPlan('EMAIL', 'REJECTED').accountOrderOnly).toBe(false);
  });

  it.each([
    ['an unknown outcome', 'SMS', 'DELIVERED', {}, 'Unknown outcome'],
    ['an unknown channel', 'PUSH', 'REJECTED', {}, 'Unknown channel'],
    ['zero attempts', 'SMS', 'REJECTED', { attempts: 0 }, 'attempts'],
    ['a fractional attempts', 'SMS', 'REJECTED', { attempts: 1.5 }, 'attempts'],
    ['a hundred attempts', 'SMS', 'REJECTED', { attempts: 100 }, 'attempts'],
    ['SQL in updatedAt', 'SMS', 'REJECTED', { updatedAt: `2026-01-01T00:00:00Z'; DROP TABLE x; --` }, 'UTC ISO instant'],
    ['a local-time updatedAt', 'SMS', 'REJECTED', { updatedAt: '2026-01-01T18:30:00+06:00' }, 'UTC ISO instant'],
    ['an impossible date', 'SMS', 'REJECTED', { updatedAt: '2026-13-45T18:30:00Z' }, 'UTC ISO instant'],
  ])('refuses %s', (_, channel, outcome, options, message) => {
    expect(() => seedPlan(channel as 'SMS', outcome as 'REJECTED', options)).toThrow(message);
  });

  it('checks an instant strictly', () => {
    expect(isoInstant('2026-01-01T18:30:00Z')).toBe('2026-01-01T18:30:00Z');
    expect(() => isoInstant('2026-01-01')).toThrow();
    expect(() => isoInstant('2026-01-01T18:30:00.1234567Z')).toThrow();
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
  });

  it('sets attempts when the plan has them and requires an account Order for NO_RECIPIENT', () => {
    const spent = seedSql(schema, tracking, 'ORDER_PLACED', 'SMS', seedPlan('SMS', 'PROVIDER_UNAVAILABLE'));
    expect(spent).toContain(`outcome = 'PROVIDER_UNAVAILABLE', attempts = 5, next_attempt_at = NULL`);
    const none = seedSql(schema, tracking, 'ORDER_PLACED', 'EMAIL', seedPlan('EMAIL', 'NO_RECIPIENT'));
    expect(none).toContain(`AND d.state = 'SENT' AND o.customer_user_id IS NOT NULL`);
    const retry = seedSql(schema, tracking, 'ORDER_PLACED', 'SMS', seedPlan('SMS', 'RETRYING'));
    expect(retry).toContain(`state = 'PENDING', outcome = 'PROVIDER_UNAVAILABLE', attempts = 1,`
      + ` next_attempt_at = now() + interval '1 hour', claimed_until = NULL`);
  });
});

describe('seedDeliveryOutcome', () => {
  it('waits for SENT, then updates one row and returns it', async () => {
    psql.mockReturnValueOnce('PENDING\n').mockReturnValueOnce('SENT\n')
      .mockReturnValueOnce('{"state" : "FAILED", "outcome" : "REJECTED", "attempts" : 1}\n');
    const seeded = await seedDeliveryOutcome(tracking, 'ORDER_PLACED', 'SMS', 'REJECTED');
    expect(seeded).toEqual({ state: 'FAILED', outcome: 'REJECTED', attempts: 1 });
    const [first, second, third] = inputs();
    expect(first).toContain(`SELECT d.state FROM ${schema}.notification_deliveries d JOIN ${schema}.outbox_events e`
      + ` ON e.id = d.outbox_event_id JOIN ${schema}.orders o ON o.id = e.order_id`);
    expect(first).toContain(`WHERE o.tracking_number = '${tracking}' AND e.event_type = 'ORDER_PLACED'`
      + ` AND d.channel = 'SMS';`);
    expect(second).toBe(first);
    expect(third).toMatch(/^UPDATE /);
  });

  it('fails when the update changes no row (a guest NO_RECIPIENT) and names the account-Order rule', async () => {
    psql.mockReturnValueOnce('SENT\n').mockReturnValueOnce('');
    await expect(seedDeliveryOutcome(tracking, 'ORDER_PLACED', 'EMAIL', 'NO_RECIPIENT'))
      .rejects.toThrow('0 rows instead of one (NO_RECIPIENT needs an account Order)');
  });

  it('fails when the update changes more than one row', async () => {
    psql.mockReturnValueOnce('SENT\n').mockReturnValueOnce('{"state":"FAILED"}\n{"state":"FAILED"}\n');
    await expect(seedDeliveryOutcome(tracking, 'ORDER_PLACED', 'SMS', 'REJECTED')).rejects.toThrow('2 rows instead of one');
  });

  it('gives up with a value-free message when the delivery never reaches SENT', async () => {
    vi.useFakeTimers();
    psql.mockReturnValue('PENDING\n');
    const outcome = seedDeliveryOutcome(tracking, 'ORDER_PLACED', 'SMS', 'REJECTED').catch((reason: Error) => reason);
    await vi.advanceTimersByTimeAsync(16_000);
    const error = await outcome;
    expect(error).toBeInstanceOf(Error);
    expect((error as Error).message).toBe('The SMS delivery was not SENT within 15000 ms');
    expect((error as Error).message).not.toContain(tracking);
  });

  it.each([
    ['a lower-case Tracking Number', 'mw-7k3q-92xd', 'ORDER_PLACED', 'SMS'],
    ['SQL in the Tracking Number', `MW-7K3Q-92XD' OR '1'='1`, 'ORDER_PLACED', 'SMS'],
    ['SQL in the event type', tracking, `ORDER_PLACED' OR '1'='1`, 'SMS'],
    ['a lower-case event type', tracking, 'order_placed', 'SMS'],
    ['an unknown channel', tracking, 'ORDER_PLACED', 'PUSH'],
  ])('refuses %s before any SQL', async (_, trackingNumber, eventType, channel) => {
    await expect(seedDeliveryOutcome(trackingNumber, eventType, channel as 'SMS', 'REJECTED')).rejects.toThrow('accepts only');
    expect(psql).not.toHaveBeenCalled();
  });

  it('refuses a missing run schema and an SMS NO_RECIPIENT before any SQL', async () => {
    await expect(seedDeliveryOutcome(tracking, 'ORDER_PLACED', 'SMS', 'NO_RECIPIENT')).rejects.toThrow('EMAIL only');
    vi.stubEnv(testSchemaVariable, 'public');
    await expect(seedDeliveryOutcome(tracking, 'ORDER_PLACED', 'SMS', 'REJECTED')).rejects.toThrow('needs the schema');
    expect(psql).not.toHaveBeenCalled();
  });
});

describe('markDeliverySent', () => {
  it('turns exactly one UNKNOWN row into SENT with no outcome', () => {
    psql.mockReturnValue('7b0f6a52-0000-4000-8000-000000000001\n');
    markDeliverySent(tracking, 'ORDER_PLACED', 'SMS');
    expect(inputs()[0]).toContain(`SET state = 'SENT', outcome = NULL, next_attempt_at = NULL, claimed_until = NULL,`);
    expect(inputs()[0]).toContain(`AND d.state = 'UNKNOWN' RETURNING`);
  });

  it('fails unless one row changed, and refuses a bad key before any SQL', () => {
    psql.mockReturnValue('');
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
  });

  it('adds the follow-up columns on request and refuses a bad Tracking Number', () => {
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

  it('hides the directory while the work runs and restores it with its files', async () => {
    const seen = await withCaptureUnavailable(async () => existsSync(directory));
    expect(seen, 'the directory is missing during the work').toBe(false);
    expect(existsSync(path.join(directory, 'kept.json')), 'restored with its files').toBe(true);
    expect(existsSync(`${directory}.aside`)).toBe(false);
  });

  it('restores the directory when the work throws, and rethrows', async () => {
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
