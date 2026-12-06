import { randomBytes, randomInt, randomUUID } from 'node:crypto';
import { expect, it } from 'vitest';
import { loadAccountCart, putCartLine } from '../src/lib/accountCart';
import { ApiError, apiRequest, endpoint } from '../src/lib/api';
import { createCatalogClient } from '../src/lib/catalog';
import {
  checkoutTotal, loadDeliveryFee, openGuestCheckout, placeAccountOrder, trackingNumberPattern, type PlacementBody,
} from '../src/lib/checkout';
import { createSessionClient, type SessionClient } from '../src/lib/session';
import { registerUser } from '../src/lib/user';
import { grantRole, illustrativeDeliveryFee, testSchemaVariable } from './browser/testApi';

function apiBase(): string {
  const baseUrl = process.env.MEDI_WISH_API_URL;
  if (!baseUrl) throw new Error('Set MEDI_WISH_API_URL to the running test backend before integration tests.');
  return baseUrl;
}

function syntheticUser(prefix: string) {
  return { username: `${prefix}.${randomBytes(4).toString('hex')}`, mobile: `018${randomInt(10_000_000, 100_000_000)}`,
    password: `Synthetic-${randomBytes(8).toString('hex')}` };
}

/** A fresh sign-in per phase: Node fetch keeps no refresh cookie, and the test API's access tokens live 10 s. */
async function signedIn(user: { username: string; password: string }): Promise<SessionClient> {
  const session = createSessionClient({ baseUrl: apiBase() });
  await session.signIn(user.username, user.password);
  return session;
}

/** Sends the real client's request without any Bearer token, so the API itself answers the anonymous call. */
function anonymousSession(baseUrl: string): Pick<SessionClient, 'authenticatedFetch'> {
  return { authenticatedFetch: (path, init, readResponse) => apiRequest(fetch, endpoint(path, baseUrl), init, readResponse) };
}

/** The bounded envelope: exactly `code`, `message` and `requestId`, correlated, `no-store`, without the request. */
async function expectEnvelope(response: Response, status: number, code: string, sent: string[]): Promise<void> {
  expect(response.status).toBe(status);
  expect(response.headers.get('cache-control')).toContain('no-store');
  const text = await response.text();
  for (const value of sent) expect(text).not.toContain(value);
  const body = JSON.parse(text) as Record<string, unknown>;
  expect(Object.keys(body).sort()).toEqual(['code', 'message', 'requestId']);
  expect(body.code).toBe(code);
  expect(body.requestId).toBe(response.headers.get('x-request-id'));
}

function placementBody(productId: string, expectedTotal: string): PlacementBody {
  return {
    placementId: randomUUID(), paymentMethod: 'COD', lines: [{ productId, quantity: 2 }], expectedTotal,
    address: { recipientName: 'Synthetic Recipient', mobile: `017${randomInt(10_000_000, 100_000_000)}`,
      addressLine: 'House 1, Road 2, Synthetic Area', city: 'Dhaka' },
  };
}

it('ticket 25: the real client reads the Delivery Fee, and the refusals are bounded envelopes', async () => {
  const baseUrl = apiBase();
  const fee = await loadDeliveryFee(undefined, { baseUrl });
  expect(fee).toMatch(/^\d{1,11}\.\d{2}$/);
  if (process.env[testSchemaVariable]) expect(fee).toBe(illustrativeDeliveryFee);

  const productId = randomUUID();
  const body = placementBody(productId, checkoutTotal('10.00', fee));
  const anonymous = await fetch(new URL('/api/user/me/orders', baseUrl), {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
  });
  await expectEnvelope(anonymous, 401, 'AUTHENTICATION_REQUIRED', [body.placementId, productId]);
  const unsigned = await placeAccountOrder(anonymousSession(baseUrl), body).catch((reason: unknown) => reason);
  expect(unsigned).toBeInstanceOf(ApiError);
  expect(unsigned).toMatchObject({ code: 'AUTHENTICATION_REQUIRED', status: 401 });

  const forgedToken = randomBytes(16).toString('hex');
  const noPair = await fetch(new URL('/api/checkout/guest-binding', baseUrl), {
    method: 'POST', headers: { 'X-XSRF-TOKEN': forgedToken },
  });
  await expectEnvelope(noPair, 403, 'ACCESS_DENIED', [forgedToken]);
  expect(noPair.headers.get('set-cookie') ?? '').not.toContain('MW_GUEST_CHECKOUT');
  await expect(openGuestCheckout(forgedToken, { baseUrl })).rejects.toMatchObject({ code: 'ACCESS_DENIED', status: 403 });
});

/** Products exist only through staff routes, and staff only through the harness's operator SQL (`grantRole`). */
it.skipIf(!process.env[testSchemaVariable])('ticket 25: an account placement maps 201 and then a 200 replay through the real client', async () => {
  const baseUrl = apiBase();
  const admin = syntheticUser('coadmin');
  const customer = syntheticUser('cocust');
  await registerUser(admin, { baseUrl });
  await registerUser(customer, { baseUrl });
  grantRole(admin.username, 'ADMIN');

  const catalog = createCatalogClient(await signedIn(admin));
  const category = await catalog.createCategory({ id: randomUUID(), name: `Checkout IT ${randomBytes(4).toString('hex')}` });
  const draft = {
    id: randomUUID(), kind: 'EQUIPMENT' as const, name: `Synthetic thermometer ${randomBytes(4).toString('hex')}`,
    brandName: null, genericName: null, dosageForm: null, manufacturer: 'Synthetic Care', categoryId: category.id,
    saleUnit: '1 piece', description: null, requireValidation: false,
  };
  const created = await catalog.createProduct(draft);
  const priced = await catalog.updatePricing(created.id, { sellingPrice: '42.50', mrp: null, version: created.version });
  const { id, kind, ...fields } = draft;
  expect([id, kind]).toEqual([created.id, 'EQUIPMENT']);
  expect((await catalog.updateProduct(created.id, { ...fields, active: true, version: priced.version })).status).toBe('ACTIVE');

  const session = await signedIn(customer);
  const cart = await putCartLine(session, created.id, 2);
  expect(cart.cart.summary.items).toBe('85.00');
  const fee = await loadDeliveryFee(undefined, { baseUrl });
  const total = checkoutTotal(cart.cart.summary.items, fee);
  const body = placementBody(created.id, total);

  const placed = await placeAccountOrder(session, body);
  if (placed.kind !== 'placed') throw new Error(`Expected a new Order, got ${placed.kind}`);
  expect(placed.guestPassword).toBeNull();
  expect(placed.order).toMatchObject({ status: 'PLACED', paymentMethod: 'COD',
    summary: { items: '85.00', saving: '0.00', deliveryFee: fee, total } });
  expect(placed.order.trackingNumber).toMatch(trackingNumberPattern);
  expect((await loadAccountCart(session)).cart.lines).toEqual([]);

  const replay = await placeAccountOrder(session, body);
  if (replay.kind !== 'replayed') throw new Error(`Expected a replay, got ${replay.kind}`);
  expect(replay).not.toHaveProperty('guestPassword');
  const { placedAt, ...stored } = placed.order;
  expect(replay.order).toMatchObject(stored);
  expect(Date.parse(replay.order.placedAt)).toBe(Date.parse(placedAt));
});
