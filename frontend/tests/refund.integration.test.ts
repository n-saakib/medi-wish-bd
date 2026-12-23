import { randomBytes } from 'node:crypto';
import { beforeAll, expect, it } from 'vitest';
import { recordDelivered } from '../src/lib/deliveryOrders';
import { dhakaToday } from '../src/lib/discounts';
import { lookupGuestOrder, requestTrackedRefund } from '../src/lib/guestTracking';
import { loadOrderDetail, requestRefund, type CustomerPayment } from '../src/lib/orders';
import {
  minorMoney, moneyMinor, recordCollection, recordRefund, reviewRefund, voidCollection,
} from '../src/lib/staffOrders';
import { testSchemaVariable } from './browser/testApi';
import {
  expectEnvelope, freshUser, guestOrderId, guestSession, minuteOf, outForDelivery, placeAccountOrderFor,
  placeGuestOrderFor, recordingFetch, refusal, seedProduct, send, signedIn, staffOrder, type SyntheticUser,
} from './integrationSupport';

// Ticket 35 (N-35-01) and Ticket 36 (N-36-01) at the real API. A failure names its step and prints no amount, reason,
// Tracking Number or password.

/** Staff, DeliveryPeople and Products exist only through the test API harness's operator SQL. */
const withoutHarness = !process.env[testSchemaVariable];
const price = '52.00';
/** Three integer digits, so a leak into a log would be recognisable. */
const excessCash = '4271.35';
let productId: string;
let moderator: SyntheticUser;
let courier: SyntheticUser;

beforeAll(async () => {
  productId = await seedProduct(price);
  moderator = await freshUser('refmod', 'MODERATOR');
  courier = await freshUser('aa.dp', 'DELIVERY_PERSON');
}, 120_000);

type Delivery = { version: number; collectedAt: string };

/** Takes a Placed Order to Delivered; answers its version and the Delivered minute. */
async function deliver(orderId: string): Promise<Delivery> {
  const out = await outForDelivery(moderator, courier, orderId);
  const { version } = await recordDelivered(await signedIn(courier), orderId, out);
  const { history } = await staffOrder(moderator, orderId);
  const entry = history.filter((event) => event.status === 'DELIVERED').at(-1);
  if (!entry) throw new Error('the staff history has no Delivered entry');
  return { version, collectedAt: minuteOf(entry.at) };
}

/** The Moderator records `amount` as the cash of a delivery; an amount other than the total needs a `note` (Ticket 42 OD5). */
async function collect(orderId: string, { version, collectedAt }: Delivery, amount: string, note: string | null = null):
  Promise<void> {
  const { payment } = await recordCollection(await signedIn(moderator), orderId, version, { amount, collectedAt, note });
  expect(payment.state === 'COLLECTED' && payment.collected === amount, 'the collection is recorded').toBe(true);
}

async function paymentSeenBy(customer: SyntheticUser, orderId: string): Promise<CustomerPayment> {
  const read = await loadOrderDetail(await signedIn(customer), orderId);
  if (read.kind !== 'found') throw new Error('the Customer does not read the Order');
  return read.order.payment;
}

