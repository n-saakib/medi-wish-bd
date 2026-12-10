import {
  expect, type APIRequest, type APIRequestContext, type APIResponse, type Locator, type Page, type Request, type Response,
} from '@playwright/test';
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
import { awaitDeliveryState, type CapturedMessage, type NotificationChannel } from './notificationStatus';
import { seedDeliveryOutcome } from './notificationFailureSeeds';
import { orderVersion, signInFor, staffDetailResponseWhere, staffOrderRoutes, staffOrdersCopy, storedOrderOf } from './staffOrdersSupport';
import { registerThroughApi, type Customer } from './support';
import { apiUrl } from './testApi';

export {
  deliveryRowFingerprint, markDeliverySent, seedDeliveryOutcome, withCaptureUnavailable,
  type DeliveryRowFingerprint, type SeedOptions, type SeedOutcome,
} from './notificationFailureSeeds';

/**
 * Ticket 52 (failed customer notifications in staff Order workflows) browser-test helpers: the route constants and
 * the contract key sets of the staff customer-messages read and follow-up (implementation plan 4.2), the test-owned
 * English copy, a strict body check, the follow-up API client, request matchers and the page object the specs share.
 * Not a spec. No helper prints a Tracking Number, id, mobile, email or message text; assertion messages name steps.
 *
 * Copy is test-owned and hard-coded: the T3 strings are not in `messages/en.json` yet. Every string here is pinned in
 * the implementation plan (section 8, "Pinned UI copy"), as is the alert sentence's test id. The `en.json`
 * cross-check in `notificationFailuresSupport.test.ts` fails until T3 adds the strings.
 */

// ───────────────────────────────────────────── Contract ─────────────────────────────────────────────

export const customerMessagesPath = (orderId: string) => `/api/staff/orders/${orderId}/customer-messages`;
export const followUpPath = (orderId: string) => `${customerMessagesPath(orderId)}/follow-up`;
/** The failed-messages queue query (the existing `QueuePage`, 20 per page). */
export const failedListQuery = (page = 0) => `?messages=FAILED&page=${page}`;
/** Paths that must not exist (OQ1: staff cannot resend). */
export const replayPaths = (orderId: string) => ['resend', 'retry', 'replay', 'send']
  .map((name) => `${customerMessagesPath(orderId)}/${name}`);

export const messageEvents = ['ORDER_PLACED', 'ORDER_CONFIRMED', 'ORDER_REJECTED', 'ORDER_OUT_FOR_DELIVERY'] as const;
export type MessageEvent = typeof messageEvents[number];
export const messageChannels = ['SMS', 'EMAIL'] as const;
export const messageStatuses = ['PENDING', 'SENT', 'FAILED', 'UNCERTAIN'] as const;
export type MessageStatus = typeof messageStatuses[number];
export const messageReasons = ['NO_CONTACT', 'REFUSED', 'RETRIES_USED', 'NOT_SENT'] as const;
export type MessageReason = typeof messageReasons[number];
/** The most items one read can carry (4 event types × 2 channels). */
export const maxMessageItems = 8;

export const messageItemKeys = ['attempts', 'channel', 'event', 'followedUp', 'reason', 'status', 'updatedAt'];
export const messageBodyKeys = ['items', 'totalItems'];
export const followedUpKeys = ['at', 'by'];

/** Keys no customer-messages answer may carry anywhere (no payload, recipient, state machine or user id). */
export const forbiddenMessageKeys = [
  'text', 'body', 'subject', 'recipient', 'email', 'mobile', 'dedupeKey', 'providerResponse', 'payload', 'id',
  'deliveryId', 'eventId', 'state', 'outcome', 'nextAttemptAt', 'claimedUntil', 'password',
] as const;

export type MessageItem = {
  event: string; channel: NotificationChannel | null; status: MessageStatus; reason: MessageReason | null;
  attempts: number; updatedAt: string; followedUp: { by: string | null; at: string } | null;
};
export type MessageBody = { items: MessageItem[]; totalItems: number };
/** One `{event, channel}` pair of the follow-up request. */
export type MessagePair = { event: string; channel: NotificationChannel };

/** What a case expects of one item; unlisted fields are only checked against the contract. */
export type ExpectedMessage = {
  event: string; channel: NotificationChannel | null; status: MessageStatus; reason?: MessageReason | null;
  attempts?: number; followedUp?: 'none' | { by: string };
};

// ───────────────────────────────────────────── Copy ─────────────────────────────────────────────

