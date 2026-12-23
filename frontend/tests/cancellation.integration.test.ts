import { randomBytes } from 'node:crypto';
import { expect, it } from 'vitest';
import { cancelOrder } from '../src/lib/orders';
import { addCoordinationNote, recordCancellationRequest } from '../src/lib/staffOrders';
import { cancellationCutoffs, loadCancellationCutoff, saveCancellationCutoff } from '../src/lib/storeSettings';
import { testSchemaVariable } from './browser/testApi';
import {
  expectEnvelope, freshUser, outForDelivery, placeAccountOrderFor, recordingFetch, seedProduct, signedIn,
} from './integrationSupport';

// Ticket 38 (N-38-01) and Ticket 43 (N-43-01) at the real API.

/** Staff, DeliveryPeople and Products exist only through the test API harness's operator SQL. */
const withoutHarness = !process.env[testSchemaVariable];

it.skipIf(withoutHarness)('N-38-01 only the owner cancels a Placed Order', async () => {
  const productId = await seedProduct('52.00');
  const customer = await freshUser('cxlcust');
  const other = await freshUser('cxlother');
  const { orderId } = await placeAccountOrderFor(customer, productId);

  const recorder = recordingFetch();
  const refused = await cancelOrder(await signedIn(other, recorder), orderId);
  expect(refused.kind, 'another Customer finds no Order').toBe('notFound');
  expectEnvelope(recorder.last(), 404, 'NOT_FOUND');

  const cancelled = await cancelOrder(await signedIn(customer, recorder), orderId);
  if (cancelled.kind !== 'found') throw new Error('the owner\'s cancel found no Order');
  const { id, status, cancellation } = cancelled.order;
  expect([id, status, cancellation]).toEqual([orderId, 'CANCELLED', 'NONE']);
  expect(recorder.last().headers.get('cache-control'), 'the cancel is not cached').toBe('no-store');
  expect('version' in recorder.last().body, 'a customer view carries no version').toBe(false);
}, 120_000);

it.skipIf(withoutHarness)('N-43-01 a Moderator records a cancellation request on an Order out for delivery', async () => {
  const productId = await seedProduct('52.00');
  const customer = await freshUser('reqcust');
  const moderator = await freshUser('reqmod', 'MODERATOR');
  const courier = await freshUser('aa.dp', 'DELIVERY_PERSON');
  const { orderId } = await placeAccountOrderFor(customer, productId);
  const version = await outForDelivery(moderator, courier, orderId);

  const recorder = recordingFetch();
  const staff = await signedIn(moderator, recorder);
  const requested = await recordCancellationRequest(staff, orderId, version, 'CUSTOMER_REQUEST',
    `Synthetic request ${randomBytes(3).toString('hex')}`);
  expect(recorder.last().headers.get('cache-control'), 'the request is not cached').toBe('no-store');
  expect([requested.id, requested.status, requested.version]).toEqual([orderId, 'OUT_FOR_DELIVERY', version + 1]);
  const request = requested.cancellationRequest;
  expect([request?.reason, request?.outcome, request?.notes.length]).toEqual(['CUSTOMER_REQUEST', null, 0]);

  const note = `Synthetic coordination ${randomBytes(3).toString('hex')}`;
  const noted = await addCoordinationNote(staff, orderId, requested.version, note);
  expect([noted.status, noted.version]).toEqual(['OUT_FOR_DELIVERY', version + 2]);
  const notes = noted.cancellationRequest?.notes ?? [];
  expect(notes.map((entry) => [entry.note === note, entry.actor === moderator.username]),
    'one note with its text and the Moderator').toEqual([[true, true]]);
}, 120_000);

it.skipIf(withoutHarness)('N-38-01 an Admin changes the cancellation cutoff and the change is recorded', async () => {
  const admin = await freshUser('cutadmin', 'ADMIN');
  const session = await signedIn(admin);
  const { cutoff: first } = await loadCancellationCutoff(session);
  const other = cancellationCutoffs.find((value) => value !== first)!;
  // One global setting: the first value is put back, also after a failure.
  try {
    const saved = await saveCancellationCutoff(session, other);
    expect(saved.cutoff).toBe(other);
    const [change] = saved.changes;
    expect([change?.oldCutoff, change?.newCutoff, change?.actor]).toEqual([first, other, admin.username]);
    expect(await loadCancellationCutoff(session)).toEqual(saved);
  } finally {
    await saveCancellationCutoff(await signedIn(admin), first);
  }
}, 120_000);