it.skipIf(withoutHarness)('N-35-01 and N-36-01 an account refund is asked, approved without moving money, recorded as sent and read as refunded; a repeat record is 409', async () => {
  const customer = await freshUser('refcust');
  const { orderId, total } = await placeAccountOrderFor(customer, productId);
  await collect(orderId, await deliver(orderId), total);

  const asked = await requestRefund(await signedIn(customer), orderId, 'Synthetic: box arrived damaged');
  expect(asked.payment.refund?.state, 'the request').toBe('REQUESTED');

  const recorder = recordingFetch();
  const { version } = await staffOrder(moderator, orderId);
  const approved = await reviewRefund(await signedIn(moderator, recorder), orderId, version,
    { outcome: 'APPROVE', amount: total, reason: 'Synthetic: approved in full' });
  expect(recorder.last().headers.get('cache-control'), 'the approval is not cached').toBe('no-store');
  const { payment } = await staffOrder(moderator, orderId);
  expect(payment.state === 'COLLECTED' && payment.collected === total, 'approval is not a refund: still collected')
    .toBe(true);
  const view = await paymentSeenBy(customer, orderId);
  expect(view.refund?.state === 'APPROVED' && view.paid === total, 'the Customer reads APPROVED and the Paid amount')
    .toBe(true);

  const sent = { amount: total, refundedOn: dhakaToday(), reference: `Synthetic-${randomBytes(4).toString('hex')}`,
    note: null };
  const recorded = await recordRefund(await signedIn(moderator, recorder), orderId, approved.version, sent);
  expect(recorder.last().headers.get('cache-control'), 'the record is not cached').toBe('no-store');
  expect(recorded.payment.refunded === total, 'the staff refunded total is the approved amount').toBe(true);
  expect(recorded.payment.refunds.at(-1)?.state, 'the entry is completed').toBe('COMPLETED');

  const staff = await signedIn(moderator, recorder);
  expect(await refusal('the same record again', () => recordRefund(staff, orderId, approved.version, sent)))
    .toEqual({ status: 409, code: 'STALE_UPDATE' });
  expectEnvelope(recorder.last(), 409, 'STALE_UPDATE');
  const after = await paymentSeenBy(customer, orderId);
  expect(after.refunded === total && after.refund?.state === 'REFUNDED', 'the Customer reads it refunded').toBe(true);
}, 300_000);

it.skipIf(withoutHarness)('N-35-01 a guest asks through tracking with the CSRF pair; the same submit without it is refused', async () => {
  const guest = await guestSession();
  const { trackingNumber, guestPassword, total } = await placeGuestOrderFor(guest, productId, price);
  const orderId = await guestOrderId(moderator, trackingNumber);
  await collect(orderId, await deliver(orderId), total);
  expect(await lookupGuestOrder(guest.csrfToken, { trackingNumber, password: guestPassword }, guest.options),
    'the lookup').toBe('opened');

  const reason = 'Synthetic: box arrived damaged';
  expectEnvelope(await send('/api/guest-orders/current/refund-request',
    { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ reason }) },
    guest.options.fetch), 403, 'ACCESS_DENIED');
  const asked = await requestTrackedRefund(guest.csrfToken, reason, guest.options);
  if (asked.kind !== 'found') throw new Error('the guest submit found no access');
  const { refund, canRequestRefund } = asked.order.payment;
  expect(refund?.state === 'REQUESTED' && !canRequestRefund, 'the guest reads REQUESTED').toBe(true);
  expect((await staffOrder(moderator, orderId)).payment.refunds.length, 'exactly one request was written').toBe(1);
}, 300_000);

it.skipIf(withoutHarness)('N-35-01 recording excess cash opens an excess request and voiding the collection withdraws it',
  async () => {
    const customer = await freshUser('refcust');
    const { orderId, total } = await placeAccountOrderFor(customer, productId);
    const delivery = await deliver(orderId);
    await collect(orderId, delivery, minorMoney(moneyMinor(total) + moneyMinor(excessCash)),
      'Synthetic: excess cash counted');

    const opened = await staffOrder(moderator, orderId);
    expect(opened.payment.refunds.length, 'one request was opened').toBe(1);
    const [entry] = opened.payment.refunds;
    expect(entry.source === 'COLLECTION_EXCESS' && entry.state === 'PENDING_REVIEW', 'an excess request is pending')
      .toBe(true);

    await voidCollection(await signedIn(moderator), orderId, opened.version, 'Synthetic: recorded by mistake');
    const { refunds } = (await staffOrder(moderator, orderId)).payment;
    expect(refunds.length === 1 && refunds[0].state === 'WITHDRAWN', 'the excess request is withdrawn').toBe(true);
  }, 300_000);
