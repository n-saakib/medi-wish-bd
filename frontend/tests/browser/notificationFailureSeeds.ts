import { existsSync, renameSync } from 'node:fs';
import { checkedTarget, psql, testNotificationCaptureVariable } from './testApi';

/**
 * Ticket 52 (failed customer notifications) seed helpers for the Node integration test and the Playwright specs: the
 * jar's `capture` provider always answers `Accepted`, so a failed, uncertain or retrying delivery is a guarded SQL
 * stand-in on a row the real worker has already sent (E2E plan 4.2). Node-safe: it imports only `node:` modules and
 * `./testApi` (never Playwright or Vitest, and no `*Support.ts`), so Vitest and Playwright can both load it.
 *
 * The pure parts (`seedPlan`, `seedSql`, `isoInstant`) are unit-tested in `tests/notificationFailureSeeds.test.ts`.
 * Privacy: a Tracking Number, recipient or message text never goes into an error message built here.
 */

export const seedChannels = ['SMS', 'EMAIL'] as const;
export type SeedChannel = typeof seedChannels[number];

/**
 * The stand-in targets. `RETRYING` is `PENDING` with outcome `PROVIDER_UNAVAILABLE`, attempts 1 and a next attempt an
 * hour ahead; every other name is the stored outcome of a `FAILED` row, except `PROVIDER_UNKNOWN` and `INTERRUPTED`,
 * which are `UNKNOWN` (the Uncertain state).
 */
export const seedOutcomes = [
  'REJECTED', 'LOCAL_FAILURE', 'PROVIDER_UNAVAILABLE', 'NO_RECIPIENT', 'PROVIDER_UNKNOWN', 'INTERRUPTED', 'RETRYING',
] as const;
export type SeedOutcome = typeof seedOutcomes[number];

export type SeedOptions = {
  /** An integer 1..99; the defaults are `max-attempts` (5) for a spent `PROVIDER_UNAVAILABLE`, 1 for a retry, else unchanged. */
  attempts?: number;
  /** A UTC instant such as `2026-01-01T18:30:00Z`; the default is chosen by `seedPlan`. */
  updatedAt?: string;
};

/** The worker's `max-attempts`: a `PROVIDER_UNAVAILABLE` row that has used its retries has this many attempts. */
export const maxAttempts = 5;
/** How long a seed waits for the real worker to send the delivery first. */
export const sentDeadlineMs = 15_000;

export type SeedPlan = {
  state: 'FAILED' | 'UNKNOWN' | 'PENDING';
  outcome: Exclude<SeedOutcome, 'RETRYING'> | 'PROVIDER_UNAVAILABLE';
  /** The new attempts, or null to keep the row's. */
  attempts: number | null;
  nextAttemptSql: string;
  updatedAtSql: string;
  /** The seed needs an account Order (a guest Order has no email address to be missing). */
  accountOrderOnly: boolean;
};

const trackingNumberShape = /^MW-[0-9A-HJKMNP-TV-Z]{4}-[0-9A-HJKMNP-TV-Z]{4}$/;
const eventTypeShape = /^[A-Z][A-Z_]{2,63}$/;
const instantShape = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,6})?Z$/;

/** A strict UTC ISO instant, or a thrown error; the value is then safe inside an SQL literal. */
export function isoInstant(value: string): string {
  if (!instantShape.test(value) || Number.isNaN(Date.parse(value))) throw new Error('updatedAt must be a UTC ISO instant');
  return value;
}

function checkedAttempts(value: number): number {
  if (!Number.isInteger(value) || value < 1 || value > 99) throw new Error('attempts must be an integer from 1 to 99');
  return value;
}

/**
 * What the row becomes. Pure. Throws for an unknown outcome or channel, for `NO_RECIPIENT` on `SMS` (a missing mobile
 * number cannot happen: the Order form requires it), and for bad `attempts` or `updatedAt`.
 *
 * Default `updated_at` (Ticket 53 interplay): `REJECTED`, `NO_RECIPIENT` and `RETRYING` use `now()`; every other
 * terminal target uses `now() - 2 hours`, outside Ticket 53's exhausted window, so `NOTIFICATIONS_EXHAUSTED` never
 * fires and `/actuator/health` stays `UP` for the shared jar.
 */
