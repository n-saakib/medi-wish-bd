import { boundedError, boundedText, invalidResponse, readJsonResponse } from './api';
import { keys } from './addresses';
import { isCount, isInstant } from './orders';
import type { SessionClient } from './session';

export type MessageChannel = 'SMS' | 'EMAIL';
/** The staff-facing status (Ticket 52 plan 4.3): the server classifies, the client never sees raw delivery states. */
export type MessageStatus = 'PENDING' | 'SENT' | 'FAILED' | 'UNCERTAIN';
export type MessageReason = 'NO_CONTACT' | 'REFUSED' | 'RETRIES_USED' | 'NOT_SENT';
/** Who followed a message up and when; `by` is the staff username, null for a deleted account. */
export type MessageFollowUp = { by: string | null; at: string };
/**
 * `event` is an open string: a type this client does not know is labelled generically. `channel` is null for a queued
 * event. `occurrence` tells repeated notices of one type apart (1 = the Order's earliest event of that type; Ticket 41
 * repeats Out for delivery and Delivery failed); the SMS and EMAIL of one event share it.
 */
export type CustomerMessage = {
  event: string; channel: MessageChannel | null; occurrence: number; status: MessageStatus; reason: MessageReason | null;
  attempts: number; updatedAt: string; followedUp: MessageFollowUp | null;
};
export type CustomerMessages = { items: CustomerMessage[]; totalItems: number };
/** One message the staff member saw as open, as the follow-up names it. */
export type MessageKey = { event: string; channel: MessageChannel; occurrence: number };

type Session = Pick<SessionClient, 'authenticatedFetch'>;

/**
 * The event types the follow-up accepts (the backend's `NotificationEventType`). A later type is added here, to the
 * `customerMessages.events` labels and to the contract fixture together; the parity test checks all three.
 */
export const knownEvents = [
  'ORDER_PLACED', 'ORDER_CONFIRMED', 'ORDER_REJECTED', 'ORDER_OUT_FOR_DELIVERY', 'ORDER_DELIVERED',
  'ORDER_DELIVERY_FAILED', 'ORDER_RETURNED', 'ORDER_CANCELLED', 'ORDER_REVISED', 'REFUND_REQUESTED', 'REFUND_APPROVED',
  'REFUND_REJECTED', 'REFUND_COMPLETED',
] as const;
/**
 * The most messages one Order can hold within Ticket 41's 200-entry History bound (plan 4.2 "Bounds"): placed,
 * 99 Out for delivery and 98 Delivery failed events with SMS and EMAIL each, plus the EMAIL-only confirmation, plus
 * Ticket 39's 20 revisions with SMS and EMAIL each (397 + 40). The bound covers History-driven events and revisions
 * only: Ticket 35's refund events are no History entries, so an Order near the 200-entry ceiling with refund events
 * can exceed it, and the view is then refused as a load error, as the staff detail already fails to load such an Order.
 */
export const maxCustomerMessages = 437;
/** The highest occurrence: one History entry per repeated event, so never more than 200 within that bound. */
export const maxOccurrence = 200;
/** The byte bound of one read: 437 items of about 380 bytes at most (the default 16 KiB is too small). */
export const maxCustomerMessagesBytes = 256 * 1024;
/** The most messages one follow-up names: 200 of the longest triples stay inside the shared 16 KiB request limit. */
export const maxFollowUp = 200;
const maxEventLength = 64;

const isChannel = (value: unknown): value is MessageChannel => value === 'SMS' || value === 'EMAIL';
const isStatus = (value: unknown): value is MessageStatus =>
  value === 'PENDING' || value === 'SENT' || value === 'FAILED' || value === 'UNCERTAIN';
const isReason = (value: unknown): value is MessageReason =>
  value === 'NO_CONTACT' || value === 'REFUSED' || value === 'RETRIES_USED' || value === 'NOT_SENT';
const isKnownEvent = (event: string) => (knownEvents as readonly string[]).includes(event);
const isUtcInstant = (value: unknown): value is string => isInstant(value) && value.endsWith('Z');
const isOccurrence = (value: unknown): value is number =>
  typeof value === 'number' && Number.isInteger(value) && value >= 1 && value <= maxOccurrence;

/** The `customerMessages.events` key of `event`: the event itself when known, else `other`. Pure. */
export function eventLabelKey(event: string): string {
  return isKnownEvent(event) ? event : 'other';
}

/** The identity of a message within its Order: `(event, channel, occurrence)`. Pure. */
export const messageKey = (item: Pick<CustomerMessage, 'event' | 'channel' | 'occurrence'>) =>
  `${item.event}/${item.channel ?? '-'}/${item.occurrence}`;

/**
 * Each `(event, channel, occurrence)` triple at most once; a queued event (null channel) has no delivery rows, so it is
 * the only item of its event occurrence. Linear in the items. Pure.
 */
