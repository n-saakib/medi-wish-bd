import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { accessTokenLifetimeMs, apiUrl, checkedTarget, psql } from './testApi';

/**
 * Ticket 26 (Order notifications) helpers for the Node integration test and the Playwright API spec: the staff status
 * read with its strict projection (plan §3.1), a poll that waits for a delivery state, the `capture` provider's files
 * (§3.4) and per-Order row counts. Fetch and `node:` modules only; it imports nothing but `./testApi`, so neither
 * Vitest nor Playwright pulls in the other's runner, and no `*Support.ts` cycle can form. Not a spec.
 *
 * Privacy: a Tracking Number, recipient or message text never goes into an error message built here.
 */

export const notificationStatusRoute = '/api/staff/orders/notification-status';

export const notificationChannels = ['SMS', 'EMAIL'] as const;
export type NotificationChannel = typeof notificationChannels[number];
export const deliveryStates = ['PENDING', 'SENDING', 'SENT', 'FAILED', 'UNKNOWN'] as const;
export type DeliveryState = typeof deliveryStates[number];
const terminalStates: readonly DeliveryState[] = ['SENT', 'FAILED', 'UNKNOWN'];
export const outcomeCodes = [
  'REJECTED', 'NO_RECIPIENT', 'LOCAL_FAILURE', 'PROVIDER_UNAVAILABLE', 'PROVIDER_UNKNOWN', 'INTERRUPTED',
] as const;
export type OutcomeCode = typeof outcomeCodes[number];

export type NotificationDelivery = {
  channel: NotificationChannel; state: DeliveryState; attempts: number; outcome: OutcomeCode | null;
  nextAttemptAt: string | null; updatedAt: string;
};
export type NotificationEvent = {
  type: string; state: 'QUEUED' | 'PROCESSED'; createdAt: string; deliveries: NotificationDelivery[];
};
export type NotificationStatus = { events: NotificationEvent[] };

/** The exact key sets of plan §3.1, sorted. */
export const statusKeys = ['events'];
export const eventKeys = ['createdAt', 'deliveries', 'state', 'type'];
export const deliveryKeys = ['attempts', 'channel', 'nextAttemptAt', 'outcome', 'state', 'updatedAt'];

const trackingNumberShape = /^MW-[0-9A-HJKMNP-TV-Z]{4}-[0-9A-HJKMNP-TV-Z]{4}$/;
const pollIntervalMs = 250;

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function requireKeys(value: unknown, keys: string[], what: string): Record<string, unknown> {
  if (!isRecord(value) || JSON.stringify(Object.keys(value).sort()) !== JSON.stringify(keys)) {
    throw new Error(`The notification status ${what} does not have exactly the keys ${keys.join(', ')}`);
  }
  return value;
}

function isInstant(value: unknown): value is string {
  return typeof value === 'string' && /Z$/.test(value) && !Number.isNaN(Date.parse(value));
}

function delivery(value: unknown): NotificationDelivery {
  const item = requireKeys(value, deliveryKeys, 'delivery');
  const valid = notificationChannels.includes(item.channel as NotificationChannel)
    && deliveryStates.includes(item.state as DeliveryState)
    && Number.isInteger(item.attempts) && (item.attempts as number) >= 0
    && (item.outcome === null || outcomeCodes.includes(item.outcome as OutcomeCode))
    && (item.state === 'PENDING' ? isInstant(item.nextAttemptAt) : item.nextAttemptAt === null)
    && (item.state !== 'SENT' || item.outcome === null)
    && isInstant(item.updatedAt);
  if (!valid) throw new Error('The notification status has a delivery outside the contract');
  return item as NotificationDelivery;
}

/**
 * The status body of plan §3.1, checked strictly: exactly its keys at every level, known states and codes, ISO-8601
 * UTC instants, `nextAttemptAt` only while `PENDING`, no `outcome` once `SENT`, and `QUEUED` events without
 * deliveries. Deliveries come `SMS` then `EMAIL`. Throws a message that carries no value from the body.
 */
