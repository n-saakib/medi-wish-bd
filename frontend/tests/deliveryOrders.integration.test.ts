import { randomBytes, randomInt, randomUUID } from 'node:crypto';
import { expect, it } from 'vitest';
import { putCartLine } from '../src/lib/accountCart';
import { createCatalogClient } from '../src/lib/catalog';
import { checkoutTotal, loadDeliveryFee, placeAccountOrder } from '../src/lib/checkout';
import { createSessionClient } from '../src/lib/session';
import { registerUser } from '../src/lib/user';
import { grantRole, testSchemaVariable } from './browser/testApi';

// Ticket 40 at the real API in plain Node (N-40-01, Sanity failure path): a pickup of a well-formed random Order id
// without a Bearer token is the bounded 401 and a fresh Customer gets the 403. Under the harness a Moderator confirms a
// flagged Order a fresh Customer placed and marks it ready for DeliveryPerson D1: D2's pickup is the bounded 404, D1's
// pickup at the current version read from D1's list (`pickupAllowed: false`) is the 409 with the version unchanged
// (e2e plan §4: one cause per refusal), the Moderator approves, D1's pickup answers 200 OUT_FOR_DELIVERY and a replay
// is the 409.
// Written test-first on 2026-12-09: until T2 wires the delivery routes and exempts them from CSRF, the anonymous POST
// is refused by CSRF with 403, so the 401 (the positive control) fails. The harness case fails at `ready` (404).
// Plain fetch, not a client module: `src/lib` has no dispatch client until T3.

const ordersPath = '/api/staff/orders';
const confirmPath = (id: string) => `${ordersPath}/${id}/confirm`;
const readyPath = (id: string) => `${ordersPath}/${id}/ready`;
const approvePath = (id: string) => `${ordersPath}/${id}/approve`;
const peoplePath = '/api/staff/delivery-people';
const listPath = '/api/delivery/orders?status=READY_FOR_DELIVERY&page=0';
const pickupPath = (id: string) => `/api/delivery/orders/${id}/pickup`;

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
 * Places one account Order of a flagged MEDICINE for `customer`: an Admin (operator SQL) creates the Product with
 * `requireValidation: true` and prices it; returns the Tracking Number.
 */
async function placeFlaggedOrderAsCustomer(baseUrl: string, customer: SyntheticUser): Promise<string> {
  const admin = syntheticUser('dpadmin');
  await registerUser(admin, { baseUrl });
  grantRole(admin.username, 'ADMIN');
  const staff = createSessionClient({ baseUrl });
  await staff.signIn(admin.username, admin.password);
  const catalog = createCatalogClient(staff);
  const category = await catalog.createCategory({ id: randomUUID(), name: `Dispatch IT ${randomBytes(4).toString('hex')}` });
  const draft = {
    id: randomUUID(), kind: 'MEDICINE' as const, name: `Synthetic tablet ${randomBytes(4).toString('hex')}`,
    brandName: 'Synthetic', genericName: 'Syntheticol', dosageForm: 'Tablet 10 mg', manufacturer: 'Synthetic Care',
    categoryId: category.id, saleUnit: 'Strip of 10 tablets', description: null, requireValidation: true,
  };
  const created = await catalog.createProduct(draft);
  const priced = await catalog.updatePricing(created.id, { sellingPrice: '52.00', mrp: null, version: created.version });
  const { id, kind, ...fields } = draft;
  expect([id, kind, created.requireValidation]).toEqual([created.id, 'MEDICINE', true]);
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
  return placed.order.trackingNumber;
}

type QueueItem = { id: string; trackingNumber: string; status: string; review: string; version?: number };

/** Pages the Review queue from page 0 until `trackingNumber` is listed; null when the queue ends without it. */
async function findPending(token: string, trackingNumber: string): Promise<QueueItem | null> {
  for (let page = 0; page < 10_000; page += 1) {
    const answer = await send(`${ordersPath}?review=PENDING&page=${page}`, token);
    expect(answer.status).toBe(200);
    expect(answer.cacheControl).toContain('no-store');
    expect(answer.body).toMatchObject({ page, size: 20 });
    const items = answer.body.items as QueueItem[];
    expect(items.length).toBeLessThanOrEqual(20);
    const found = items.find((item) => item.trackingNumber === trackingNumber);
    if (found) return found;
    if ((page + 1) * 20 >= (answer.body.totalItems as number)) return null;
  }
  throw new Error('More queue pages than expected');
}

type DeliveryItem = { id: string; status: string; version: number; pickupAllowed: boolean };