export const eventLabels: Record<MessageEvent, string> = {
  ORDER_PLACED: 'Order placed', ORDER_CONFIRMED: 'Order confirmed', ORDER_REJECTED: 'Order rejected',
  ORDER_OUT_FOR_DELIVERY: 'Out for delivery',
};
/** The label of an event type this client does not know (the read's `event` is an open string). */
export const otherEventLabel = 'Customer message';
export const channelLabels: Record<NotificationChannel, string> = { SMS: 'SMS', EMAIL: 'Email' };
export const statusLabels: Record<MessageStatus, string> = {
  PENDING: 'Sending', SENT: 'Sent', FAILED: 'Not delivered', UNCERTAIN: 'May not have arrived',
};
export const reasonLabels: Record<MessageReason, string> = {
  NO_CONTACT: 'No email on file',
  REFUSED: 'Refused by the provider — check the contact details',
  RETRIES_USED: 'Couldn\'t be sent after retries',
  NOT_SENT: 'Couldn\'t be sent',
};

/** `staffOrders.tabs/caption/empty.MESSAGES` come from `staffOrdersSupport`; the section and alert strings are here. */
export const customerMessagesCopy = {
  tab: staffOrdersCopy.tabs.MESSAGES,
  caption: staffOrdersCopy.caption.MESSAGES,
  empty: staffOrdersCopy.empty.MESSAGES,
  section: 'Customer messages',
  markFollowedUp: 'Mark followed up',
  saveFailed: 'Couldn\'t save. Try again.',
  loadFailed: 'Couldn\'t load customer messages.',
  loading: 'Loading customer messages…',
  retry: 'Try again',
  unchanged: 'The Order itself is unchanged.',
  formerStaff: 'a former staff member',
  eventLabel: (event: string) => eventLabels[event as MessageEvent] ?? otherEventLabel,
  channelLabel: (channel: NotificationChannel) => channelLabels[channel],
  tries: (attempts: number) => `${attempts} ${attempts === 1 ? 'try' : 'tries'}`,
  /** One open message: “Order placed” SMS wasn't delivered. Call the customer on 017… to follow up. … */
  singleAlert: (event: string, channel: NotificationChannel, mobile: string, status: 'FAILED' | 'UNCERTAIN' = 'FAILED') =>
    `“${customerMessagesCopy.eventLabel(event)}” ${channelLabels[channel]} ${status === 'FAILED' ? 'wasn\'t delivered' : 'may not have arrived'}.`
    + ` Call the customer on ${mobile} to follow up. ${customerMessagesCopy.unchanged}`,
  /** Several open messages. */
  pluralAlert: (count: number, mobile: string, uncertainOnly = false) =>
    `${count} customer messages ${uncertainOnly ? 'may not have arrived' : 'weren\'t delivered'}.`
    + ` Call the customer on ${mobile} to follow up. ${customerMessagesCopy.unchanged}`,
  followedUp: (by: string | null, time: string) => `Followed up by ${by ?? customerMessagesCopy.formerStaff}, ${time}`,
  /** The time column for an item, as Ticket 37's History formats it (Asia/Dhaka). */
  time: (instant: string) => formatDateTime(instant),
} as const;