export function notificationStatusBody(body: unknown): NotificationStatus {
  const status = requireKeys(body, statusKeys, 'body');
  if (!Array.isArray(status.events)) throw new Error('The notification status events are not a list');
  const events = status.events.map((value): NotificationEvent => {
    const event = requireKeys(value, eventKeys, 'event');
    if (typeof event.type !== 'string' || !['QUEUED', 'PROCESSED'].includes(String(event.state))
      || !isInstant(event.createdAt) || !Array.isArray(event.deliveries)) {
      throw new Error('The notification status has an event outside the contract');
    }
    const deliveries = event.deliveries.map(delivery);
    const channels = deliveries.map((item) => item.channel);
    const ordered = notificationChannels.filter((channel) => channels.includes(channel));
    if (JSON.stringify(channels) !== JSON.stringify(ordered)) {
      throw new Error('The notification status deliveries are not one per channel, SMS first');
    }
    if (event.state === 'QUEUED' && deliveries.length > 0) throw new Error('A QUEUED event has deliveries');
    return { ...event, deliveries } as NotificationEvent;
  });
  return { events };
}

/** One answer of the status route: the raw `Response` (body already read), its text and the parsed JSON or `null`. */
export type StatusAnswer = { response: Response; text: string; body: unknown };

/**
 * `POST /api/staff/orders/notification-status` with `{ trackingNumber }` and the Bearer `token` (none when `null`).
 * The Tracking Number travels only in the body, never in the URL. An optional `signal` aborts the request and the
 * body read.
 */
export async function notificationStatus(token: string | null, trackingNumber: string, baseUrl = apiUrl,
  signal?: AbortSignal): Promise<StatusAnswer> {
  const response = await fetch(new URL(notificationStatusRoute, baseUrl), {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...(token === null ? {} : { Authorization: `Bearer ${token}` }) },
    body: JSON.stringify({ trackingNumber }),
    ...(signal ? { signal } : {}),
  });
  const text = await response.text();
  let body: unknown = null;
  try {
    body = JSON.parse(text);
  } catch {
    // Not JSON: callers see `body: null` and the raw text.
  }
  return { response, text, body };
}

/**
 * Polls the status as staff until the `channel` delivery of the Order is in `state`, and returns that delivery. Calls
 * `signIn()` (which returns a fresh access token) at the start and again whenever the token is older than half the
 * test API's 10-second lifetime, so a long wait never reads with an expired token. Fails on any non-`200` answer, on a
 * different terminal state, or at `deadlineMs`; each read is aborted at the deadline, so a stalled answer cannot
 * outlast it. With `eventType` (for example `ORDER_CONFIRMED`, Ticket 34) only that event's deliveries count; without
 * it the first `channel` delivery of any event does, which is the `ORDER_PLACED` one while it is the only event.
 */
export async function awaitDeliveryState(signIn: () => Promise<string>, trackingNumber: string,
  channel: NotificationChannel, state: DeliveryState, deadlineMs: number, baseUrl = apiUrl, eventType?: string):
  Promise<NotificationDelivery> {
  const deadline = Date.now() + deadlineMs;
  let token = await signIn();
  let issuedAt = Date.now();
  for (;;) {
    if (Date.now() - issuedAt > accessTokenLifetimeMs / 2) {
      token = await signIn();
      issuedAt = Date.now();
    }
    const signal = AbortSignal.timeout(Math.max(1, deadline - Date.now()));
    let answer: StatusAnswer;
    try {
      answer = await notificationStatus(token, trackingNumber, baseUrl, signal);
    } catch (reason) {
      if (signal.aborted) throw new Error(`The notification status did not answer within ${deadlineMs} ms`);
      throw reason;
    }
    const { response, body } = answer;
    if (response.status !== 200) throw new Error(`The notification status answered ${response.status}`);
    const current = notificationStatusBody(body).events
      .filter((event) => eventType === undefined || event.type === eventType)
      .flatMap((event) => event.deliveries)
      .find((item) => item.channel === channel);
    if (current?.state === state) return current;
    if (current && current.state !== state && terminalStates.includes(current.state)) {
      throw new Error(`The ${channel} delivery ended ${current.state} instead of ${state}`);
    }
    const remaining = deadline - Date.now();
    if (remaining <= 0) {
      throw new Error(`The ${channel} delivery was ${current?.state ?? 'absent'}, not ${state}, after ${deadlineMs} ms`);
    }
    await new Promise((resolve) => setTimeout(resolve, Math.min(pollIntervalMs, remaining)));
  }
}

