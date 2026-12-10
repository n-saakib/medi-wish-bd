import { randomBytes, randomInt, randomUUID } from 'node:crypto';
import { expect, it } from 'vitest';
import { putCartLine } from '../src/lib/accountCart';
import { createCatalogClient } from '../src/lib/catalog';
import { checkoutTotal, loadDeliveryFee, placeAccountOrder } from '../src/lib/checkout';
import { createSessionClient } from '../src/lib/session';
import { registerUser } from '../src/lib/user';
import { grantRole, testSchemaVariable } from './browser/testApi';

// Ticket 41 at the real API in plain Node (N-41-01, Sanity failure path): a `delivered` of a well-formed random Order id
// without a Bearer token is the bounded 401 and a fresh Customer gets the 403. Under the harness a Moderator confirms a
// plain Order a fresh Customer placed and marks it ready for DeliveryPerson D1, D1 picks it up: D2's `delivered` is the
// bounded 404, D1's `delivered` at the current version answers 200 DELIVERED at the next version, and a replay is the
// 409 with the version unchanged (e2e plan §8.3: one cause per refusal).
// Written test-first on 2026-12-10: until T2 wires the outcome routes and exempts them from CSRF, the anonymous POST is
// refused by CSRF with 403, so the 401 (the positive control) fails. The harness case fails at `delivered` (404).
// Plain fetch, not a client module: `src/lib` has no outcome client until T3.

const ordersPath = '/api/staff/orders';
const confirmPath = (id: string) => `${ordersPath}/${id}/confirm`;
const readyPath = (id: string) => `${ordersPath}/${id}/ready`;
const peoplePath = '/api/staff/delivery-people';
const myOrdersPath = '/api/user/me/orders';
const readyListPath = '/api/delivery/orders?status=READY_FOR_DELIVERY&page=0';
const outListPath = '/api/delivery/orders?status=OUT_FOR_DELIVERY&page=0';
const pickupPath = (id: string) => `/api/delivery/orders/${id}/pickup`;
const deliveredPath = (id: string) => `/api/delivery/orders/${id}/delivered`;

function apiBase(): string {
  const baseUrl = process.env.MEDI_WISH_API_URL;
  if (!baseUrl) throw new Error('Set MEDI_WISH_API_URL to the running test backend before integration tests.');
  return baseUrl;
}

/** A synthetic User without an email, so a decision writes no email notice. */
function syntheticUser(prefix: string) {
  return { username: `${prefix}.${randomBytes(4).toString('hex')}`, mobile: `018${randomInt(10_000_000, 100_000_000)}`,
    password: `Synthetic-${randomBytes(8).toString('hex')}` };
}
type SyntheticUser = ReturnType<typeof syntheticUser>;

/** A fresh access token per phase: Node fetch keeps no refresh cookie, and the test API's access tokens live 10 s. */
async function accessToken(user: SyntheticUser): Promise<string> {
  return (await createSessionClient({ baseUrl: apiBase() }).signIn(user.username, user.password)).accessToken;
}

type Answer = { status: number; cacheControl: string; requestId: string | null; text: string; body: Record<string, unknown> };

/** One request with an optional Bearer token and JSON body, read as status, headers, raw text and JSON body. */
async function send(path: string, token: string | null, init: { method?: 'GET' | 'POST'; json?: unknown } = {}):
  Promise<Answer> {
  const headers: Record<string, string> = {};
  if (token !== null) headers.Authorization = `Bearer ${token}`;
  if (init.json !== undefined) headers['Content-Type'] = 'application/json';
  const response = await fetch(new URL(path, apiBase()), {
    method: init.method ?? 'GET', headers, body: init.json === undefined ? undefined : JSON.stringify(init.json),
  });
  const text = await response.text();
  return { status: response.status, cacheControl: response.headers.get('cache-control') ?? '',
    requestId: response.headers.get('x-request-id'), text, body: JSON.parse(text) as Record<string, unknown> };
}

/** The bounded envelope: exactly `code`, `message` and `requestId`, correlated and `no-store`. */
function expectEnvelope(answer: Answer, status: number, code: string): void {
  expect(answer.status).toBe(status);
  expect(answer.cacheControl).toContain('no-store');
  expect(Object.keys(answer.body).sort()).toEqual(['code', 'message', 'requestId']);
  expect(answer.body.code).toBe(code);
  expect(answer.body.requestId).toBe(answer.requestId);
}

/**
 * Places one account Order of a plain (not flagged) MEDICINE for `customer`: an Admin (operator SQL) creates the Product
 * with `requireValidation: false` and prices it, so no review is needed before dispatch.
 */
async function placePlainOrderAsCustomer(baseUrl: string, customer: SyntheticUser): Promise<void> {
  const admin = syntheticUser('outadmin');
  await registerUser(admin, { baseUrl });
  grantRole(admin.username, 'ADMIN');
  const staff = createSessionClient({ baseUrl });
  await staff.signIn(admin.username, admin.password);
  const catalog = createCatalogClient(staff);
  const category = await catalog.createCategory({ id: randomUUID(), name: `Outcome IT ${randomBytes(4).toString('hex')}` });
  const draft = {
    id: randomUUID(), kind: 'MEDICINE' as const, name: `Synthetic tablet ${randomBytes(4).toString('hex')}`,
    brandName: 'Synthetic', genericName: 'Syntheticol', dosageForm: 'Tablet 10 mg', manufacturer: 'Synthetic Care',
    categoryId: category.id, saleUnit: 'Strip of 10 tablets', description: null, requireValidation: false,
  };
  const created = await catalog.createProduct(draft);
  const priced = await catalog.updatePricing(created.id, { sellingPrice: '52.00', mrp: null, version: created.version });
  const { id, kind, ...fields } = draft;
  expect([id, kind, created.requireValidation]).toEqual([created.id, 'MEDICINE', false]);
  await catalog.updateProduct(created.id, { ...fields, active: true, version: priced.version });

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
}

