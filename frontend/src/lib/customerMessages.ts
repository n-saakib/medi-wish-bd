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
/** `event` is an open string: a type this client does not know is labelled generically. `channel` is null for a queued event. */
export type CustomerMessage = {
  event: string; channel: MessageChannel | null; status: MessageStatus; reason: MessageReason | null;
  attempts: number; updatedAt: string; followedUp: MessageFollowUp | null;
};
export type CustomerMessages = { items: CustomerMessage[]; totalItems: number };
/** One message the staff member saw as open, as the follow-up names it. */
export type MessageKey = { event: string; channel: MessageChannel };

type Session = Pick<SessionClient, 'authenticatedFetch'>;

/** At most 4 event types by 2 channels per Order. */
const maxMessages = 8;
const maxEventLength = 64;
const knownEvents = ['ORDER_PLACED', 'ORDER_CONFIRMED', 'ORDER_REJECTED', 'ORDER_OUT_FOR_DELIVERY'] as const;

const isChannel = (value: unknown): value is MessageChannel => value === 'SMS' || value === 'EMAIL';
const isStatus = (value: unknown): value is MessageStatus =>
  value === 'PENDING' || value === 'SENT' || value === 'FAILED' || value === 'UNCERTAIN';
const isReason = (value: unknown): value is MessageReason =>
  value === 'NO_CONTACT' || value === 'REFUSED' || value === 'RETRIES_USED' || value === 'NOT_SENT';
const isUtcInstant = (value: unknown): value is string => isInstant(value) && value.endsWith('Z');

/** The `customerMessages.events` key of `event`: the event itself when known, else `other`. Pure. */
export function eventLabelKey(event: string): string {
  return (knownEvents as readonly string[]).includes(event) ? event : 'other';
}

function projectMessage(item: unknown): CustomerMessage | undefined {
  if (!keys(item, ['event', 'channel', 'status', 'reason', 'attempts', 'updatedAt', 'followedUp'])
    || !boundedText(item.event, maxEventLength) || (item.channel !== null && !isChannel(item.channel))
    || !isStatus(item.status) || !isCount(item.attempts) || !isUtcInstant(item.updatedAt)) return undefined;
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
    event: item.event, channel: item.channel as MessageChannel | null, status: item.status,
    reason: item.reason as MessageReason | null, attempts: item.attempts, updatedAt: item.updatedAt, followedUp,
  };
}

/** One Order's customer messages (plan 4.2): exact keys at every level, known enums and `totalItems` equal to the items. Pure. */
export function projectCustomerMessages(body: unknown): CustomerMessages | undefined {
  if (!keys(body, ['items', 'totalItems']) || !Array.isArray(body.items) || body.items.length > maxMessages
    || body.totalItems !== body.items.length) return undefined;
  const items = body.items.map(projectMessage);
  return items.some((item) => !item) ? undefined : { items: items as CustomerMessage[], totalItems: body.totalItems };
}

/** The messages that still need a follow-up: failed or uncertain and not yet followed up. Pure. */
export function openItems(items: CustomerMessage[]): CustomerMessage[] {
  return items.filter((item) => (item.status === 'FAILED' || item.status === 'UNCERTAIN') && item.followedUp === null);
}

/** The `{event, channel}` of each open message, exactly what the follow-up request names. Pure. */
export function followUpMessages(items: CustomerMessage[]): MessageKey[] {
  return openItems(items).flatMap((item) => item.channel === null ? [] : [{ event: item.event, channel: item.channel }]);
}

async function readMessages(response: Response): Promise<CustomerMessages> {
  if (response.status !== 200) throw await boundedError(response);
  const messages = projectCustomerMessages(await readJsonResponse(response));
  if (!messages) throw invalidResponse(response.status);
  return messages;
}

const messagesPath = (orderId: string) => `/api/staff/orders/${orderId}/customer-messages`;

/** `GET /api/staff/orders/{orderId}/customer-messages`: the Order's messages, or the bounded error. */
export function loadCustomerMessages(session: Session, orderId: string): Promise<CustomerMessages> {
  return session.authenticatedFetch(messagesPath(orderId), { method: 'GET' }, readMessages);
}

/**
 * `POST /api/staff/orders/{orderId}/customer-messages/follow-up` with exactly `{"messages": [{event, channel}]}`: the
 * fresh messages after the update, or the bounded error. Idempotent on the server; never retried here.
 */
export function markFollowedUp(session: Session, orderId: string, messages: MessageKey[]): Promise<CustomerMessages> {
  return session.authenticatedFetch(`${messagesPath(orderId)}/follow-up`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ messages: messages.map(({ event, channel }) => ({ event, channel })) }),
  }, readMessages);
}
