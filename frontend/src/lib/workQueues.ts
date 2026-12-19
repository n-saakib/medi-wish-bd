import { keys } from './addresses';
import { boundedError, invalidResponse, readJsonResponse } from './api';
import { isCount, isInstant } from './orders';
import { asOfPattern } from './reports';
import type { SessionClient } from './session';

/** The ten queues in the order the server sends them (Ticket 48 D3); the names are the staff Order queue tab names. */
export const workQueueNames = ['PLACED', 'CONFIRMED', 'READY_FOR_DELIVERY', 'OUT_FOR_DELIVERY', 'FAILED_DELIVERY', 'REVIEW',
  'CASH_TO_RECORD', 'REFUNDS', 'REFUNDS_TO_SEND', 'MESSAGES'] as const;
export type WorkQueueName = (typeof workQueueNames)[number];
/**
 * One queue: how many Orders (or refunds, or failed notices) it holds, when the oldest began waiting and how many fall in each of the
 * three age buckets. `MESSAGES` is not aged, so its `oldestSince` and `aging` are null; `oldestSince` is null exactly when `count` is 0.
 */
export type WorkQueue = { queue: WorkQueueName; count: number; oldestSince: string | null; aging: [number, number, number] | null };
export type DeliveryPerson = { username: string; ready: number; out: number };
/** The current outstanding work, whenever it was placed. `asOf` is the database time of the read; the boundaries are in whole hours. */
export type WorkQueues = {
  asOf: string; agingBoundaryHours: [number, number]; queues: WorkQueue[];
  deliveryLoad: { people: DeliveryPerson[]; totalPeople: number };
};

/** How often a visible dashboard is read again. */
export const workQueuesRefreshMs = 30_000;

const maxPeople = 50;
const maxUsernameLength = 50;

const isTimestamp = (value: unknown): value is string => isInstant(value) && asOfPattern.test(value);

function projectQueue(entry: unknown, expected: WorkQueueName): entry is WorkQueue {
  if (!keys(entry, ['queue', 'count', 'oldestSince', 'aging']) || entry.queue !== expected || !isCount(entry.count)) return false;
  if (expected === 'MESSAGES') return entry.oldestSince === null && entry.aging === null;
  const { aging } = entry;
  return Array.isArray(aging) && aging.length === 3 && aging.every((bucket) => isCount(bucket))
    && aging[0] + aging[1] + aging[2] === entry.count
    && (entry.count === 0 ? entry.oldestSince === null : isTimestamp(entry.oldestSince));
}

function projectPeople(load: unknown): load is WorkQueues['deliveryLoad'] {
  if (!keys(load, ['people', 'totalPeople']) || !Array.isArray(load.people) || load.people.length > maxPeople
    || !isCount(load.totalPeople) || load.totalPeople < load.people.length) return false;
  let previous = Infinity;
  for (const person of load.people) {
    if (!keys(person, ['username', 'ready', 'out']) || typeof person.username !== 'string' || person.username.length === 0
      || person.username.length > maxUsernameLength || !isCount(person.ready) || !isCount(person.out)) return false;
    const total = person.ready + person.out;
    if (total < 1 || total > previous) return false;
    previous = total;
  }
  return true;
}

/** The body only when it is exactly the contract: ten named queues in order, consistent counts and ages, and a bounded delivery load. */
export function projectWorkQueues(body: unknown): WorkQueues | undefined {
  if (!keys(body, ['asOf', 'agingBoundaryHours', 'queues', 'deliveryLoad']) || !isTimestamp(body.asOf)) return undefined;
  const { agingBoundaryHours: boundaries, queues } = body;
  if (!Array.isArray(boundaries) || boundaries.length !== 2 || !boundaries.every((hours) => isCount(hours, 1)) || boundaries[0] >= boundaries[1]
    || !Array.isArray(queues) || queues.length !== workQueueNames.length
    || !workQueueNames.every((name, index) => projectQueue(queues[index], name)) || !projectPeople(body.deliveryLoad)) return undefined;
  return body as WorkQueues;
}

/** Reads the current queues. Only a `200` that passes the projection is accepted; nothing is retried here. */
export function loadWorkQueues(session: Pick<SessionClient, 'authenticatedFetch'>): Promise<WorkQueues> {
  return session.authenticatedFetch('/api/staff/work-queues', {}, async (response) => {
    if (!response.ok) throw await boundedError(response);
    const queues = response.status === 200 ? projectWorkQueues(await readJsonResponse(response)) : undefined;
    if (!queues) throw invalidResponse(response.status);
    return queues;
  });
}

/** The staff Order queue tab of a queue (Ticket 48 C8), or null for Out for delivery, which has no tab. */
export function queueHref(queue: WorkQueueName): string | null {
  return queue === 'OUT_FOR_DELIVERY' ? null : `/staff/orders?tab=${queue}`;
}

/**
 * Whole days, hours and minutes from `since` to `asOf`, both server instants. A `since` at or after `asOf` (a few milliseconds of
 * clock skew, or a bug) counts as 0, so an age is never negative and the device clock is never involved.
 */
export function ageParts(asOf: string, since: string): { days: number; hours: number; minutes: number } {
  const totalMinutes = Math.floor(Math.max(0, Date.parse(asOf) - Date.parse(since)) / 60_000);
  return { days: Math.floor(totalMinutes / 1_440), hours: Math.floor((totalMinutes % 1_440) / 60), minutes: totalMinutes % 60 };
}