type DeliveryItem = { id: string; status: string; version: number; pickupAllowed: boolean };

/** A DeliveryPerson's items of one list (page 0; a fresh DeliveryPerson has fewer than 20). */
async function items(token: string, listPath: string): Promise<DeliveryItem[]> {
  const answer = await send(listPath, token);
  expect(answer.status).toBe(200);
  expect(answer.cacheControl).toContain('no-store');
  return answer.body.items as DeliveryItem[];
}

/** A fresh DeliveryPerson through operator SQL; its username sorts first (`aa.dp.`), so the picker lists it. */
async function freshDeliveryPerson(baseUrl: string): Promise<SyntheticUser> {
  const user = syntheticUser('aa.dp');
  await registerUser(user, { baseUrl });
  grantRole(user.username, 'DELIVERY_PERSON');
  return user;
}

it('N-41-01 delivered refuses a caller without a Bearer token with the bounded 401 and a Customer with the 403', async () => {
  const baseUrl = apiBase();
  expectEnvelope(await send(deliveredPath(randomUUID()), null, { method: 'POST', json: { version: 0 } }), 401,
    'AUTHENTICATION_REQUIRED');
  const customer = syntheticUser('outcust');
  await registerUser(customer, { baseUrl });
  expectEnvelope(await send(deliveredPath(randomUUID()), await accessToken(customer), { method: 'POST', json: { version: 0 } }),
    403, 'ACCESS_DENIED');
}, 120_000);

/** Staff and DeliveryPeople exist only through the harness's operator SQL (`grantRole`), so this case is skipped without it. */
it.skipIf(!process.env[testSchemaVariable])('N-41-01 only the assignee records Delivered; a replay is a bounded 409', async () => {
  const baseUrl = apiBase();
  const customer = syntheticUser('outcust');
  await registerUser(customer, { baseUrl });
  await placePlainOrderAsCustomer(baseUrl, customer);
  const moderator = syntheticUser('outmod');
  await registerUser(moderator, { baseUrl });
  grantRole(moderator.username, 'MODERATOR');
  const d1 = await freshDeliveryPerson(baseUrl);
  const d2 = await freshDeliveryPerson(baseUrl);

  const mine = await send(myOrdersPath, await accessToken(customer));
  expect(mine.status).toBe(200);
  const orderId = (mine.body.items as { id: string }[])[0]?.id;
  if (!orderId) throw new Error('The Customer has no Order');
  let token = await accessToken(moderator);
  const detail = await send(`${ordersPath}/${orderId}`, token);
  expect(detail.status).toBe(200);
  const confirmed = await send(confirmPath(orderId), token, { method: 'POST', json: { version: detail.body.version } });
  expect(confirmed.status).toBe(200);
  expect(confirmed.body).toMatchObject({ id: orderId, status: 'CONFIRMED' });
  const people = await send(peoplePath, token);
  expect(people.status).toBe(200);
  const d1Entry = (people.body.items as { id: string; username: string }[]).find((entry) => entry.username === d1.username);
  if (!d1Entry) throw new Error('The DeliveryPerson is not offered');
  const ready = await send(readyPath(orderId), token,
    { method: 'POST', json: { version: confirmed.body.version, deliveryPersonId: d1Entry.id } });
  expect(ready.status).toBe(200);
  expect(ready.body).toMatchObject({ id: orderId, status: 'READY_FOR_DELIVERY' });

  const d1Token = await accessToken(d1);
  const listed = (await items(d1Token, readyListPath)).find((item) => item.id === orderId);
  if (!listed) throw new Error('D1 does not list the Order');
  expect(listed.pickupAllowed, 'a plain Order needs no approval').toBe(true);
  const picked = await send(pickupPath(orderId), d1Token, { method: 'POST', json: { version: listed.version } });
  expect(picked.status).toBe(200);
  expect(picked.body).toMatchObject({ id: orderId, status: 'OUT_FOR_DELIVERY' });
  const version = picked.body.version as number;

  expectEnvelope(await send(deliveredPath(orderId), await accessToken(d2), { method: 'POST', json: { version } }), 404,
    'NOT_FOUND');
  expect((await items(await accessToken(d1), outListPath)).find((item) => item.id === orderId)?.version,
    'the refusal left the version unchanged').toBe(version);

  const delivered = await send(deliveredPath(orderId), await accessToken(d1), { method: 'POST', json: { version } });
  expect(delivered.status).toBe(200);
  expect(delivered.cacheControl).toContain('no-store');
  expect(delivered.body).toMatchObject({ id: orderId, status: 'DELIVERED', pickupAllowed: false, version: version + 1 });

  expectEnvelope(await send(deliveredPath(orderId), await accessToken(d1), { method: 'POST', json: { version } }), 409,
    'STALE_UPDATE');
  token = await accessToken(moderator);
  const after = await send(`${ordersPath}/${orderId}`, token);
  expect(after.body, 'the replay left the Order Delivered at the same version')
    .toMatchObject({ status: 'DELIVERED', version: version + 1 });
}, 120_000);
