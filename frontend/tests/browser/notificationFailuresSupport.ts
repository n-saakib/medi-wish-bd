import { readFileSync } from 'node:fs';
import path from 'node:path';
import {
  expect, type APIRequest, type APIRequestContext, type APIResponse, type Locator, type Page, type Request, type Response,
} from '@playwright/test';
import { createTranslator } from 'next-intl';
import { formatDateTime, type RequestMatch } from './accountRecoverySupport';
import type { ApiSession } from './apiSession';
import type { ActorKind, ApiActor as CatalogActor } from './catalogSupport';
import { syntheticRecipient, type GuestRecipient } from './checkoutSupport';
import {
  deliveryPerson, dispatchApi, expectDeliveryItemResponse, readyOrder, type DeliveryActor,
} from './dispatchSupport';
import {
  flaggedOrder, guestReviewOrder, plainOrder, reviewApi, seedReviewProducts, syntheticReason, type FixtureOrder,
  type ReviewProducts,
} from './manualReviewSupport';
import { failedOrder, outcomeApi, outOrder, type OutcomeOrder } from './deliveryOutcomeSupport';
import { awaitDeliveryState, type CapturedMessage, type NotificationChannel } from './notificationStatus';
import { seedDeliveryOutcome } from './notificationFailureSeeds';
import { orderVersion, signInFor, staffDetailResponseWhere, staffOrderRoutes, staffOrdersCopy, storedOrderOf } from './staffOrdersSupport';
import { registerThroughApi, type Customer } from './support';
import { apiUrl } from './testApi';

export {
  awaitAllDeliveriesSent, deliveryRowFingerprint, markDeliverySent, seedAllDeliveryOutcomes, seedDeliveryOutcome,
  withCaptureUnavailable,
  type DeliveryRowFingerprint, type SeedOptions, type SeedOutcome,
} from './notificationFailureSeeds';

/**
 * Ticket 52 (failed customer notifications in staff Order workflows) browser-test helpers: the route constants and
 * the contract key sets of the staff customer-messages read and follow-up (implementation plan 4.2), the test-owned
 * English copy, a strict body check, the follow-up API client, request matchers and the page object the specs share.
 * Not a spec. No helper prints a Tracking Number, id, mobile, email or message text; assertion messages name steps.
 *
 * Copy is read from `messages/en.json` (namespace `customerMessages`, typographic apostrophes) and formatted with
 * next-intl's ICU translator, so the expected sentences are the page's own; the strings are pinned in the
 * implementation plan (section 8, "Pinned UI copy"), as is the alert sentence's test id.
 *
 * Since Ticket 41 (amended 2026-12-10) an Order may hold several `ORDER_OUT_FOR_DELIVERY` and `ORDER_DELIVERY_FAILED`
 * events: every item carries `occurrence`, the follow-up names `(event, channel, occurrence)` triples, a read holds at
 * most 437 items and one follow-up at most 200 triples.
 */

// ───────────────────────────────────────────── Contract ─────────────────────────────────────────────

export const customerMessagesPath = (orderId: string) => `/api/staff/orders/${orderId}/customer-messages`;
export const followUpPath = (orderId: string) => `${customerMessagesPath(orderId)}/follow-up`;
/** The failed-messages queue query (the existing `QueuePage`, 20 per page). */
export const failedListQuery = (page = 0) => `?messages=FAILED&page=${page}`;
/** Paths that must not exist (OQ1: staff cannot resend). */
export const replayPaths = (orderId: string) => ['resend', 'retry', 'replay', 'send']
  .map((name) => `${customerMessagesPath(orderId)}/${name}`);

/**
 * The thirteen event types the follow-up accepts (Ticket 41 added three, Ticket 38 one, Ticket 39 one, Ticket 35 three,
 * Ticket 36 the last).
 */
export const messageEvents = [
  'ORDER_PLACED', 'ORDER_CONFIRMED', 'ORDER_REJECTED', 'ORDER_OUT_FOR_DELIVERY', 'ORDER_DELIVERED', 'ORDER_DELIVERY_FAILED',
  'ORDER_RETURNED', 'ORDER_CANCELLED', 'ORDER_REVISED', 'REFUND_REQUESTED', 'REFUND_APPROVED', 'REFUND_REJECTED',
  'REFUND_COMPLETED',
] as const;
export type MessageEvent = typeof messageEvents[number];
export const messageChannels = ['SMS', 'EMAIL'] as const;
export const messageStatuses = ['PENDING', 'SENT', 'FAILED', 'UNCERTAIN'] as const;
export type MessageStatus = typeof messageStatuses[number];
export const messageReasons = ['NO_CONTACT', 'REFUSED', 'RETRIES_USED', 'NOT_SENT'] as const;
export type MessageReason = typeof messageReasons[number];
/**
 * The most items one read can carry: the largest reachable Order (Order L: 200 History entries, 199 events) has
 * 2 × (1 placed + 99 out + 98 failed) + 1 confirmed = 397 (implementation plan 4.2 "Bounds"), plus 2 × 20 revisions
 * (Ticket 39 C16) = 437.
 */
