import { randomBytes, randomInt, randomUUID } from 'node:crypto';
import { expect, it } from 'vitest';
import { putCartLine } from '../src/lib/accountCart';
import { createCatalogClient } from '../src/lib/catalog';
import { checkoutTotal, loadDeliveryFee, placeAccountOrder } from '../src/lib/checkout';
import { createSessionClient } from '../src/lib/session';
import { registerUser } from '../src/lib/user';
import { awaitDeliveryState } from './browser/notificationStatus';
import { seedDeliveryOutcome } from './browser/notificationFailureSeeds';
import { checkedTarget, grantRole, psql, testSchemaVariable } from './browser/testApi';

/**
 * N-52-01 (Sanity, failure path, e2e plan 7.3): the staff customer-messages read over `fetch` against the running
 * test backend. The harness-free half needs no SQL; the harness half seeds the failure with the Ticket 52 stand-in
 * (`seedDeliveryOutcome`), because the jar's `capture` provider always accepts. Written test-first on 2026-12-10.
 * Messages name steps, never a Tracking Number, id, password or recipient.
 */
/** Set only under the test API harness, which owns the operator SQL (`grantRole`) the account journey needs. */
const schema = process.env[testSchemaVariable];

function apiBase(): string {
  const baseUrl = process.env.MEDI_WISH_API_URL;
  if (!baseUrl) throw new Error('Set MEDI_WISH_API_URL to the running test backend before integration tests.');
  return baseUrl;
}

type SyntheticUser = { username: string; mobile: string; email: string; password: string };

function syntheticUser(prefix: string): SyntheticUser {
  const suffix = randomBytes(4).toString('hex');
  return { username: `${prefix}.${suffix}`, mobile: `018${randomInt(10_000_000, 100_000_000)}`,
    email: `${prefix}.${suffix}@example.test`, password: `Synthetic-${randomBytes(8).toString('hex')}` };
}

/** A fresh access token: Node fetch keeps no refresh cookie, and the test API's access tokens live 10 s. */
async function accessToken(user: SyntheticUser): Promise<string> {
  return (await createSessionClient({ baseUrl: apiBase() }).signIn(user.username, user.password)).accessToken;
}

/**
 * Places one account Order through the real clients: an Admin (granted by operator SQL) creates and prices an Equipment
 * Product, and the Customer puts it in the account cart and places it. Returns the Tracking Number.
 */
async function placeOrderAsCustomer(baseUrl: string, customer: SyntheticUser): Promise<string> {
  const admin = syntheticUser('ntadmin');
  await registerUser(admin, { baseUrl });
  grantRole(admin.username, 'ADMIN');
  const staff = createSessionClient({ baseUrl });
  await staff.signIn(admin.username, admin.password);
  const catalog = createCatalogClient(staff);
  const category = await catalog.createCategory({ id: randomUUID(), name: `Notify IT ${randomBytes(4).toString('hex')}` });
  const draft = {
    id: randomUUID(), kind: 'EQUIPMENT' as const, name: `Synthetic scale ${randomBytes(4).toString('hex')}`,
    brandName: null, genericName: null, dosageForm: null, manufacturer: 'Synthetic Care', categoryId: category.id,
    saleUnit: '1 piece', description: null, requireValidation: false,
  };
  const created = await catalog.createProduct(draft);
  const priced = await catalog.updatePricing(created.id, { sellingPrice: '36.00', mrp: null, version: created.version });
  const { id, kind, ...fields } = draft;
  expect([id, kind]).toEqual([created.id, 'EQUIPMENT']);
  expect((await catalog.updateProduct(created.id, { ...fields, active: true, version: priced.version })).status)
    .toBe('ACTIVE');

  const session = createSessionClient({ baseUrl });
  await session.signIn(customer.username, customer.password);
  const cart = await putCartLine(session, created.id, 1);
  const placed = await placeAccountOrder(session, {
    placementId: randomUUID(), paymentMethod: 'COD', lines: [{ productId: created.id, quantity: 1 }],
    expectedTotal: checkoutTotal(cart.cart.summary.items, await loadDeliveryFee(undefined, { baseUrl })),
    address: { recipientName: 'Synthetic Recipient', mobile: `017${randomInt(10_000_000, 100_000_000)}`,
      addressLine: 'House 1, Road 2, Synthetic Area', city: 'Dhaka' },
  });
  if (placed.kind !== 'placed') throw new Error(`Expected a new Order, got ${placed.kind}`);
  return placed.order.trackingNumber;
}


const plainBodyKeys = ['code', 'message', 'requestId'];
const messagesPath = (orderId: string) => `/api/staff/orders/${orderId}/customer-messages`;

async function get(baseUrl: string, path: string, token?: string): Promise<{ response: Response; text: string; body: unknown }> {
  const response = await fetch(`${baseUrl}${path}`, { headers: token ? { Authorization: `Bearer ${token}` } : {} });
  const text = await response.text();
  let body: unknown = null;
  try { body = JSON.parse(text); } catch { body = null; }
  return { response, text, body };
}