/** D1's Ready items (page 0; a fresh DeliveryPerson has fewer than 20). */
async function readyItems(token: string): Promise<DeliveryItem[]> {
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

it('N-40-01 pickup refuses a caller without a Bearer token with the bounded 401 and a Customer with the 403', async () => {
  const baseUrl = apiBase();
  expectEnvelope(await send(pickupPath(randomUUID()), null, { method: 'POST', json: { version: 0 } }), 401,
    'AUTHENTICATION_REQUIRED');
  const customer = syntheticUser('dpcust');
  await registerUser(customer, { baseUrl });
  expectEnvelope(await send(pickupPath(randomUUID()), await accessToken(customer), { method: 'POST', json: { version: 0 } }),
    403, 'ACCESS_DENIED');
}, 120_000);

/** Staff and DeliveryPeople exist only through the harness's operator SQL (`grantRole`), so this case is skipped without it. */
it.skipIf(!process.env[testSchemaVariable])('N-40-01 only the assignee picks up, and only after approval; a replay is a bounded 409', async () => {
  const baseUrl = apiBase();
  const customer = syntheticUser('dpcust');
  await registerUser(customer, { baseUrl });
  const trackingNumber = await placeFlaggedOrderAsCustomer(baseUrl, customer);
  const moderator = syntheticUser('dpmod');
  await registerUser(moderator, { baseUrl });
  grantRole(moderator.username, 'MODERATOR');
  const d1 = await freshDeliveryPerson(baseUrl);
  const d2 = await freshDeliveryPerson(baseUrl);

  const found = await findPending(await accessToken(moderator), trackingNumber);
  if (!found) throw new Error('The Order is not listed in the Review queue');
  let token = await accessToken(moderator);
  const detail = await send(`${ordersPath}/${found.id}`, token);
  expect(detail.status).toBe(200);
  const confirmed = await send(confirmPath(found.id), token, { method: 'POST', json: { version: detail.body.version } });
  expect(confirmed.status).toBe(200);
  expect(confirmed.body).toMatchObject({ id: found.id, status: 'CONFIRMED', review: 'PENDING' });
  const people = await send(peoplePath, token);
  expect(people.status).toBe(200);
  const d1Entry = (people.body.items as { id: string; username: string }[]).find((entry) => entry.username === d1.username);
  if (!d1Entry) throw new Error('The DeliveryPerson is not offered');
  const ready = await send(readyPath(found.id), token,
    { method: 'POST', json: { version: confirmed.body.version, deliveryPersonId: d1Entry.id } });
  expect(ready.status).toBe(200);
  expect(ready.body).toMatchObject({ id: found.id, status: 'READY_FOR_DELIVERY', review: 'PENDING' });

  expectEnvelope(await send(pickupPath(found.id), await accessToken(d2), { method: 'POST',
    json: { version: ready.body.version } }), 404, 'NOT_FOUND');

  const d1Token = await accessToken(d1);
  const listed = (await readyItems(d1Token)).find((item) => item.id === found.id);
  if (!listed) throw new Error('D1 does not list the Order');
  expect([listed.status, listed.pickupAllowed]).toEqual(['READY_FOR_DELIVERY', false]);
  expectEnvelope(await send(pickupPath(found.id), d1Token, { method: 'POST', json: { version: listed.version } }), 409,
    'STALE_UPDATE');
  expect((await readyItems(d1Token)).find((item) => item.id === found.id)?.version, 'the version is unchanged')
    .toBe(listed.version);

  token = await accessToken(moderator);
  const approved = await send(approvePath(found.id), token, { method: 'POST', json: { version: listed.version } });
  expect(approved.status).toBe(200);
  expect(approved.body).toMatchObject({ id: found.id, status: 'READY_FOR_DELIVERY', review: 'APPROVED' });

  const again = await accessToken(d1);
  const allowed = (await readyItems(again)).find((item) => item.id === found.id);
  expect(allowed?.pickupAllowed, 'pickup is allowed after approval').toBe(true);
  const picked = await send(pickupPath(found.id), again, { method: 'POST', json: { version: allowed!.version } });
  expect(picked.status).toBe(200);
  expect(picked.cacheControl).toContain('no-store');
  expect(picked.body).toMatchObject({ id: found.id, status: 'OUT_FOR_DELIVERY', pickupAllowed: false });

  expectEnvelope(await send(pickupPath(found.id), await accessToken(d1), { method: 'POST',
    json: { version: allowed!.version } }), 409, 'STALE_UPDATE');
}, 120_000);