/** An anchored pattern for `text` that accepts straight or typographic apostrophes and quotes. */
export function looseText(text: string, anchored = true): RegExp {
  const escaped = text.replace(/[.*+?^$()|[\]\\{}]/g, '\\$&').replace(/[’']/g, '[\'’]').replace(/[“”"]/g, '["“”]');
  return new RegExp(anchored ? `^${escaped}$` : escaped);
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

/** The `{event, channel}` key of an item or pair, for set comparisons. */
export const pairKey = (item: { event: string; channel: string | null }) => `${item.event}/${item.channel ?? '-'}`;

/** `FAILED` or `UNCERTAIN` and not followed up: what the alert and the Failed messages tab count. */
export const isOpenMessage = (item: MessageItem) => (item.status === 'FAILED' || item.status === 'UNCERTAIN')
  && item.followedUp === null;

/** The `{event, channel}` pairs of every open item: what **Mark followed up** sends. Items without a channel never are. */
export function openPairs(items: MessageItem[]): MessagePair[] {
  return items.filter((item) => isOpenMessage(item) && item.channel !== null)
    .map((item) => ({ event: item.event, channel: item.channel as NotificationChannel }));
}

/**
 * Asserts a customer-messages body of implementation plan 4.2 and returns it typed: exactly `items` and `totalItems`
 * (`totalItems === items.length ≤ 8`), each item exactly `event`, `channel`, `status`, `reason`, `attempts`,
 * `updatedAt`, `followedUp`; known enums, a reason only on `FAILED`, a null channel only for a queued event
 * (`PENDING`, 0 attempts), UTC instants newest first, `followedUp` null or exactly `{by, at}`, and none of
 * `forbiddenMessageKeys` anywhere. With `expected`, the items are exactly those `{event, channel}` pairs (order does
 * not matter) with the given fields. Pure.
 */
export function expectMessageStatus(body: unknown, expected?: ExpectedMessage[]): MessageBody {
  expect(isRecord(body), 'the body is a JSON object').toBe(true);
  expect(Object.keys(body as object).sort(), 'body keys').toEqual(messageBodyKeys);
  const view = body as MessageBody;
  expect(Array.isArray(view.items), 'items is an array').toBe(true);
  expect(view.totalItems, 'totalItems equals the item count').toBe(view.items.length);
  expect(view.items.length, 'at most one item per event and channel').toBeLessThanOrEqual(maxMessageItems);
  for (const [index, item] of view.items.entries()) {
    const what = `item ${index}`;
    expect(isRecord(item), `${what} is an object`).toBe(true);
    expect(Object.keys(item).sort(), `${what} keys`).toEqual(messageItemKeys);
    expect(typeof item.event === 'string' && item.event.length > 0, `${what} event is a non-empty string`).toBe(true);
    expect(item.channel === null || messageChannels.includes(item.channel), `${what} channel`).toBe(true);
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
  const found = keysDeep(body).filter((key) => (forbiddenMessageKeys as readonly string[]).includes(key));
  expect(found, 'no payload, recipient, state-machine or id field').toEqual([]);
  if (expected !== undefined) {
    expect(view.items.map(pairKey).sort(), 'the items are exactly the expected pairs').toEqual(expected.map(pairKey).sort());
    for (const want of expected) {
      const item = view.items.find((candidate) => pairKey(candidate) === pairKey(want))!;
      expect(item.status, `${pairKey(want)} status`).toBe(want.status);
      if (want.reason !== undefined) expect(item.reason, `${pairKey(want)} reason`).toBe(want.reason);
      if (want.attempts !== undefined) expect(item.attempts, `${pairKey(want)} attempts`).toBe(want.attempts);
      if (want.followedUp === 'none') expect(item.followedUp, `${pairKey(want)} is not followed up`).toBeNull();
      else if (want.followedUp !== undefined) {
        expect(item.followedUp?.by, `${pairKey(want)} followed up by`).toBe(want.followedUp.by);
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

/**
 * The customer-messages routes over `session`; every command is Bearer only (no CSRF header, no cookie needed). Each
 * returns the raw response.
 */
export function messagesApi(session: ApiSession) {
  return {
    messages: (orderId: string) => session.call('GET', customerMessagesPath(orderId)),
    affected: (page = 0) => session.call('GET', `${staffOrderRoutes.queue}${failedListQuery(page)}`),
    followUp: (orderId: string, pairs: MessagePair[]) => session.call('POST', followUpPath(orderId),
      { data: JSON.stringify({ messages: pairs }), headers: json }),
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
 * Acknowledges `messages` (default: the open pairs of a fresh read) as `session`, Bearer only; returns the raw
 * response so a refusal can be asserted too.
 */
export async function acknowledge(session: ApiSession, orderId: string, messages?: MessagePair[]): Promise<APIResponse> {
  const api = messagesApi(session);
  const pairs = messages ?? openPairs((await expectMessageResponse(await api.messages(orderId))).items);
  return api.followUp(orderId, pairs);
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
 * Asserts a follow-up request: JSON body exactly `{messages}` of exactly `pairs` (any order), and no CSRF header (the
 * route is Bearer only). Returns nothing; throws through `expect`.
 */
export function expectFollowUpRequest(request: Request, pairs: MessagePair[]): void {
  const body = JSON.parse(request.postData() ?? 'null') as { messages?: MessagePair[] } | null;
  expect(body !== null && Object.keys(body), 'the body has only messages').toEqual(['messages']);
  expect(body!.messages!.map(pairKey).sort(), 'the open pairs shown').toEqual(pairs.map(pairKey).sort());
  for (const pair of body!.messages!) expect(Object.keys(pair).sort(), 'each pair is {event, channel}').toEqual(['channel', 'event']);
  const headers = Object.keys(request.headers()).map((name) => name.toLowerCase());
  expect(headers.includes('x-xsrf-token'), 'no CSRF header is sent').toBe(false);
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
  const row = (event: string, channel: NotificationChannel) => rows.filter({ hasText: customerMessagesCopy.eventLabel(event) })
    .filter({ hasText: looseText(channelLabels[channel], false) });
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
    /** The section's text with row separators removed, for exact comparisons of a whole row. */
    rowText: async (event: string, channel: NotificationChannel): Promise<string> =>
      plainRowText(await row(event, channel).innerText()),
    /** Asserts one row reads exactly as `item` (event, channel, status, reason, tries, time), as plain text. */
    expectRow: async (item: MessageItem): Promise<void> => {
      expect(item.channel, 'a row has a channel').not.toBeNull();
      const typographic = (text: string): string => text.replace(/'/g, '’');
      expect(typographic(await ui.rowText(item.event, item.channel as NotificationChannel)), 'the row text')
        .toBe(typographic(rowParts(item).join(' ')));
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

/** The item of `event` and `channel`, failing when it is absent. */
export function itemOf(body: MessageBody, event: string, channel: NotificationChannel): MessageItem {
  const found = body.items.find((item) => item.event === event && item.channel === channel);
  expect(found !== undefined, `the ${event} ${channel} item is present`).toBe(true);
  return found!;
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