/** The bounded error envelope: exactly `code`, `message`, `requestId` (echoing `X-Request-ID`), and `no-store`. */
function expectBounded(read: { response: Response; body: unknown }, status: number, code: string): void {
  expect(read.response.status).toBe(status);
  expect(read.response.headers.get('cache-control')).toContain('no-store');
  const requestId = read.response.headers.get('x-request-id');
  expect(requestId).toMatch(/^[A-Za-z0-9_-]{1,64}$/);
  const body = read.body as Record<string, unknown>;
  expect(Object.keys(body).sort()).toEqual(plainBodyKeys);
  expect(body).toMatchObject({ code, requestId });
}

/** The Order id behind a Tracking Number, by operator SQL (harness only). */
function orderIdBehind(trackingNumber: string): string {
  if (!/^MW-[0-9A-HJKMNP-TV-Z]{4}-[0-9A-HJKMNP-TV-Z]{4}$/.test(trackingNumber)) throw new Error('Expected a Tracking Number');
  const id = psql(`SELECT id FROM ${checkedTarget('orderIdBehind')}.orders WHERE tracking_number = '${trackingNumber}';`);
  if (!/^[0-9a-f-]{36}$/i.test(id)) throw new Error('No Order found');
  return id.toLowerCase();
}

/**
 * Runs against any API, harness or not: a random Order id without a Bearer is `401`, and a freshly registered Customer
 * is `403`; both bodies are the bounded envelope with `no-store`, before any lookup.
 */
it('N-52-01 the customer-messages read refuses an anonymous caller and a Customer (denied path)', async () => {
  const baseUrl = apiBase();
  const orderId = randomUUID();
  expectBounded(await get(baseUrl, messagesPath(orderId)), 401, 'AUTHENTICATION_REQUIRED');
  const customer = syntheticUser('mfcust');
  await registerUser(customer, { baseUrl });
  const denied = await get(baseUrl, messagesPath(orderId), await accessToken(customer));
  expectBounded(denied, 403, 'ACCESS_DENIED');
  expect(denied.text.toLowerCase(), 'the Order id is not echoed').not.toContain(orderId);
}, 120_000);

/** The failure path needs operator SQL (`grantRole`, the seed), so it is skipped, and reported as skipped, without the harness. */
it.skipIf(!schema)('N-52-01 a failed customer message is read as Failed/Refused by staff, listed, and leaves the Order Placed', async () => {
  const baseUrl = apiBase();
  const customer = syntheticUser('mfcust');
  await registerUser(customer, { baseUrl });
  const trackingNumber = await placeOrderAsCustomer(baseUrl, customer);
  const moderator = syntheticUser('mfmod');
  await registerUser(moderator, { baseUrl });
  grantRole(moderator.username, 'MODERATOR');
  const courier = syntheticUser('mfdel');
  await registerUser(courier, { baseUrl });
  grantRole(courier.username, 'DELIVERY_PERSON');
  const signIn = () => accessToken(moderator);

  await awaitDeliveryState(signIn, trackingNumber, 'SMS', 'SENT', 30_000, baseUrl);
  await seedDeliveryOutcome(trackingNumber, 'ORDER_PLACED', 'SMS', 'REJECTED');
  const orderId = orderIdBehind(trackingNumber);

  const read = await get(baseUrl, messagesPath(orderId), await signIn());
  expect(read.response.status).toBe(200);
  expect(read.response.headers.get('cache-control')).toContain('no-store');
  const body = read.body as { items: Record<string, unknown>[]; totalItems: number };
  expect(Object.keys(body).sort()).toEqual(['items', 'totalItems']);
  const failed = body.items.find((item) => item.event === 'ORDER_PLACED' && item.channel === 'SMS');
  expect(failed, 'the placed SMS item is present').toBeDefined();
  expect(Object.keys(failed!).sort())
    .toEqual(['attempts', 'channel', 'event', 'followedUp', 'occurrence', 'reason', 'status', 'updatedAt']);
  expect(failed).toMatchObject({ occurrence: 1, status: 'FAILED', reason: 'REFUSED', followedUp: null });
  expect(read.text, 'no Tracking Number echo').not.toContain(trackingNumber);

  const listed: string[] = [];
  for (let page = 0; ; page += 1) {
    const list = await get(baseUrl, `/api/staff/orders?messages=FAILED&page=${page}`, await signIn());
    expect(list.response.status).toBe(200);
    const pageBody = list.body as { items: { trackingNumber: string; status: string }[]; totalItems: number };
    listed.push(...pageBody.items.filter((item) => item.trackingNumber === trackingNumber).map((item) => item.status));
    if (listed.length > 0 || pageBody.items.length === 0 || (page + 1) * 20 >= pageBody.totalItems) break;
  }
  expect(listed, 'the Order is in the Failed messages list, still Placed').toEqual(['PLACED']);

  expectBounded(await get(baseUrl, messagesPath(orderId), await accessToken(courier)), 403, 'ACCESS_DENIED');
  expect(psql(`SELECT status FROM ${checkedTarget('orderStatus')}.orders WHERE id = '${orderId}';`), 'the Order status is unchanged')
    .toBe('PLACED');
}, 120_000);
