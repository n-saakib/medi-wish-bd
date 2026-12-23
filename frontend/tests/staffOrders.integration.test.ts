import { randomBytes } from 'node:crypto';
import { beforeAll, expect, it } from 'vitest';
import type { SessionClient } from '../src/lib/session';
import {
  approveStaffOrder, cancelStaffOrder, confirmStaffOrder, loadStaffOrderDetail, loadStaffOrderPage, rejectStaffOrder,
  reviseStaffOrder, type StaffOrderDetail, type StaffOrderFilter, type StaffOrderItem,
} from '../src/lib/staffOrders';
import { testSchemaVariable } from './browser/testApi';
import {
  expectEnvelope, freshUser, placeAccountOrderFor, recordingFetch, refusal, seedProduct, signedIn, staffOrder,
  type Recorder, type SyntheticUser,
} from './integrationSupport';

// Ticket 34 (N-34-01), Ticket 37 (N-37-01) and Ticket 39 (N-39-01, IT-39-02) at the real API.

/** Staff and Products exist only through the test API harness's operator SQL. */
const withoutHarness = !process.env[testSchemaVariable];
let productId: string;
let customer: SyntheticUser;
let moderator: SyntheticUser;

beforeAll(async () => {
  productId = await seedProduct('44.00');
  customer = await freshUser('socust');
  moderator = await freshUser('somod', 'MODERATOR');
}, 30_000);

/** Pages a queue tab from page 0 to the Order with `trackingNumber`. */
async function findListed(session: SessionClient, recorder: Recorder, filter: StaffOrderFilter, trackingNumber: string):
  Promise<StaffOrderItem> {
  for (let page = 0; ; page += 1) {
    const { items, page: answered, size, totalItems } = await loadStaffOrderPage(session, filter, page);
    expect(recorder.last().headers.get('cache-control'), 'the queue page is not cached').toBe('no-store');
    expect([answered, size]).toEqual([page, 20]);
    expect(items.length).toBeLessThanOrEqual(20);
    const found = items.find((item) => item.trackingNumber === trackingNumber);
    if (found) return found;
    if ((page + 1) * size >= totalItems) throw new Error(`the Order is not listed under ${filter}`);
  }
}

// Only these figures of a detail are compared: a failure must not print its Tracking Number or delivery contact.
const figures = ({ id, status, version }: StaffOrderDetail) => [id, status, version];

it.skipIf(withoutHarness)('N-34-01 a Moderator finds, confirms and re-reads an Order; a stale confirm is a bounded 409',
  async () => {
    const { orderId, trackingNumber } = await placeAccountOrderFor(customer, productId);
    const recorder = recordingFetch();
    const found = await findListed(await signedIn(moderator, recorder), recorder, 'PLACED', trackingNumber);
    expect([found.id, found.status]).toEqual([orderId, 'PLACED']);

    const session = await signedIn(moderator, recorder);
    const opened = await loadStaffOrderDetail(session, orderId);
    expect(recorder.last().headers.get('cache-control'), 'the detail is not cached').toBe('no-store');
    if (opened.kind !== 'found') throw new Error('the staff detail read found no Order');
    expect([...figures(opened.order), opened.order.orderType]).toEqual([orderId, 'PLACED', 0, 'ACCOUNT']);
    expect(opened.order.trackingNumber === trackingNumber, 'the detail of the listed Order').toBe(true);

    expect(figures(await confirmStaffOrder(session, orderId, 0))).toEqual([orderId, 'CONFIRMED', 1]);
    const reread = await staffOrder(moderator, orderId);
    expect(figures(reread)).toEqual([orderId, 'CONFIRMED', 1]);
    expect(reread.history.map((entry) => entry.status)).toEqual(['PLACED', 'CONFIRMED']);
    expect(reread.history[1].actor === moderator.username, 'the confirmation names the Moderator').toBe(true);

    const again = await signedIn(moderator, recorder);
    expect(await refusal('the stale confirm', () => confirmStaffOrder(again, orderId, 0)))
      .toEqual({ status: 409, code: 'STALE_UPDATE' });
    expectEnvelope(recorder.last(), 409, 'STALE_UPDATE');

    const reason = `Synthetic reason ${randomBytes(3).toString('hex')}`;
    const cancelled = await cancelStaffOrder(again, orderId, 1, reason);
    expect(figures(cancelled)).toEqual([orderId, 'CANCELLED', 2]);
    const last = cancelled.history.at(-1);
    expect([last?.status, last?.note === reason, last?.actor === moderator.username],
      'the cancellation entry has the reason and the Moderator').toEqual(['CANCELLED', true, true]);
  }, 120_000);

it.skipIf(withoutHarness)('N-37-01 a Moderator is refused a blank reason and approves a flagged Order', async () => {
  const flagged = await seedProduct('52.00', { requireValidation: true });
  const { orderId, trackingNumber } = await placeAccountOrderFor(customer, flagged);
  const recorder = recordingFetch();
  const found = await findListed(await signedIn(moderator, recorder), recorder, 'REVIEW', trackingNumber);
  expect([found.id, found.status, found.review]).toEqual([orderId, 'PLACED', 'PENDING']);
  const opened = await staffOrder(moderator, orderId);
  expect([opened.status, opened.review, opened.reviews.length]).toEqual(['PLACED', 'PENDING', 0]);
  const { version } = opened;

  const session = await signedIn(moderator, recorder);
  expect(await refusal('the blank reason', () => rejectStaffOrder(session, orderId, version, ' \t \n ')))
    .toEqual({ status: 400, code: 'INVALID_REQUEST' });
  expectEnvelope(recorder.last(), 400, 'INVALID_REQUEST');

  const approved = await approveStaffOrder(session, orderId, version);
  expect(recorder.last().headers.get('cache-control'), 'the approval is not cached').toBe('no-store');
  expect([...figures(approved), approved.review]).toEqual([orderId, 'PLACED', version + 1, 'APPROVED']);
  expect(approved.reviews.map((entry) => [entry.decision, entry.contentsRevision, entry.reason]))
    .toEqual([['APPROVED', 1, null]]);
  expect(approved.reviews[0].actor === moderator.username, 'the approval names the Moderator').toBe(true);
}, 120_000);

it.skipIf(withoutHarness)('N-39-01 a Moderator reduces a line from 3 packs to 2', async () => {
  const { orderId } = await placeAccountOrderFor(customer, productId, 3);
  const { version } = await staffOrder(moderator, orderId);
  const note = `Synthetic agreement ${randomBytes(3).toString('hex')}`;
  const recorder = recordingFetch();
  const revised = await reviseStaffOrder(await signedIn(moderator, recorder), orderId, version,
    [{ line: 1, quantity: 2 }], note);
  expect(recorder.last().headers.get('cache-control'), 'the revision is not cached').toBe('no-store');
  expect([revised.id, revised.revision, revised.version]).toEqual([orderId, 2, version + 1]);
  expect([revised.lines[0].quantity, revised.lines[0].originalQuantity], 'the line went from 3 to 2').toEqual([2, 3]);

  // The saved revision, read again: after a lost answer the revise action compares exactly these.
  const { revisions } = await staffOrder(moderator, orderId);
  expect(revisions.length).toBe(1);
  const [saved] = revisions;
  expect([saved.actor === moderator.username, saved.note === note], 'the Moderator and the note as sent')
    .toEqual([true, true]);
  expect(saved.changes).toEqual([{ line: 1, from: 3, to: 2 }]);
}, 120_000);
