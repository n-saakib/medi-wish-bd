import { randomBytes, randomInt, randomUUID } from 'node:crypto';
import { expect, it } from 'vitest';
import { putCartLine } from '../src/lib/accountCart';
import { createCatalogClient } from '../src/lib/catalog';
import { checkoutTotal, loadDeliveryFee, placeAccountOrder } from '../src/lib/checkout';
import { createSessionClient } from '../src/lib/session';
import { registerUser } from '../src/lib/user';
import { grantRole, testSchemaVariable } from './browser/testApi';

// Ticket 42 at the real API in plain Node (N-42-01, Sanity failure path): a cash collection record on a well-formed random
// Order id without a Bearer token is the bounded 401 and a fresh Customer gets the 403. Under the harness a Moderator
// confirms a plain Order a fresh Customer placed, marks it ready for DeliveryPerson D1 and D1 delivers it: D1's record is
// the bounded 403, the Moderator's record at the current version with the four-key body answers 200 with the payment
// COLLECTED at the next version, and a replay is the 409 with the version unchanged (e2e plan section 8.3: one cause per
// refusal).
// Written test-first on 2026-12-10: until T4 wires the collection routes and exempts them from CSRF, the anonymous POST is
// refused by CSRF with 403, so the 401 (the positive control) fails. The harness case fails at the record (404).
// Plain fetch, not a client module: `src/lib` has no collection client until T4.

const ordersPath = '/api/staff/orders';
const confirmPath = (id: string) => `${ordersPath}/${id}/confirm`;
const readyPath = (id: string) => `${ordersPath}/${id}/ready`;
const collectionPath = (id: string) => `${ordersPath}/${id}/collection`;
const peoplePath = '/api/staff/delivery-people';
const myOrdersPath = '/api/user/me/orders';
const readyListPath = '/api/delivery/orders?status=READY_FOR_DELIVERY&page=0';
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
  const admin = syntheticUser('coladmin');
  await registerUser(admin, { baseUrl });
  grantRole(admin.username, 'ADMIN');
  const staff = createSessionClient({ baseUrl });
  await staff.signIn(admin.username, admin.password);
  const catalog = createCatalogClient(staff);
  const category = await catalog.createCategory({ id: randomUUID(), name: `Collection IT ${randomBytes(4).toString('hex')}` });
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

/** A fresh DeliveryPerson through operator SQL; its username sorts first (`aa.dp.`), so the picker lists it. */
async function freshDeliveryPerson(baseUrl: string): Promise<SyntheticUser> {
  const user = syntheticUser('aa.dp');
  await registerUser(user, { baseUrl });
  grantRole(user.username, 'DELIVERY_PERSON');
  return user;
}


/**
 * The start of the current UTC minute in the contract's `YYYY-MM-DDTHH:mm:00Z` form. Used only by the harness-free half,
 * whose random Order id never reaches the time rule: the 401 and 403 are decided before the body is validated.
 */
function thisMinute(): string {
  return `${new Date().toISOString().slice(0, 16)}:00Z`;
}

/** `instant` floored to its UTC minute in the contract's `YYYY-MM-DDTHH:mm:00Z` form (plan section 3). */
function minuteOf(instant: string): string {
  const ms = Date.parse(instant);
  if (Number.isNaN(ms)) throw new Error('minuteOf needs a valid instant');
  return `${new Date(ms).toISOString().slice(0, 16)}:00Z`;
}

type DeliveryItem = { id: string; status: string; version: number; pickupAllowed: boolean };

/** A DeliveryPerson's items of one list (page 0; a fresh DeliveryPerson has fewer than 20). */
async function items(token: string, listPath: string): Promise<DeliveryItem[]> {
  const answer = await send(listPath, token);
  expect(answer.status).toBe(200);
  expect(answer.cacheControl).toContain('no-store');
  return answer.body.items as DeliveryItem[];
}

it('N-42-01 a collection record refuses a caller without a Bearer token with the bounded 401 and a Customer with the 403', async () => {
  const baseUrl = apiBase();
  const body = { version: 0, amount: '1.00', collectedAt: thisMinute(), note: null };
  expectEnvelope(await send(collectionPath(randomUUID()), null, { method: 'POST', json: body }), 401, 'AUTHENTICATION_REQUIRED');
  const customer = syntheticUser('colcust');
  await registerUser(customer, { baseUrl });
  expectEnvelope(await send(collectionPath(randomUUID()), await accessToken(customer), { method: 'POST', json: body }), 403,
    'ACCESS_DENIED');
}, 120_000);

