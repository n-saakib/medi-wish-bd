import { randomBytes, randomInt, randomUUID } from 'node:crypto';
import { expect, it } from 'vitest';
import { putCartLine } from '../src/lib/accountCart';
import { createCatalogClient } from '../src/lib/catalog';
import { checkoutTotal, loadDeliveryFee, placeAccountOrder } from '../src/lib/checkout';
import { loadOrderDetail, loadOrderPage } from '../src/lib/orders';
import { createSessionClient, type SessionClient } from '../src/lib/session';
import { registerUser } from '../src/lib/user';
import { grantRole, testSchemaVariable } from './browser/testApi';

// Ticket 33 at the real API in plain Node (plan 8.4): the history routes refuse an anonymous caller, list and read an
// Order the caller just placed, and answer an unknown id with the bounded 404. Written test-first on 2026-12-07: until
// T4 wires the routes the anonymous list already answers 401 (deny by default), and the placement test fails at its
// first list read.

const listPath = '/api/user/me/orders';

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

type Answer = { status: number; cacheControl: string; requestId: string | null; body: Record<string, unknown> };

/** One Bearer GET through the real session client, read as status, headers and JSON body. */
function read(session: SessionClient, path: string): Promise<Answer> {
  return session.authenticatedFetch(path, { method: 'GET' }, async (response) => ({
    status: response.status, cacheControl: response.headers.get('cache-control') ?? '',
    requestId: response.headers.get('x-request-id'), body: await response.json() as Record<string, unknown>,
  }));
}

/** The bounded envelope: exactly `code`, `message` and `requestId`, correlated and `no-store`. */
function expectEnvelope(answer: Answer, status: number, code: string): void {
  expect(answer.status).toBe(status);
  expect(answer.cacheControl).toContain('no-store');
  expect(Object.keys(answer.body).sort()).toEqual(['code', 'message', 'requestId']);
  expect(answer.body.code).toBe(code);
  expect(answer.body.requestId).toBe(answer.requestId);
}

it('ticket 33: the history list refuses a caller without a Bearer token with the bounded 401', async () => {
  const response = await fetch(new URL(listPath, apiBase()));
  expectEnvelope({
    status: response.status, cacheControl: response.headers.get('cache-control') ?? '',
    requestId: response.headers.get('x-request-id'), body: await response.json() as Record<string, unknown>,
  }, 401, 'AUTHENTICATION_REQUIRED');
});

/** Products exist only through staff routes, and staff only through the harness's operator SQL (`grantRole`). */
it.skipIf(!process.env[testSchemaVariable])('ticket 33: a placed account Order is listed and read; an unknown id is a bounded 404', async () => {
  const baseUrl = apiBase();
  const admin = syntheticUser('ohadmin');
  const customer = syntheticUser('ohcust');
  await registerUser(admin, { baseUrl });
  await registerUser(customer, { baseUrl });
  grantRole(admin.username, 'ADMIN');

  const catalog = createCatalogClient(await signedIn(admin));
  const category = await catalog.createCategory({ id: randomUUID(), name: `History IT ${randomBytes(4).toString('hex')}` });
  const draft = {
    id: randomUUID(), kind: 'EQUIPMENT' as const, name: `Synthetic scale ${randomBytes(4).toString('hex')}`,
    brandName: null, genericName: null, dosageForm: null, manufacturer: 'Synthetic Care', categoryId: category.id,
    saleUnit: '1 piece', description: null, requireValidation: false,
  };
  const created = await catalog.createProduct(draft);
  const priced = await catalog.updatePricing(created.id, { sellingPrice: '42.50', mrp: null, version: created.version });
  const { id, kind, ...fields } = draft;
  expect([id, kind]).toEqual([created.id, 'EQUIPMENT']);
  await catalog.updateProduct(created.id, { ...fields, active: true, version: priced.version });

  const session = await signedIn(customer);
  const cart = await putCartLine(session, created.id, 1);
  const fee = await loadDeliveryFee(undefined, { baseUrl });
  const total = checkoutTotal(cart.cart.summary.items, fee);
  const placed = await placeAccountOrder(session, {
    placementId: randomUUID(), paymentMethod: 'COD', lines: [{ productId: created.id, quantity: 1 }], expectedTotal: total,
    address: { recipientName: 'Synthetic Recipient', mobile: `017${randomInt(10_000_000, 100_000_000)}`,
      addressLine: 'House 1, Road 2, Synthetic Area', city: 'Dhaka' },
  });
  if (placed.kind !== 'placed') throw new Error(`Expected a new Order, got ${placed.kind}`);

  // A fresh session for the reads: the placement session's 10 s access token may have lapsed.
  const reader = await signedIn(customer);
  const list = await read(reader, listPath);
  expect(list.status).toBe(200);
  expect(list.cacheControl).toContain('no-store');
  expect(list.requestId).toBeTruthy();
  expect(list.body).toMatchObject({ page: 0, size: 20, totalItems: 1 });
  const items = list.body.items as { id: string; trackingNumber: string; status: string; total: string }[];
  expect(items).toHaveLength(1);
  expect(items[0]).toMatchObject({ trackingNumber: placed.order.trackingNumber, status: 'PLACED', total });

  const detail = await read(reader, `${listPath}/${items[0].id}`);
  expect(detail.status).toBe(200);
  expect(detail.cacheControl).toContain('no-store');
  expect(detail.body).toMatchObject({ id: items[0].id, trackingNumber: placed.order.trackingNumber, paymentMethod: 'COD',
    summary: { items: cart.cart.summary.items, deliveryFee: fee, total } });

  // The same answers through the app's strict projections, so a renamed or added key fails here, not only in a browser.
  const projected = await loadOrderPage(reader, 0);
  expect(projected).toMatchObject({ page: 0, size: 20, totalItems: 1 });
  expect(projected.items).toEqual([{ id: items[0].id, trackingNumber: placed.order.trackingNumber, status: 'PLACED',
    placedAt: expect.any(String), total }]);
  const found = await loadOrderDetail(reader, items[0].id);
  if (found.kind !== 'found') throw new Error(`Expected the Order, got ${found.kind}`);
  expect(found.order).toMatchObject({ trackingNumber: placed.order.trackingNumber, paymentMethod: 'COD',
    delivery: { recipientName: 'Synthetic Recipient', addressLine: 'House 1, Road 2, Synthetic Area', city: 'Dhaka' } });

  expectEnvelope(await read(reader, `${listPath}/${randomUUID()}`), 404, 'NOT_FOUND');
});