function uniqueTriples(items: CustomerMessage[]): boolean {
  const triples = new Set(items.map(messageKey));
  const events = new Map<string, number>();
  for (const item of items) {
    const event = `${item.event}/${item.occurrence}`;
    events.set(event, (events.get(event) ?? 0) + 1);
  }
  return triples.size === items.length
    && items.every((item) => item.channel !== null || events.get(`${item.event}/${item.occurrence}`) === 1);
}

function projectMessage(item: unknown): CustomerMessage | undefined {
  if (!keys(item, ['event', 'channel', 'occurrence', 'status', 'reason', 'attempts', 'updatedAt', 'followedUp'])
    || !boundedText(item.event, maxEventLength) || (item.channel !== null && !isChannel(item.channel))
    || !isOccurrence(item.occurrence) || !isStatus(item.status) || !isCount(item.attempts)
    || !isUtcInstant(item.updatedAt)) return undefined;
  // A reason exactly on a failure; a null channel only for a queued event that has not been tried.
  if (item.status === 'FAILED' ? !isReason(item.reason) : item.reason !== null) return undefined;
  if (item.channel === null && (item.status !== 'PENDING' || item.attempts !== 0 || item.followedUp !== null)) return undefined;
  let followedUp: MessageFollowUp | null = null;
  if (item.followedUp !== null) {
    const entry = item.followedUp;
    if (!keys(entry, ['by', 'at']) || (entry.by !== null && !boundedText(entry.by, 50)) || !isUtcInstant(entry.at)) {
      return undefined;
    }
    followedUp = { by: entry.by as string | null, at: entry.at };
  }
  return {
    event: item.event, channel: item.channel as MessageChannel | null, occurrence: item.occurrence, status: item.status,
    reason: item.reason as MessageReason | null, attempts: item.attempts, updatedAt: item.updatedAt, followedUp,
  };
}

/**
 * One Order's customer messages (plan 4.2): exact keys at every level, known enums, an occurrence from 1 to 200, at most
 * 437 items, `totalItems` equal to the items and no repeated `(event, channel, occurrence)` triple. Pure.
 */
export function projectCustomerMessages(body: unknown): CustomerMessages | undefined {
  if (!keys(body, ['items', 'totalItems']) || !Array.isArray(body.items) || body.items.length > maxCustomerMessages
    || body.totalItems !== body.items.length) return undefined;
  const items = body.items.map(projectMessage);
  if (items.some((item) => !item) || !uniqueTriples(items as CustomerMessage[])) return undefined;
  return { items: items as CustomerMessage[], totalItems: body.totalItems };
}

/** The messages that still need a follow-up: failed or uncertain and not yet followed up. Pure. */
export function openItems(items: CustomerMessage[]): CustomerMessage[] {
  return items.filter((item) => (item.status === 'FAILED' || item.status === 'UNCERTAIN') && item.followedUp === null);
}

/**
 * The `{event, channel, occurrence}` of the first 200 open messages of a known event type, in the order received (the
 * server's display order; never re-sorted): exactly what one follow-up request names. The server refuses an event type
 * it does not accept, so an unknown one is left out and stays open; past 200, the rest wait for the next request. Pure.
 */
export function followUpMessages(items: CustomerMessage[]): MessageKey[] {
  return openItems(items).flatMap((item) => item.channel === null || !isKnownEvent(item.event) ? []
    : [{ event: item.event, channel: item.channel, occurrence: item.occurrence }]).slice(0, maxFollowUp);
}

async function readMessages(response: Response): Promise<CustomerMessages> {
  if (response.status !== 200) throw await boundedError(response);
  const messages = projectCustomerMessages(await readJsonResponse(response, maxCustomerMessagesBytes));
  if (!messages) throw invalidResponse(response.status);
  return messages;
}

const messagesPath = (orderId: string) => `/api/staff/orders/${orderId}/customer-messages`;

/** `GET /api/staff/orders/{orderId}/customer-messages`: the Order's messages, or the bounded error. */
export function loadCustomerMessages(session: Session, orderId: string): Promise<CustomerMessages> {
  return session.authenticatedFetch(messagesPath(orderId), { method: 'GET' }, readMessages);
}

/**
 * `POST /api/staff/orders/{orderId}/customer-messages/follow-up` with exactly
 * `{"messages": [{event, channel, occurrence}]}`: the fresh messages after the update, or the bounded error.
 * Idempotent on the server; never retried here.
 */
export function markFollowedUp(session: Session, orderId: string, messages: MessageKey[]): Promise<CustomerMessages> {
  return session.authenticatedFetch(`${messagesPath(orderId)}/follow-up`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ messages: messages.map(({ event, channel, occurrence }) => ({ event, channel, occurrence })) }),
  }, readMessages);
}