export const maxMessageItems = 437;
/** The client's byte bound for one read. */
export const maxMessagesBytes = 256 * 1024;
/** The highest `occurrence` the client and the follow-up accept. */
export const maxOccurrence = 200;
/** The most triples one follow-up may name (inside the shared 16 KiB body limit). */
export const maxFollowUpMessages = 200;
/** The shared post-authorization body limit of staff commands. */
export const followUpBodyLimitBytes = 16 * 1024;

export const messageItemKeys = ['attempts', 'channel', 'event', 'followedUp', 'occurrence', 'reason', 'status', 'updatedAt'];
export const messageBodyKeys = ['items', 'totalItems'];
export const followedUpKeys = ['at', 'by'];

/** Keys no customer-messages answer may carry anywhere (no payload, recipient, state machine or user id). */
export const forbiddenMessageKeys = [
  'text', 'body', 'subject', 'recipient', 'email', 'mobile', 'dedupeKey', 'providerResponse', 'payload', 'id',
  'deliveryId', 'eventId', 'state', 'outcome', 'nextAttemptAt', 'claimedUntil', 'password', 'note',
] as const;

export type MessageItem = {
  event: string; channel: NotificationChannel | null; occurrence: number; status: MessageStatus;
  reason: MessageReason | null; attempts: number; updatedAt: string; followedUp: { by: string | null; at: string } | null;
};
export type MessageBody = { items: MessageItem[]; totalItems: number };
/** One `{event, channel, occurrence}` triple of the follow-up request. */
export type MessageTriple = { event: string; channel: NotificationChannel; occurrence: number };

/**
 * What a case expects of one item; unlisted fields are only checked against the contract. `occurrence` defaults to 1
 * (every type but Ticket 41's repeated two occurs at most once).
 */
export type ExpectedMessage = {
  event: string; channel: NotificationChannel | null; occurrence?: number; status: MessageStatus;
  reason?: MessageReason | null; attempts?: number; followedUp?: 'none' | { by: string };
};

// ───────────────────────────────────────────── Copy ─────────────────────────────────────────────

const englishMessages = JSON.parse(readFileSync(path.join(import.meta.dirname, '../../messages/en.json'), 'utf8')) as {
  customerMessages: Record<string, string | Record<string, string>>;
};
/**
 * next-intl's translator over the `customerMessages` namespace of `messages/en.json`: the page's own copy. Typed by key
 * string only (the keys are checked at run time: a missing one throws in `createTranslator`'s default `onError`).
 */
const translate = createTranslator({
  locale: 'en', messages: { customerMessages: englishMessages.customerMessages }, namespace: 'customerMessages',
  onError: (error) => { throw error; },
}) as unknown as (key: string, values?: Record<string, string | number>) => string;

export const eventLabels = Object.fromEntries(messageEvents.map((event) => [event, translate(`events.${event}`)])) as
  Record<MessageEvent, string>;
/** The label of an event type this client does not know (the read's `event` is an open string). */
export const otherEventLabel = translate('events.other');
export const channelLabels: Record<NotificationChannel, string> = { SMS: translate('channels.SMS'), EMAIL: translate('channels.EMAIL') };
export const statusLabels = Object.fromEntries(messageStatuses.map((status) => [status, translate(`status.${status}`)])) as
  Record<MessageStatus, string>;
export const reasonLabels = Object.fromEntries(messageReasons.map((reason) => [reason, translate(`reasons.${reason}`)])) as
  Record<MessageReason, string>;

const eventLabel = (event: string) => eventLabels[event as MessageEvent] ?? otherEventLabel;
const alertKind = (uncertain: boolean) => uncertain ? 'uncertain' : 'failed';

/** `staffOrders.tabs/caption/empty.MESSAGES` come from `staffOrdersSupport`; the section and alert strings are here. */
export const customerMessagesCopy = {
  tab: staffOrdersCopy.tabs.MESSAGES,
  caption: staffOrdersCopy.caption.MESSAGES,
  empty: staffOrdersCopy.empty.MESSAGES,
  section: translate('section'),
  markFollowedUp: translate('markFollowedUp'),
  saveFailed: translate('saveFailed'),
  loadFailed: translate('loadFailed'),
  loading: translate('loading'),
  retry: translate('retry'),
  /** The alert's last sentence. */
  unchanged: translate('alertMany', { count: 2, kind: 'failed', mobile: '-' }).split('. ').at(-1) as string,
  formerStaff: translate('formerStaff'),
  eventLabel,
  channelLabel: (channel: NotificationChannel) => channelLabels[channel],
  tries: (attempts: number) => translate('attempts', { count: attempts }),
  /** One open message: “Order placed” SMS wasn’t delivered. Call the customer on 017… to follow up. … */
  singleAlert: (event: string, channel: NotificationChannel, mobile: string, status: 'FAILED' | 'UNCERTAIN' = 'FAILED') =>
    translate('alertSingle', { event: eventLabel(event), channel: channelLabels[channel], kind: alertKind(status === 'UNCERTAIN'), mobile }),
  /** Several open messages (`count` counts open items, so two failed Out-for-delivery SMS count 2). */
  pluralAlert: (count: number, mobile: string, uncertainOnly = false) =>
    translate('alertMany', { count, kind: alertKind(uncertainOnly), mobile }),
  followedUp: (by: string | null, time: string) => translate('followedUp', { by: by ?? translate('formerStaff'), time }),
  /** The time column for an item, as Ticket 37's History formats it (Asia/Dhaka). */
  time: (instant: string) => formatDateTime(instant),
} as const;