/** Staff and DeliveryPeople exist only through the harness's operator SQL (`grantRole`), so this case is skipped without it. */
it.skipIf(!process.env[testSchemaVariable])('N-42-01 only staff record the cash of a delivered Order; a replay is a bounded 409', async () => {
  const baseUrl = apiBase();
  const customer = syntheticUser('colcust');
  await registerUser(customer, { baseUrl });
  await placePlainOrderAsCustomer(baseUrl, customer);
  const moderator = syntheticUser('colmod');
  await registerUser(moderator, { baseUrl });
  grantRole(moderator.username, 'MODERATOR');
  const d1 = await freshDeliveryPerson(baseUrl);

  const mine = await send(myOrdersPath, await accessToken(customer));
  expect(mine.status).toBe(200);
  const orderId = (mine.body.items as { id: string }[])[0]?.id;
  if (!orderId) throw new Error('The Customer has no Order');
  let token = await accessToken(moderator);
  const detail = await send(`${ordersPath}/${orderId}`, token);
  expect(detail.status).toBe(200);
  const payable = (detail.body.summary as { total: string }).total;
  const confirmed = await send(confirmPath(orderId), token, { method: 'POST', json: { version: detail.body.version } });
  expect(confirmed.status).toBe(200);
  const people = await send(peoplePath, token);
  expect(people.status).toBe(200);
  const d1Entry = (people.body.items as { id: string; username: string }[]).find((entry) => entry.username === d1.username);
  if (!d1Entry) throw new Error('The DeliveryPerson is not offered');
  const ready = await send(readyPath(orderId), token,
    { method: 'POST', json: { version: confirmed.body.version, deliveryPersonId: d1Entry.id } });
  expect(ready.status).toBe(200);

  const d1Token = await accessToken(d1);
  const listed = (await items(d1Token, readyListPath)).find((item) => item.id === orderId);
  if (!listed) throw new Error('D1 does not list the Order');
  const picked = await send(pickupPath(orderId), d1Token, { method: 'POST', json: { version: listed.version } });
  expect(picked.status).toBe(200);
  const delivered = await send(deliveredPath(orderId), await accessToken(d1), {
    method: 'POST', json: { version: picked.body.version },
  });
  expect(delivered.status).toBe(200);
  expect(delivered.body).toMatchObject({ id: orderId, status: 'DELIVERED' });
  const version = delivered.body.version as number;
  // The Delivered minute from the staff history, the value the dialog prefills: never before the pickup minute and never
  // after now, so the time rule cannot refuse it whatever minute the pickup and the delivery fell in.
  token = await accessToken(moderator);
  const history = (await send(`${ordersPath}/${orderId}`, token)).body.history as { status: string; at: string }[];
  const deliveredEntry = history.filter((entry) => entry.status === 'DELIVERED').at(-1);
  if (!deliveredEntry) throw new Error('The staff history has no Delivered entry');
  const record = { version, amount: payable, collectedAt: minuteOf(deliveredEntry.at), note: null };

  expectEnvelope(await send(collectionPath(orderId), await accessToken(d1), { method: 'POST', json: record }), 403, 'ACCESS_DENIED');
  token = await accessToken(moderator);
  const unchanged = (await send(`${ordersPath}/${orderId}`, token)).body as {
    status: string; version: number; payment: { state: string; collections: unknown[] };
  };
  expect(unchanged.status === 'DELIVERED' && unchanged.version === version && unchanged.payment.state === 'NOT_COLLECTED'
    && unchanged.payment.collections.length === 0, 'the refusal left the Order unchanged').toBe(true);

  const recorded = await send(collectionPath(orderId), token, { method: 'POST', json: record });
  expect(recorded.status).toBe(200);
  expect(recorded.cacheControl).toContain('no-store');
  expect(recorded.body).toMatchObject({ id: orderId, status: 'DELIVERED', version: version + 1 });
  // Booleans, so a failure names the check and prints no amount.
  const paid = recorded.body.payment as { method: string; state: string; payable: string; collected: string; excess: string;
    collections: unknown[] };
  expect(paid.method === 'COD' && paid.state === 'COLLECTED', 'COD collected').toBe(true);
  expect(paid.payable === payable && paid.collected === payable && paid.excess === '0.00', 'collected at the total').toBe(true);
  expect(paid.collections.length, 'one entry').toBe(1);

  expectEnvelope(await send(collectionPath(orderId), await accessToken(moderator), { method: 'POST', json: record }), 409,
    'STALE_UPDATE');
  const after = await send(`${ordersPath}/${orderId}`, await accessToken(moderator));
  const kept = after.body as { status: string; version: number; payment: { state: string; collected: string; collections: unknown[] } };
  expect(kept.status === 'DELIVERED' && kept.version === version + 1 && kept.payment.state === 'COLLECTED'
    && kept.payment.collected === payable, 'the replay left the Order collected at the same version').toBe(true);
  expect(kept.payment.collections.length, 'still one entry').toBe(1);
}, 120_000);