export function seedPlan(channel: SeedChannel, outcome: SeedOutcome, options: SeedOptions = {}): SeedPlan {
  if (!seedChannels.includes(channel)) throw new Error('Unknown channel');
  if (!seedOutcomes.includes(outcome)) throw new Error('Unknown outcome');
  if (outcome === 'NO_RECIPIENT' && channel !== 'EMAIL') throw new Error('NO_RECIPIENT is seeded on EMAIL only');
  const attempts = options.attempts === undefined ? undefined : checkedAttempts(options.attempts);
  const alertNeutral = outcome === 'REJECTED' || outcome === 'NO_RECIPIENT' || outcome === 'RETRYING';
  const updatedAtSql = options.updatedAt === undefined
    ? alertNeutral ? 'now()' : `now() - interval '2 hours'`
    : `'${isoInstant(options.updatedAt)}'::timestamptz`;
  if (outcome === 'RETRYING') {
    return {
      state: 'PENDING', outcome: 'PROVIDER_UNAVAILABLE', attempts: attempts ?? 1,
      nextAttemptSql: `now() + interval '1 hour'`, updatedAtSql, accountOrderOnly: false,
    };
  }
  const state = outcome === 'PROVIDER_UNKNOWN' || outcome === 'INTERRUPTED' ? 'UNKNOWN' : 'FAILED';
  return {
    state, outcome, attempts: attempts ?? (outcome === 'PROVIDER_UNAVAILABLE' ? maxAttempts : null),
    nextAttemptSql: 'NULL', updatedAtSql, accountOrderOnly: outcome === 'NO_RECIPIENT',
  };
}

function checkedKey(helper: string, trackingNumber: string, eventType: string, channel: string): void {
  if (!trackingNumberShape.test(trackingNumber)) throw new Error(`${helper} accepts only a Tracking Number`);
  if (!eventTypeShape.test(eventType)) throw new Error(`${helper} accepts only an upper-case event type`);
  if (!seedChannels.includes(channel as SeedChannel)) throw new Error(`${helper} accepts only SMS or EMAIL`);
}

/** The delivery rows of one Order's event: the FROM and WHERE of an `UPDATE ... notification_deliveries d`. */
function target(schema: string, trackingNumber: string, eventType: string, channel: string): string {
  return `FROM ${schema}.outbox_events e JOIN ${schema}.orders o ON o.id = e.order_id`
    + ` WHERE d.outbox_event_id = e.id AND o.tracking_number = '${trackingNumber}' AND e.event_type = '${eventType}'`
    + ` AND d.channel = '${channel}'`;
}

/**
 * The guarded `UPDATE` of `seedDeliveryOutcome`: only a `SENT` row of exactly that Order, event and channel (and, for
 * `NO_RECIPIENT`, an account Order), with `claimed_until` cleared so `ck_notification_deliveries_shape` holds.
 */
export function seedSql(schema: string, trackingNumber: string, eventType: string, channel: SeedChannel,
  plan: SeedPlan): string {
  const sets = [`state = '${plan.state}'`, `outcome = '${plan.outcome}'`];
  if (plan.attempts !== null) sets.push(`attempts = ${plan.attempts}`);
  sets.push(`next_attempt_at = ${plan.nextAttemptSql}`, 'claimed_until = NULL', `updated_at = ${plan.updatedAtSql}`);
  const accountOnly = plan.accountOrderOnly ? ' AND o.customer_user_id IS NOT NULL' : '';
  return `UPDATE ${schema}.notification_deliveries d SET ${sets.join(', ')} ${target(schema, trackingNumber, eventType, channel)}`
    + ` AND d.state = 'SENT'${accountOnly} RETURNING json_build_object('state', d.state, 'outcome', d.outcome,`
    + ` 'attempts', d.attempts);`;
}

export type SeededDelivery = { state: string; outcome: string; attempts: number };

