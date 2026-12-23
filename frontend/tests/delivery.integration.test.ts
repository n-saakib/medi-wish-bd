import { beforeAll, expect, it } from 'vitest';
import { loadDeliveryOrders, pickUpDeliveryOrder, recordDelivered, type DeliveryOrder } from '../src/lib/deliveryOrders';
import type { SessionClient } from '../src/lib/session';
import {
  approveStaffOrder, changeDeliveryPerson, confirmStaffOrder, loadDeliveryPeople, markReadyForDelivery,
  recordCollection,
} from '../src/lib/staffOrders';
import { testSchemaVariable } from './browser/testApi';
import {
  expectEnvelope, freshUser, minuteOf, outForDelivery, placeAccountOrderFor, recordingFetch, refusal, seedProduct,
  signedIn, staffOrder, type Recorder, type SyntheticUser,
} from './integrationSupport';

// Ticket 40 (N-40-01), Ticket 41 (N-41-01) and Ticket 42 (N-42-01) at the real API.

/** Staff, DeliveryPeople and Products exist only through the test API harness's operator SQL. */
const withoutHarness = !process.env[testSchemaVariable];
let customer: SyntheticUser;
let moderator: SyntheticUser;

beforeAll(async () => {
  customer = await freshUser('dlcust');
  moderator = await freshUser('dlmod', 'MODERATOR');
}, 120_000);

/** The Order in the DeliveryPerson's Ready list (page 0; a fresh DeliveryPerson has fewer than 20). */
async function readyItem(courier: SessionClient, recorder: Recorder, orderId: string): Promise<DeliveryOrder> {
  const { items } = await loadDeliveryOrders(courier, 'READY_FOR_DELIVERY', 0);
  expect(recorder.last().headers.get('cache-control'), 'the delivery list is not cached').toBe('no-store');
  const item = items.find((entry) => entry.id === orderId);
  if (!item) throw new Error('the DeliveryPerson does not list the Order');
  return item;
}

it.skipIf(withoutHarness)('N-40-01 the assigned DeliveryPerson picks up only after approval', async () => {
  const productId = await seedProduct('52.00', { requireValidation: true });
  const first = await freshUser('aa.dp', 'DELIVERY_PERSON');
  const second = await freshUser('aa.dp', 'DELIVERY_PERSON');
  const { orderId } = await placeAccountOrderFor(customer, productId);
  const placed = await staffOrder(moderator, orderId);

  const staff = await signedIn(moderator);
  const confirmed = await confirmStaffOrder(staff, orderId, placed.version);
  expect([confirmed.status, confirmed.review]).toEqual(['CONFIRMED', 'PENDING']);
  const people = await loadDeliveryPeople(staff);
  const idOf = ({ username }: SyntheticUser) => {
    const offered = people.items.find((item) => item.username === username);
    if (!offered) throw new Error('the DeliveryPerson is not offered');
    return offered.id;
  };
  const ready = await markReadyForDelivery(staff, orderId, confirmed.version, idOf(first));
  expect([ready.status, ready.review]).toEqual(['READY_FOR_DELIVERY', 'PENDING']);
  const changed = await changeDeliveryPerson(staff, orderId, ready.version, idOf(second));
  expect([changed.version, changed.assignments.length]).toEqual([ready.version + 1, 2]);
  expect(changed.deliveryPerson?.username === second.username, 'the second DeliveryPerson is current').toBe(true);

  const recorder = recordingFetch();
  const courier = await signedIn(second, recorder);
  const listed = await readyItem(courier, recorder, orderId);
  expect([listed.status, listed.pickupAllowed]).toEqual(['READY_FOR_DELIVERY', false]);
  expect(await refusal('pickup before approval', () => pickUpDeliveryOrder(courier, orderId, listed.version)))
    .toEqual({ status: 409, code: 'STALE_UPDATE' });
  expectEnvelope(recorder.last(), 409, 'STALE_UPDATE');
  expect((await readyItem(courier, recorder, orderId)).version, 'the version is unchanged').toBe(listed.version);

  const approved = await approveStaffOrder(await signedIn(moderator), orderId, listed.version);
  expect([approved.status, approved.review]).toEqual(['READY_FOR_DELIVERY', 'APPROVED']);

  const again = await signedIn(second, recorder);
  const allowed = await readyItem(again, recorder, orderId);
  expect(allowed.pickupAllowed, 'pickup is allowed after approval').toBe(true);
  const picked = await pickUpDeliveryOrder(again, orderId, allowed.version);
  expect(recorder.last().headers.get('cache-control'), 'the pickup is not cached').toBe('no-store');
  expect([picked.id, picked.status, picked.pickupAllowed]).toEqual([orderId, 'OUT_FOR_DELIVERY', false]);
}, 120_000);

it.skipIf(withoutHarness)('N-41-01 and N-42-01 the DeliveryPerson records Delivered and a Moderator records the cash at the total', async () => {
  const productId = await seedProduct('52.00');
  const courier = await freshUser('aa.dp', 'DELIVERY_PERSON');
  const { orderId, total } = await placeAccountOrderFor(customer, productId);
  const version = await outForDelivery(moderator, courier, orderId);

  const recorder = recordingFetch();
  const delivered = await recordDelivered(await signedIn(courier, recorder), orderId, version);
  expect(recorder.last().headers.get('cache-control'), 'the delivery is not cached').toBe('no-store');
  expect([delivered.id, delivered.status, delivered.pickupAllowed, delivered.version])
    .toEqual([orderId, 'DELIVERED', false, version + 1]);

  // The Delivered minute, which the dialog prefills: the time rule cannot refuse it.
  const { review, history } = await staffOrder(moderator, orderId);
  expect(review, 'a plain Order needs no approval').toBe('NOT_REQUIRED');
  const entry = history.filter((event) => event.status === 'DELIVERED').at(-1);
  if (!entry) throw new Error('the staff history has no Delivered entry');

  const recorded = await recordCollection(await signedIn(moderator, recorder), orderId, delivered.version,
    { amount: total, collectedAt: minuteOf(entry.at), note: null });
  expect(recorder.last().headers.get('cache-control'), 'the collection is not cached').toBe('no-store');
  expect([recorded.id, recorded.status, recorded.version]).toEqual([orderId, 'DELIVERED', version + 2]);
  // Booleans, so a failure names the check and prints no amount.
  const { method, state, payable, collected, excess, collections } = recorded.payment;
  expect(method === 'COD' && state === 'COLLECTED', 'COD collected').toBe(true);
  expect(payable === total && collected === total && excess === '0.00', 'collected at the total').toBe(true);
  expect(collections.length, 'one entry').toBe(1);
}, 120_000);