/** An anchored pattern for `text` that accepts straight or typographic apostrophes and quotes. */
export function looseText(text: string, anchored = true): RegExp {
  const escaped = text.replace(/[.*+?^$()|[\]\\{}]/g, '\\$&').replace(/[’']/g, '[\'’]').replace(/[“”"]/g, '["“”]');
  return new RegExp(anchored ? `^${escaped}$` : escaped);
}

/**
 * A case-sensitive pattern for a row that starts `{event label} · {channel label} ·`, with any whitespace. Pure.
 */
export function rowStart(eventLabel: string, channelLabel: string): RegExp {
  const escape = (text: string) => text.replace(/[.*+?^$()|[\]\\{}]/g, '\\$&');
  return new RegExp(`^\\s*${escape(eventLabel)}\\s*·\\s*${escape(channelLabel)}\\s*·`);
}

/** Text with whitespace collapsed and `·`/`•` separators turned into single spaces, for row comparisons. */
export function plainRowText(text: string): string {
  return text.replace(/\s*[·•]\s*/g, ' ').replace(/\s+/g, ' ').trim();
}

/** The parts of an item's row in display order (`event · channel · status · reason · attempts · time`). */
export function rowParts(item: Pick<MessageItem, 'event' | 'channel' | 'status' | 'reason' | 'attempts' | 'updatedAt'>):
  string[] {
  return [
    customerMessagesCopy.eventLabel(item.event), ...(item.channel === null ? [] : [channelLabels[item.channel]]),
    statusLabels[item.status], ...(item.reason === null ? [] : [reasonLabels[item.reason]]),
    ...(item.attempts > 0 ? [customerMessagesCopy.tries(item.attempts)] : []), customerMessagesCopy.time(item.updatedAt),
  ];
}

// ───────────────────────────────────────────── Body checks ─────────────────────────────────────────────

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function keysDeep(value: unknown): string[] {
  if (Array.isArray(value)) return value.flatMap(keysDeep);
  if (!isRecord(value)) return [];
  return Object.entries(value).flatMap(([key, child]) => [key, ...keysDeep(child)]);
}

function expectInstant(value: unknown, what: string): void {
  expect(typeof value === 'string' && value.length <= 40 && /Z$/.test(value) && !Number.isNaN(Date.parse(value)),
    `${what} is a UTC instant`).toBe(true);
}

/**
 * A UTC instant with its fraction padded to six digits (`…05:00:00Z` → `…05:00:00.000000Z`, `.1Z` → `.100000Z`), so the
 * database's `to_char(… 'US')` text and the API's ISO text (which drops trailing zeros) compare exactly. Pure; throws
 * for anything but a `Z` instant with at most microseconds.
 */
export function microsecondInstant(value: string): string {
  const match = /^(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2})(?:\.(\d{1,6}))?Z$/.exec(value);
  if (match === null) throw new Error('Not a UTC instant with at most microseconds');
  return `${match[1]}.${(match[2] ?? '').padEnd(6, '0')}Z`;
}

/**
 * The `event/channel#occurrence` key of an item, triple or expectation, for set comparisons (`-` for a queued event's
 * null channel; occurrence 1 when an expectation leaves it out).
 */
export const messageKey = (item: { event: string; channel: string | null; occurrence?: number }) =>
  `${item.event}/${item.channel ?? '-'}#${item.occurrence ?? 1}`;

/** `FAILED` or `UNCERTAIN` and not followed up: what the alert and the Failed messages tab count. */
export const isOpenMessage = (item: MessageItem) => (item.status === 'FAILED' || item.status === 'UNCERTAIN')
  && item.followedUp === null;

/** The triple of an item (it must have a channel). */
export const tripleOf = (item: MessageItem): MessageTriple =>
  ({ event: item.event, channel: item.channel as NotificationChannel, occurrence: item.occurrence });

/**
 * What one **Mark followed up** sends (implementation plan D14): the `{event, channel, occurrence}` of the first
 * `maxFollowUpMessages` open items of a known event type, in the order received (the server's display order, never
 * re-sorted). An open item of an unknown type stays open and is never sent. Pure.
 */
export function openTriples(items: MessageItem[]): MessageTriple[] {
  return items.filter((item) => isOpenMessage(item) && item.channel !== null
    && (messageEvents as readonly string[]).includes(item.event)).slice(0, maxFollowUpMessages).map(tripleOf);
}

/**
 * Asserts a customer-messages body of implementation plan 4.2 and returns it typed: exactly `items` and `totalItems`
 * (`totalItems === items.length ≤ 437`), each item exactly `event`, `channel`, `occurrence`, `status`, `reason`,
 * `attempts`, `updatedAt`, `followedUp`; `occurrence` an integer 1–200 and `(event, channel, occurrence)` unique; known
 * enums, a reason only on `FAILED`, a null channel only for a queued event (`PENDING`, 0 attempts), UTC instants newest
 * first, `followedUp` null or exactly `{by, at}`, and none of `forbiddenMessageKeys` anywhere. With `expected`, the
 * items are exactly those triples (order does not matter) with the given fields. Pure.
 */
export function expectMessageStatus(body: unknown, expected?: ExpectedMessage[]): MessageBody {
  expect(isRecord(body), 'the body is a JSON object').toBe(true);
  expect(Object.keys(body as object).sort(), 'body keys').toEqual(messageBodyKeys);
  const view = body as MessageBody;
  expect(Array.isArray(view.items), 'items is an array').toBe(true);
  expect(view.totalItems, 'totalItems equals the item count').toBe(view.items.length);
  expect(view.items.length, 'at most the largest reachable Order\'s items').toBeLessThanOrEqual(maxMessageItems);
  for (const [index, item] of view.items.entries()) {
    const what = `item ${index}`;
    expect(isRecord(item), `${what} is an object`).toBe(true);
    expect(Object.keys(item).sort(), `${what} keys`).toEqual(messageItemKeys);
    expect(typeof item.event === 'string' && item.event.length > 0, `${what} event is a non-empty string`).toBe(true);
    expect(item.channel === null || messageChannels.includes(item.channel), `${what} channel`).toBe(true);
    expect(Number.isInteger(item.occurrence) && item.occurrence >= 1 && item.occurrence <= maxOccurrence,
      `${what} occurrence is an integer from 1 to ${maxOccurrence}`).toBe(true);
    expect(messageStatuses.includes(item.status), `${what} status`).toBe(true);
    expect(item.reason === null || messageReasons.includes(item.reason), `${what} reason`).toBe(true);
    expect((item.reason === null) || item.status === 'FAILED', `${what} has a reason only when Not delivered`).toBe(true);
    expect(Number.isInteger(item.attempts) && item.attempts >= 0, `${what} attempts`).toBe(true);
    if (item.channel === null) {
      expect([item.status, item.attempts], `${what} without a channel is a queued event`).toEqual(['PENDING', 0]);
    }
    expectInstant(item.updatedAt, `${what} updatedAt`);
    if (item.followedUp !== null) {
      expect(isRecord(item.followedUp), `${what} followedUp is an object`).toBe(true);
      expect(Object.keys(item.followedUp).sort(), `${what} followedUp keys`).toEqual(followedUpKeys);
      expect(item.followedUp.by === null || typeof item.followedUp.by === 'string', `${what} followedUp.by`).toBe(true);
      expectInstant(item.followedUp.at, `${what} followedUp.at`);
    }
    if (index > 0) {
      expect(Date.parse(view.items[index - 1].updatedAt) >= Date.parse(item.updatedAt),
        `${what} updatedAt follows item ${index - 1} (newest first)`).toBe(true);
    }
  }
  expect(new Set(view.items.map(messageKey)).size, '(event, channel, occurrence) is unique').toBe(view.items.length);
  const found = keysDeep(body).filter((key) => (forbiddenMessageKeys as readonly string[]).includes(key));
  expect(found, 'no payload, recipient, state-machine or id field').toEqual([]);
  if (expected !== undefined) {
    expect(view.items.map(messageKey).sort(), 'the items are exactly the expected triples')
      .toEqual(expected.map(messageKey).sort());
    for (const want of expected) {
      const key = messageKey(want);
      const item = view.items.find((candidate) => messageKey(candidate) === key)!;
      expect(item.status, `${key} status`).toBe(want.status);
      if (want.reason !== undefined) expect(item.reason, `${key} reason`).toBe(want.reason);
      if (want.attempts !== undefined) expect(item.attempts, `${key} attempts`).toBe(want.attempts);
      if (want.followedUp === 'none') expect(item.followedUp, `${key} is not followed up`).toBeNull();
      else if (want.followedUp !== undefined) {
        expect(item.followedUp?.by, `${key} followed up by`).toBe(want.followedUp.by);
      }
    }
  }
  return view;
}

/**
 * Asserts a successful staff answer (`200`, `no-store`, `X-Request-ID`, JSON, no cookie but a cleared XSRF-TOKEN) and the body as
 * `expectMessageStatus` does; returns the body. For both the read and the follow-up answer.
 */
export async function expectMessageResponse(response: APIResponse | Response, expected?: ExpectedMessage[]):
  Promise<MessageBody> {
  expect(response.status(), 'status').toBe(200);
  const headers = response.headers();
  expect(headers['cache-control'], 'Cache-Control').toBe('no-store');
  expect(headers['x-request-id'], 'X-Request-ID').toMatch(/^[A-Za-z0-9_-]{1,64}$/);
  expect(headers['content-type'] ?? '', 'content type').toContain('application/json');
  // The framework clears a stale XSRF-TOKEN on the first staff read after a refresh (any staff route does); nothing else.
  const cookies = (headers['set-cookie'] ?? '').split('\n').filter((cookie) => cookie !== '');
  expect(cookies.filter((cookie) => !/^XSRF-TOKEN=;/.test(cookie)), 'no cookie is set').toEqual([]);
  return expectMessageStatus(await response.json(), expected);
}

/**
 * Text no customer-messages answer, alert or section may hold: each captured message's text, subject and dedupe key,
 * and each EMAIL recipient (empty strings and one-character values are left out so a substring scan stays meaningful).
 * An SMS recipient is the delivery mobile, which the alert and the detail legitimately show; `withSmsRecipients` adds
 * it for a scan of answers that never carry the mobile (the customer-messages read and the queue list).
 */
export function forbiddenMessageText(captures: CapturedMessage[], options: { withSmsRecipients?: boolean } = {}): string[] {
  const values = captures.flatMap((capture) => [capture.text, capture.subject ?? '', capture.dedupeKey,
    capture.channel === 'EMAIL' || options.withSmsRecipients ? capture.recipient : '']);
  return [...new Set(values.filter((value) => value.length > 1))];
}

// ───────────────────────────────────────────── API client ─────────────────────────────────────────────

const json = { 'Content-Type': 'application/json' };

/** The follow-up JSON body `{"messages":[{event, channel, occurrence}, …]}`, keys in that order and nothing else. Pure. */
export function followUpBody(triples: MessageTriple[]): string {
  return JSON.stringify({ messages: triples.map(({ event, channel, occurrence }) => ({ event, channel, occurrence })) });
}

/**
 * The customer-messages routes over `session`; every command is Bearer only (no CSRF header, no cookie needed). Each
 * returns the raw response.
 */
export function messagesApi(session: ApiSession) {
  return {
    messages: (orderId: string) => session.call('GET', customerMessagesPath(orderId)),
    affected: (page = 0) => session.call('GET', `${staffOrderRoutes.queue}${failedListQuery(page)}`),
    followUp: (orderId: string, triples: MessageTriple[]) => session.call('POST', followUpPath(orderId),
      { data: followUpBody(triples), headers: json }),
    raw: (method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE' | 'OPTIONS', path: string, data?: string, headers: Record<string, string> = {},
      token?: string | null) => session.call(method, path, { data, headers, ...(token === undefined ? {} : { token }) }),
  };
}
export type MessagesApi = ReturnType<typeof messagesApi>;

/** Every page of the failed list as Tracking Numbers, newest first, until the last page. */
export async function failedListTrackingNumbers(session: ApiSession): Promise<string[]> {
  const found: string[] = [];
  for (let page = 0; ; page += 1) {
    const response = await messagesApi(session).affected(page);
    expect(response.status(), 'the failed list answers').toBe(200);
    const body = await response.json() as { items: { trackingNumber: string }[]; totalItems: number };
    found.push(...body.items.map((item) => item.trackingNumber));
    if (body.items.length === 0 || found.length >= body.totalItems) return found;
  }
}

/**
 * Acknowledges `messages` (default: the open triples of a fresh read, at most the first 200, as the page sends them)
 * as `session`, Bearer only; returns the raw response so a refusal can be asserted too.
 */
export async function acknowledge(session: ApiSession, orderId: string, messages?: MessageTriple[]): Promise<APIResponse> {
  const api = messagesApi(session);
  const triples = messages ?? openTriples((await expectMessageResponse(await api.messages(orderId))).items);
  return api.followUp(orderId, triples);
}

// ───────────────────────────────────────────── Fixtures ─────────────────────────────────────────────

/** Waits for the worker to send the `event` messages on each `channel` of `order` (re-signing in as needed). */
export async function awaitSent(signIn: () => Promise<string>, order: Pick<FixtureOrder, 'trackingNumber'>,
  event: MessageEvent, channels: readonly NotificationChannel[], deadlineMs = 30_000): Promise<void> {
  for (const channel of channels) {
    await awaitDeliveryState(signIn, order.trackingNumber, channel, 'SENT', deadlineMs, apiUrl, event);
  }
}

/**
 * Takes a placed fixture `order` to Out for delivery through the API: confirm, ready for `assignee`, then the
 * assignee's pickup (which queues `ORDER_OUT_FOR_DELIVERY`). Returns the order with its dispatched version.
 */
export async function dispatchOrder(staff: ApiSession, order: FixtureOrder, assignee: DeliveryActor,
  options: { approve?: boolean } = {}): Promise<FixtureOrder & { version: number }> {
  const ready = await readyOrder(staff, order, assignee, options);
  await expectDeliveryItemResponse(await dispatchApi(assignee.session).pickup(order.orderId, ready.version),
    { id: order.orderId, status: 'OUT_FOR_DELIVERY' });
  return ready;
}

// ───────────────────────────────────────────── Requests ─────────────────────────────────────────────

const messagesRequestPath = /^\/api\/staff\/orders\/[^/]+\/customer-messages$/;
const followUpRequestPath = /^\/api\/staff\/orders\/[^/]+\/customer-messages\/follow-up$/;

/** `GET /api/staff/orders/{orderId}/customer-messages` on the API origin. */
export const isMessageStatusRequest: RequestMatch = (url, method) => method === 'GET' && url.origin === apiUrl
  && messagesRequestPath.test(url.pathname);
/** `GET /api/staff/orders?messages=FAILED…` on the API origin. */
export const isAffectedListRequest: RequestMatch = (url, method) => method === 'GET' && url.origin === apiUrl
  && url.pathname === staffOrderRoutes.queue && url.searchParams.get('messages') === 'FAILED';
/** `POST /api/staff/orders/{orderId}/customer-messages/follow-up` on the API origin. */
export const isFollowUpRequest: RequestMatch = (url, method) => method === 'POST' && url.origin === apiUrl
  && followUpRequestPath.test(url.pathname);

/**
 * Asserts a follow-up request: JSON body exactly `{messages}` of exactly `triples`, in that order (the page sends the
 * open items in the order the read listed them), each exactly `{event, channel, occurrence}`, at most 16 KiB, and no
 * CSRF header (the route is Bearer only). Returns the body's size in bytes, for the record; throws through `expect`.
 */
export function expectFollowUpRequest(request: Request, triples: MessageTriple[]): number {
  const text = request.postData() ?? 'null';
  const body = JSON.parse(text) as { messages?: MessageTriple[] } | null;
  expect(body !== null && Object.keys(body), 'the body has only messages').toEqual(['messages']);
  expect(body!.messages!.map(messageKey), 'the open triples shown, in their order').toEqual(triples.map(messageKey));
  for (const triple of body!.messages!) {
    expect(Object.keys(triple).sort(), 'each item is {event, channel, occurrence}').toEqual(['channel', 'event', 'occurrence']);
  }
  const size = Buffer.byteLength(text, 'utf8');
  expect(size, 'the body fits the shared 16 KiB limit').toBeLessThanOrEqual(followUpBodyLimitBytes);
  const headers = Object.keys(request.headers()).map((name) => name.toLowerCase());
  expect(headers.includes('x-xsrf-token'), 'no CSRF header is sent').toBe(false);
  return size;
}

/** The next answered (not `401`) customer-messages read of the page; start it before the action. */
export function messageResponseWhere(page: Page): Promise<Response> {
  return page.waitForResponse((response) => response.status() !== 401
    && isMessageStatusRequest(new URL(response.url()), response.request().method()), { timeout: 30_000 });
}

/** The next answered (not `401`) follow-up response of the page; start it before the action. */
export function followUpResponseWhere(page: Page): Promise<Response> {
  return page.waitForResponse((response) => response.status() !== 401
    && isFollowUpRequest(new URL(response.url()), response.request().method()), { timeout: 30_000 });
}

/** The next answered (not `401`) failed-list read of the page; start it before the action. */
export function affectedResponseWhere(page: Page): Promise<Response> {
  return page.waitForResponse((response) => response.status() !== 401
    && isAffectedListRequest(new URL(response.url()), response.request().method()), { timeout: 30_000 });
}

// ───────────────────────────────────────────── Page ─────────────────────────────────────────────

/**
 * The `data-testid` of the element inside the follow-up alert that holds only its sentence (the alert also holds the
 * **Mark followed up** button, so the alert's own text is never the sentence alone). Pinned in the implementation plan.
 */
export const alertMessageTestId = 'customer-messages-alert-message';

/**
 * The staff detail's customer-message locators by role and text (implementation plan T3): the follow-up alert (a
 * polite `status` or `alert` region that names an undelivered or uncertain message), its sentence alone
 * (`alertMessage`, by test id), its **Mark followed up** button, the collapsed **Customer messages** section with one
 * `li` per message, the "Followed up by" line and the load and save error texts. Loaders await the answers an action
 * causes.
 */
export function messageUi(page: Page) {
  const main = page.getByRole('main');
  const alert = main.locator('[role="alert"], [role="status"]')
    .filter({ hasText: /(wasn['’]t delivered|weren['’]t delivered|may not have arrived)/ });
  /** The alert's sentence alone, without the button's text (the test id T3 must render; see the plan's pinned copy). */
  const alertMessage = alert.getByTestId(alertMessageTestId);
  const section = main.locator('details').filter({ has: page.locator('summary').filter({ hasText: looseText(customerMessagesCopy.section) }) });
  const summary = section.locator('summary');
  const rows = section.locator('li');
  /**
   * The rows of `event` on `channel` (a repeated event has one per occurrence; the page shows no number, so they differ
   * by time). Anchored on the row's start, case-sensitive: Playwright's string `hasText` is a case-insensitive
   * substring, which would let "Delivered" match a "Not delivered" status.
   */
  const row = (event: string, channel: NotificationChannel) => rows.filter({
    hasText: rowStart(customerMessagesCopy.eventLabel(event), channelLabels[channel]),
  });
  const isOpen = () => section.evaluate((element) => (element as HTMLDetailsElement).open);

  const ui = {
    main,
    alert,
    alertMessage,
    markFollowedUp: main.getByRole('button', { name: customerMessagesCopy.markFollowedUp, exact: true }),
    section,
    summary,
    rows,
    row,
    followedUpLine: section.getByText(/^Followed up by /),
    loadFailed: section.getByText(/Couldn['’]t load/),
    tryAgain: section.getByRole('button', { name: customerMessagesCopy.retry, exact: true }),
    saveFailed: main.getByText(looseText(customerMessagesCopy.saveFailed)),
    isOpen,
    /** Opens the **Customer messages** section when it is closed. */
    open: async (): Promise<void> => {
      if (!await isOpen()) await summary.click();
      await expect.poll(isOpen).toBe(true);
    },
    /** The one row of `event` on `channel` as plain text (fails when the event repeats; use `rowTexts`). */
    rowText: async (event: string, channel: NotificationChannel): Promise<string> =>
      plainRowText(await row(event, channel).innerText()),
    /** Every row of `event` on `channel` as plain text, top to bottom. */
    rowTexts: async (event: string, channel: NotificationChannel): Promise<string[]> =>
      (await row(event, channel).allInnerTexts()).map(plainRowText),
    /**
     * Asserts a row reads exactly as `item` (event, channel, status, reason, tries, time), as plain text: the only row
     * of its event and channel, or, for a repeated event, one of them.
     */
    expectRow: async (item: MessageItem): Promise<void> => {
      expect(item.channel, 'a row has a channel').not.toBeNull();
      const typographic = (text: string): string => text.replace(/'/g, '’');
      const texts = (await ui.rowTexts(item.event, item.channel as NotificationChannel)).map(typographic);
      expect(texts, 'the row text').toContain(typographic(rowParts(item).join(' ')));
    },
  };
  return ui;
}
export type MessageUi = ReturnType<typeof messageUi>;

/**
 * Opens (or reloads, with `reload`) a staff detail page after the network is idle and awaits both its detail and its
 * customer-messages answers, so the page is settled; returns the checked messages body.
 */
export async function openOrderWithMessages(page: Page, order: Pick<FixtureOrder, 'orderId'>, reload = false,
  expected?: ExpectedMessage[]): Promise<MessageBody> {
  await page.waitForLoadState('networkidle');
  const detail = staffDetailResponseWhere(page);
  const messages = messageResponseWhere(page);
  if (reload) await page.reload();
  else await page.goto(staffOrderRoutes.detailPage(order.orderId));
  expect((await detail).status(), 'the detail answered').toBe(200);
  return expectMessageResponse(await messages, expected);
}

/** The visible text of `locator` with whitespace collapsed, or `''` when it is absent. */
export async function textOf(locator: Locator): Promise<string> {
  return await locator.count() === 0 ? '' : (await locator.first().innerText()).replace(/\s+/g, ' ').trim();
}

// ───────────────────────────────────────────── Order fixtures ─────────────────────────────────────────────

/** The fixtures a spec receives from Playwright: actors, the API context and `playwright` (for guest contexts). */
export type FixtureEnv = {
  actors: (kind: ActorKind) => Promise<CatalogActor>; api: APIRequestContext; playwright: { request: APIRequest };
};
/** A placed Order with its typed recipient and the delivery mobile as stored (the alert shows that mobile). */
export type Placed = FixtureOrder & { recipient: GuestRecipient; mobile: string };

/** An account Order of `k` (SMS to the delivery mobile, EMAIL to K's address) with a distinct recipient. */
export async function accountOrder(env: FixtureEnv, k: Customer, products: ReviewProducts,
  recipient: GuestRecipient = syntheticRecipient()): Promise<Placed> {
  const order = await plainOrder(env.api, k, products, recipient);
  return { ...order, recipient, mobile: storedOrderOf(order.trackingNumber).mobile };
}

/** A guest Order (SMS only: no checkout email). */
export async function guestOrder(env: FixtureEnv, products: ReviewProducts,
  recipient: GuestRecipient = syntheticRecipient()): Promise<Placed & { password: string }> {
  const order = await guestReviewOrder(env.playwright, 'plain', products, recipient);
  return { ...order, recipient, mobile: storedOrderOf(order.trackingNumber).mobile };
}

/**
 * The item of `event`, `channel` and `occurrence`, failing when it is absent. Without `occurrence` the event and channel
 * must match exactly one item (a repeated event needs its number).
 */
export function itemOf(body: MessageBody, event: string, channel: NotificationChannel, occurrence?: number): MessageItem {
  const found = body.items.filter((item) => item.event === event && item.channel === channel
    && (occurrence === undefined || item.occurrence === occurrence));
  expect(found.length, `exactly one ${event} ${channel} item${occurrence === undefined ? '' : ` #${occurrence}`}`).toBe(1);
  return found[0];
}

/**
 * The E2E-52-03 states, one Order each, all for Customer K: R (SMS retrying), U (guest, SMS uncertain), N (EMAIL no
 * contact), X (rejected flagged Order, `ORDER_REJECTED` SMS refused), O (dispatched, `ORDER_OUT_FOR_DELIVERY` SMS local
 * failure), plus P (SMS refused after the placement). `m` is the Moderator who rejects and dispatches.
 */
export type StateOrders = {
  products: ReviewProducts; k: Customer; d: DeliveryActor; r: Placed; u: Placed; n: Placed; p: Placed; o: Placed;
  x: FixtureOrder & { reason: string; mobile: string };
};

export async function stateOrders(env: FixtureEnv, label: string, m: { user: Customer; session: ApiSession }): Promise<StateOrders> {
  const admin = await env.actors('admin');
  const products = await seedReviewProducts(admin, label);
  const k = await registerThroughApi(env.api);
  const d = await deliveryPerson(env.api);
  const [r, u, n, p, o] = [await accountOrder(env, k, products), await guestOrder(env, products), await accountOrder(env, k, products),
    await accountOrder(env, k, products), await accountOrder(env, k, products)];
  const flagged = await flaggedOrder(env.api, k, products, syntheticRecipient());
  const x = { ...flagged, reason: syntheticReason(), mobile: storedOrderOf(flagged.trackingNumber).mobile };
  await seedDeliveryOutcome(r.trackingNumber, 'ORDER_PLACED', 'SMS', 'RETRYING');
  await seedDeliveryOutcome(u.trackingNumber, 'ORDER_PLACED', 'SMS', 'PROVIDER_UNKNOWN');
  await seedDeliveryOutcome(n.trackingNumber, 'ORDER_PLACED', 'EMAIL', 'NO_RECIPIENT');
  await seedDeliveryOutcome(p.trackingNumber, 'ORDER_PLACED', 'SMS', 'REJECTED');
  const rejected = await reviewApi(m.session).reject(x.orderId, orderVersion(x.trackingNumber), x.reason);
  expect(rejected.status(), 'M rejects the flagged Order').toBe(200);
  await seedDeliveryOutcome(x.trackingNumber, 'ORDER_REJECTED', 'SMS', 'REJECTED');
  await awaitSent(signInFor(m.user), o, 'ORDER_PLACED', ['SMS', 'EMAIL']);
  await dispatchOrder(m.session, o, d);
  await seedDeliveryOutcome(o.trackingNumber, 'ORDER_OUT_FOR_DELIVERY', 'SMS', 'LOCAL_FAILURE');
  return { products, k, d, r, u, n, p, o, x };
}

// ───────────────────────────────────────────── Ticket 41 fixtures ─────────────────────────────────────────────

/** Failed attempts plus retries that fill Ticket 41's 200-entry History: Placed, Confirmed, Ready, Out + 98 × 2. */
export const largestOrderRetries = 98;
/** Deliveries of Order L with an email on file: 2 × (1 placed + 99 out + 98 failed) + 1 confirmed. */
export const largestOrderDeliveries = 397;

/** One command answer at the next version: `200`, and the version it carries. */
async function nextVersion(response: APIResponse, what: string): Promise<number> {
  expect(response.status(), what).toBe(200);
  return (await response.json() as { version: number }).version;
}

/** How many History entries the staff detail of `orderId` holds, read as `staff`. */
export async function historyLength(staff: ApiSession, orderId: string): Promise<number> {
  const response = await staff.call('GET', staffOrderRoutes.detail(orderId));
  expect(response.status(), 'the staff detail answers').toBe(200);
  return (await response.json() as { history: unknown[] }).history.length;
}

/**
 * Order R (E2E plan section 2): `order` failed once by `assignee` (`failedOrder`: pickup, then the failed attempt), then
 * `staff`'s retry to the same assignee, which returns it straight to Out for delivery and writes
 * `ORDER_OUT_FOR_DELIVERY` #2 itself (no second pickup). Ticket 41 helpers, unedited. Nine deliveries with an email on
 * file. Returns the retried version.
 */
export async function retriedOrder(staff: ApiSession, order: FixtureOrder, assignee: DeliveryActor):
  Promise<OutcomeOrder> {
  const failed = await failedOrder(staff, order, assignee);
  const retried = await nextVersion(await outcomeApi(staff).retry(order.orderId, failed.version, assignee.id),
    'staff arrange the retry');
  return { ...order, version: retried };
}
/** Deliveries of Order R with an email on file: placed 2, confirmed 1, out #1 2, failed #1 2, out #2 2. */
export const retriedOrderDeliveries = 9;

/**
 * Order L, the largest reachable Order (E2E plan 4.2): `customerOrder` (an account Order with an email on file) picked up
 * by `assignee`, then 98 × (the assignee's failed attempt + `staff`'s retry), each at the version just answered,
 * through the jar's real Ticket 41 routes (`deliveryOutcomeSupport`, unedited); left Out for delivery with exactly 200
 * History entries (asserted). About 200 API calls, so only E2E-52-07 uses it. Returns the final version.
 */
export async function largestOrder(staff: ApiSession, customerOrder: FixtureOrder, assignee: DeliveryActor):
  Promise<OutcomeOrder> {
  const out = await outOrder(staff, customerOrder, assignee);
  let version = out.version;
  for (let attempt = 1; attempt <= largestOrderRetries; attempt += 1) {
    const failed = await nextVersion(await outcomeApi(assignee.session).failed(customerOrder.orderId, version,
      `Attempt ${attempt}: nobody home.`), `failed attempt ${attempt}`);
    version = await nextVersion(await outcomeApi(staff).retry(customerOrder.orderId, failed, assignee.id), `retry ${attempt}`);
  }
  expect(await historyLength(staff, customerOrder.orderId), 'Order L fills the 200-entry History bound').toBe(200);
  return { ...customerOrder, version };
}