/** Polls the delivery's state in SQL until it is `state`; rejects at the deadline with a value-free message. */
async function awaitRowState(schema: string, trackingNumber: string, eventType: string, channel: SeedChannel,
  state: string, deadlineMs: number): Promise<void> {
  const deadline = Date.now() + deadlineMs;
  for (;;) {
    const found = psql(`SELECT d.state FROM ${schema}.notification_deliveries d JOIN ${schema}.outbox_events e`
      + ` ON e.id = d.outbox_event_id JOIN ${schema}.orders o ON o.id = e.order_id`
      + ` WHERE o.tracking_number = '${trackingNumber}' AND e.event_type = '${eventType}' AND d.channel = '${channel}';`);
    if (found === state) return;
    if (Date.now() >= deadline) throw new Error(`The ${channel} delivery was not ${state} within ${deadlineMs} ms`);
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
}

/**
 * Turns a delivery the real worker has already sent into a failed, uncertain or retrying one (E2E plan 4.2): waits up
 * to 15 s for the row to be `SENT`, then updates exactly that row `WHERE state = 'SENT'`, and fails unless exactly one
 * row changed. Returns the row's new state, outcome and attempts.
 */
export async function seedDeliveryOutcome(trackingNumber: string, eventType: string, channel: SeedChannel,
  outcome: SeedOutcome, options: SeedOptions = {}): Promise<SeededDelivery> {
  const schema = checkedTarget('seedDeliveryOutcome');
  checkedKey('seedDeliveryOutcome', trackingNumber, eventType, channel);
  const plan = seedPlan(channel, outcome, options);
  await awaitRowState(schema, trackingNumber, eventType, channel, 'SENT', sentDeadlineMs);
  const rows = psql(seedSql(schema, trackingNumber, eventType, channel, plan)).split(/\r?\n/).filter((line) => line !== '');
  if (rows.length !== 1) {
    throw new Error(`seedDeliveryOutcome changed ${rows.length} rows instead of one`
      + (plan.accountOrderOnly ? ' (NO_RECIPIENT needs an account Order)' : ''));
  }
  return JSON.parse(rows[0]) as SeededDelivery;
}

/** Stands in for a late `Accepted` (IT-26-05f): an `UNKNOWN` delivery becomes `SENT`; exactly one row or an error. */
export function markDeliverySent(trackingNumber: string, eventType: string, channel: SeedChannel): void {
  const schema = checkedTarget('markDeliverySent');
  checkedKey('markDeliverySent', trackingNumber, eventType, channel);
  const rows = psql(`UPDATE ${schema}.notification_deliveries d SET state = 'SENT', outcome = NULL,`
    + ` next_attempt_at = NULL, claimed_until = NULL, updated_at = now()`
    + ` ${target(schema, trackingNumber, eventType, channel)} AND d.state = 'UNKNOWN' RETURNING d.id;`)
    .split(/\r?\n/).filter((line) => line !== '');
  if (rows.length !== 1) throw new Error(`markDeliverySent changed ${rows.length} rows instead of one`);
}

/** One delivery row as stored; timestamps are the database's text, so microseconds compare exactly. */
export type DeliveryRowFingerprint = {
  eventType: string; channel: SeedChannel; dedupeKey: string; state: string; attempts: number; outcome: string | null;
  nextAttemptAt: string | null; claimedUntil: string | null; updatedAt: string;
  followedUpAt?: string | null; followedUpBy?: string | null;
};

/**
 * Every delivery row of the Order, oldest event first and SMS before EMAIL: state, attempts, outcome,
 * `next_attempt_at`, `claimed_until`, `updated_at` and `dedupe_key`; with `withFollowUp` also the follow-up columns
 * (they exist once the `052-notification-follow-up` changeset has run; the time is a UTC ISO instant, the actor the stored user id). Equal before and after means "no write".
 */
export function deliveryRowFingerprint(trackingNumber: string, options: { withFollowUp?: boolean } = {}):
  DeliveryRowFingerprint[] {
  const schema = checkedTarget('deliveryRowFingerprint');
  if (!trackingNumberShape.test(trackingNumber)) throw new Error('deliveryRowFingerprint accepts only a Tracking Number');
  const followUp = options.withFollowUp
    ? `, 'followedUpAt', to_char(d.followed_up_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"'),`
      + ` 'followedUpBy', d.followed_up_by::text` : '';
  const output = psql(`SELECT coalesce(json_agg(json_build_object('eventType', e.event_type, 'channel', d.channel,`
    + ` 'dedupeKey', d.dedupe_key, 'state', d.state, 'attempts', d.attempts, 'outcome', d.outcome,`
    + ` 'nextAttemptAt', d.next_attempt_at::text, 'claimedUntil', d.claimed_until::text,`
    + ` 'updatedAt', d.updated_at::text${followUp}) ORDER BY e.created_at, e.event_type, d.channel DESC), '[]'::json)`
    + ` FROM ${schema}.notification_deliveries d JOIN ${schema}.outbox_events e ON e.id = d.outbox_event_id`
    + ` JOIN ${schema}.orders o ON o.id = e.order_id WHERE o.tracking_number = '${trackingNumber}';`);
  return JSON.parse(output) as DeliveryRowFingerprint[];
}

/** Renames `from` to `to`, retrying for up to `deadlineMs` (Windows keeps a directory busy while it is scanned). */
export async function renameWithRetry(from: string, to: string, deadlineMs = 5_000): Promise<void> {
  const deadline = Date.now() + deadlineMs;
  for (;;) {
    try {
      renameSync(from, to);
      return;
    } catch (reason) {
      if (Date.now() >= deadline) throw reason;
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
  }
}

/**
 * Runs `work` while the `capture` provider's directory is missing (the adapter then answers `Unavailable`): the
 * directory is renamed aside, then restored in `finally` whatever `work` does. Safe only with `workers: 1`, because
 * every test of the run shares one capture directory.
 */
export async function withCaptureUnavailable<T>(work: () => Promise<T>): Promise<T> {
  const directory = process.env[testNotificationCaptureVariable] ?? '';
  if (directory === '') throw new Error('withCaptureUnavailable needs the capture directory set by the test API setup');
  const aside = `${directory}.aside`;
  if (existsSync(aside)) throw new Error('withCaptureUnavailable found a capture directory already set aside');
  await renameWithRetry(directory, aside);
  try {
    return await work();
  } finally {
    await renameWithRetry(aside, directory);
  }
}
