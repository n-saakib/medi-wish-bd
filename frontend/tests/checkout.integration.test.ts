import { randomUUID } from 'node:crypto';
import { expect, it } from 'vitest';
import {
  deleteCartLine, loadAccountCart, markCartPricesSeen, mergeGuestCart, putCartLine, type AccountCart,
} from '../src/lib/accountCart';
import { ApiError } from '../src/lib/api';
import {
  checkoutTotal, loadDeliveryFee, placeAccountOrder, trackingNumberPattern, type PlacementBody,
} from '../src/lib/checkout';
import { loadOrderDetail, loadOrderPage } from '../src/lib/orders';
import { illustrativeDeliveryFee, testSchemaVariable } from './browser/testApi';
import {
  apiBase, expectEnvelope, freshUser, placeAccountOrderFor, recordingFetch, seedProduct, signedIn, syntheticAddress,
} from './integrationSupport';

// The account cart, checkout and Order history clients against the packaged API. The refusals without a session or a
// guest binding are in refusals.integration.test.ts; Products need the harness's staff roles.

const inHarness = Boolean(process.env[testSchemaVariable]);

const emptyCart = (cart: AccountCart['cart']) => {
  expect(cart.lines).toEqual([]);
  expect(cart.summary).toEqual({ items: '0.00', saving: '0.00', availableLines: 0, unavailableLines: 0 });
  expect(cart.pricedOn).toMatch(/^\d{4}-\d{2}-\d{2}$/);
};

it('ticket 24: a signed-in Customer reads, merges into and commands an empty account cart through the real client', async () => {
  const session = await signedIn(await freshUser('cart'));

  const loaded = await loadAccountCart(session);
  emptyCart(loaded.cart);
  expect(loaded.seenPrices).toEqual([]);
  expect(loaded.accountState).toBe('ACTIVE');
  expect(loaded.merge).toBeNull();

  const unlisted = randomUUID();
  const notFound = await putCartLine(session, unlisted, 1).catch((reason: unknown) => reason);
  expect(notFound).toBeInstanceOf(ApiError);
  expect(notFound).toMatchObject({ code: 'NOT_FOUND', status: 404 });
  expect((notFound as Error).message).not.toContain(unlisted);

  const mergeId = randomUUID();
  const merged = await mergeGuestCart(session, mergeId, [{ productId: unlisted, quantity: 2 }]);
  emptyCart(merged.cart);
  expect(merged.merge).toEqual({
    mergeId, replayed: false, merged: [], capped: [], notMerged: [{ productId: unlisted, reason: 'UNAVAILABLE' }],
  });
  const replay = await mergeGuestCart(session, mergeId, [{ productId: unlisted, quantity: 2 }]);
  expect(replay.merge).toEqual({ ...merged.merge, replayed: true });
  emptyCart(replay.cart);

  const deleted = await deleteCartLine(session, unlisted);
  emptyCart(deleted.cart);
  expect(deleted.merge).toBeNull();
  const seen = await markCartPricesSeen(session);
  emptyCart(seen.cart);
  expect(seen.seenPrices).toEqual([]);
  expect(await loadAccountCart(session)).toEqual(seen);
});

it.skipIf(!inHarness)('ticket 25: an account placement maps 201 and then a 200 replay through the real client', async () => {
  const productId = await seedProduct('42.50');
  const session = await signedIn(await freshUser('cocust'));
  const cart = await putCartLine(session, productId, 2);
  expect(cart.cart.summary.items).toBe('85.00');
  const fee = await loadDeliveryFee(undefined, { baseUrl: apiBase() });
  expect(fee).toMatch(/^\d{1,11}\.\d{2}$/);
  expect(fee).toBe(illustrativeDeliveryFee);
  const total = checkoutTotal(cart.cart.summary.items, fee);
  const body: PlacementBody = {
    placementId: randomUUID(), paymentMethod: 'COD', lines: [{ productId, quantity: 2 }], expectedTotal: total,
    address: syntheticAddress(),
  };

  const placed = await placeAccountOrder(session, body);
  if (placed.kind !== 'placed') throw new Error(`Expected a new Order, got ${placed.kind}`);
  expect(placed.guestPassword === null, 'no password for an account').toBe(true);
  expect(placed.order).toMatchObject({ status: 'PLACED', paymentMethod: 'COD',
    summary: { items: '85.00', saving: '0.00', deliveryFee: fee, total } });
  expect(trackingNumberPattern.test(placed.order.trackingNumber), 'the Tracking Number format').toBe(true);
  expect((await loadAccountCart(session)).cart.lines).toEqual([]);

  const replay = await placeAccountOrder(session, body);
  if (replay.kind !== 'replayed') throw new Error(`Expected a replay, got ${replay.kind}`);
  expect('guestPassword' in replay, 'a password on the replay').toBe(false);
  const { placedAt, trackingNumber, ...stored } = placed.order;
  expect(replay.order.trackingNumber === trackingNumber, 'the replay is the same Order').toBe(true);
  expect(replay.order).toMatchObject(stored);
  expect(Date.parse(replay.order.placedAt)).toBe(Date.parse(placedAt));
});

it.skipIf(!inHarness)('ticket 33: a placed account Order is listed and read; an unknown id is a bounded 404', async () => {
  const productId = await seedProduct('42.50');
  const customer = await freshUser('ohcust');
  const { orderId, trackingNumber, total } = await placeAccountOrderFor(customer, productId);
  expect(total).toBe(checkoutTotal('42.50', illustrativeDeliveryFee));

  const recorder = recordingFetch();
  const reader = await signedIn(customer, recorder);
  const expectUncachedSuccess = (step: string) => {
    const answer = recorder.last();
    expect(answer.status, step).toBe(200);
    expect(answer.headers.get('cache-control'), step).toContain('no-store');
    expect(answer.headers.get('x-request-id'), step).toBeTruthy();
  };

  const page = await loadOrderPage(reader, 0);
  expectUncachedSuccess('the history read');
  expect(page).toMatchObject({ page: 0, size: 20, totalItems: 1 });
  expect(page.items).toHaveLength(1);
  const { trackingNumber: listed, ...item } = page.items[0];
  expect(listed === trackingNumber, 'the listed Tracking Number').toBe(true);
  expect(item).toEqual({ id: orderId, status: 'PLACED', placedAt: expect.any(String), total });

  const found = await loadOrderDetail(reader, orderId);
  expectUncachedSuccess('the detail read');
  if (found.kind !== 'found') throw new Error(`Expected the Order, got ${found.kind}`);
  expect(found.order.trackingNumber === trackingNumber, 'the detail Tracking Number').toBe(true);
  expect(found.order).toMatchObject({ id: orderId, paymentMethod: 'COD',
    summary: { items: '42.50', deliveryFee: illustrativeDeliveryFee, total },
    delivery: { recipientName: 'Synthetic Recipient', addressLine: 'House 1, Road 2, Synthetic Area', city: 'Dhaka' } });

  expect(await loadOrderDetail(reader, randomUUID())).toEqual({ kind: 'notFound' });
  expectEnvelope(recorder.last(), 404, 'NOT_FOUND');
});