/** One file of the `capture` provider, as written: its name and raw UTF-8 text. */
export type CapturedFile = { file: string; text: string };

/**
 * Every complete file in the capture `directory`, by name: only `*.json` (a `*.json.tmp` still being written is never
 * listed). The text is returned raw, so a secret scan sees exactly what was written.
 */
export function capturedMessages(directory: string): CapturedFile[] {
  return readdirSync(directory).filter((file) => file.endsWith('.json')).sort()
    .map((file) => ({ file, text: readFileSync(path.join(directory, file), 'utf8') }));
}

/**
 * Every file in the capture `directory`, by name, with its raw text: `*.json`, a `*.json.tmp` still being written and
 * anything else, so a secret scan misses nothing the provider wrote. A file renamed or removed between the listing and
 * its read (`ENOENT`, for example a `.tmp` becoming `.json`) restarts the listing, at most three times.
 */
export function captureDirectoryFiles(directory: string): CapturedFile[] {
  for (let attempt = 1; ; attempt += 1) {
    try {
      return readdirSync(directory).sort()
        .map((file) => ({ file, text: readFileSync(path.join(directory, file), 'utf8') }));
    } catch (reason) {
      if ((reason as NodeJS.ErrnoException).code !== 'ENOENT' || attempt >= 3) throw reason;
    }
  }
}

export type CapturedMessage = {
  channel: NotificationChannel; dedupeKey: string; recipient: string; subject?: string; text: string;
};

function parseJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    throw new Error('A capture file is not JSON');
  }
}

// Case-sensitive: the channel and the Crockford dedupe key are upper case; only the UUID may be either case.
const captureFileName = /^(SMS|EMAIL)-([0-9A-HJKMNP-TV-Z]{20})-[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}\.json$/;

/**
 * A capture file in the frozen format of plan §3.4: named `<CHANNEL>-<dedupeKey>-<uuid>.json`; one JSON object with
 * exactly `channel`, `dedupeKey`, `recipient` and `text` (plus `subject` for `EMAIL`), all strings, whose channel and
 * key match the name. Throws a message that carries no value from the file.
 */
export function parseCapturedMessage({ file, text }: CapturedFile): CapturedMessage {
  const name = captureFileName.exec(file);
  if (!name) throw new Error('A capture file name is not <CHANNEL>-<dedupeKey>-<uuid>.json');
  const parsed = parseJson(text);
  const keys = name[1] === 'EMAIL' ? ['channel', 'dedupeKey', 'recipient', 'subject', 'text'] : ['channel', 'dedupeKey', 'recipient', 'text'];
  if (!isRecord(parsed) || JSON.stringify(Object.keys(parsed).sort()) !== JSON.stringify(keys)
    || !keys.every((key) => typeof parsed[key] === 'string')) {
    throw new Error(`A capture file does not have exactly the string keys ${keys.join(', ')}`);
  }
  if (parsed.channel !== name[1] || parsed.dedupeKey !== name[2]) {
    throw new Error('A capture file names another channel or dedupe key than it holds');
  }
  return parsed as CapturedMessage;
}

/**
 * The outbox rows and notification deliveries of the one Order with `trackingNumber`, counted in SQL.
 * Unlike `orderTableCounts`, it counts a single Order, so deliveries the worker writes for other Orders never move it.
 */
export function notificationRowCounts(trackingNumber: string): { outbox: number; deliveries: number } {
  const schema = checkedTarget('notificationRowCounts');
  if (!trackingNumberShape.test(trackingNumber)) throw new Error('notificationRowCounts accepts only a Tracking Number');
  const events = `${schema}.outbox_events e WHERE e.order_id = (SELECT id FROM ${schema}.orders`
    + ` WHERE tracking_number = '${trackingNumber}')`;
  return JSON.parse(psql(`SELECT json_build_object('outbox', (SELECT count(*) FROM ${events}),`
    + ` 'deliveries', (SELECT count(*) FROM ${schema}.notification_deliveries d WHERE d.outbox_event_id IN`
    + ` (SELECT e.id FROM ${events})));`)) as { outbox: number; deliveries: number };
}
