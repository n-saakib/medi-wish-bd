import { randomBytes, randomInt, randomUUID } from 'node:crypto';
import { expect, it } from 'vitest';
import { putCartLine } from '../src/lib/accountCart';
import { createCatalogClient } from '../src/lib/catalog';
import { checkoutTotal, loadDeliveryFee, placeAccountOrder } from '../src/lib/checkout';
import { createSessionClient } from '../src/lib/session';
import { registerUser } from '../src/lib/user';
import { grantRole, testSchemaVariable } from './browser/testApi';

// Ticket 43 at the real API in plain Node (N-43-01, Sanity failure path): the request and the coordination-note
// routes refuse a well-formed random Order id without a Bearer token with the bounded 401. Under the harness a fresh
// Customer K places a plain Order, a Moderator M confirms it and marks it ready for DeliveryPerson D1, and D1 picks it
// up. K's request is the bounded 403 (a Customer is not staff), D1's request is the bounded 403 (a DeliveryPerson is
// not staff) and each leaves the Order Out for delivery at the same version; M's request is the 200 positive control
// (the Order stays OUT_FOR_DELIVERY, version plus one, the open request in the staff detail). The route and body are
// inlined (plan 4.1: exactly `{version, reason, note}`): plain fetch, not a client module, as N-39-01 and N-41-01.
// Written test-first on 2026-12-14: until the route exists the anonymous POST is not the bounded 401 (it is refused by
// CSRF or answers 404), and the harness case fails at K's 403.

const ordersPath = '/api/staff/orders';
const confirmPath = (id: string) => `${ordersPath}/${id}/confirm`;
const readyPath = (id: string) => `${ordersPath}/${id}/ready`;
const requestPath = (id: string) => `${ordersPath}/${id}/cancellation-request`;
const notePath = (id: string) => `${requestPath(id)}/notes`;
const peoplePath = '/api/staff/delivery-people';
const myOrdersPath = '/api/user/me/orders';
const readyListPath = '/api/delivery/orders?status=READY_FOR_DELIVERY&page=0';
const pickupPath = (id: string) => `/api/delivery/orders/${id}/pickup`;
const requestBody = (version: number) => ({ version, reason: 'CUSTOMER_REQUEST', note: `Synthetic request ${randomBytes(3).toString('hex')}` });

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
  const admin = syntheticUser('reqadmin');
  await registerUser(admin, { baseUrl });
  grantRole(admin.username, 'ADMIN');
  const staff = createSessionClient({ baseUrl });
  await staff.signIn(admin.username, admin.password);
  const catalog = createCatalogClient(staff);
  const category = await catalog.createCategory({ id: randomUUID(), name: `Request IT ${randomBytes(4).toString('hex')}` });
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

it('N-43-01 the request and note routes refuse a caller without a Bearer token with the bounded 401', async () => {
  expectEnvelope(await send(requestPath(randomUUID()), null, { method: 'POST', json: requestBody(0) }), 401,
    'AUTHENTICATION_REQUIRED');
  expectEnvelope(await send(notePath(randomUUID()), null,
    { method: 'POST', json: { version: 0, note: 'Synthetic coordination' } }), 401, 'AUTHENTICATION_REQUIRED');
}, 120_000);

/** Staff and DeliveryPeople exist only through the harness's operator SQL (`grantRole`), so this case is skipped without it. */
it.skipIf(!process.env[testSchemaVariable])('N-43-01 a Customer\'s and a DeliveryPerson\'s request are the bounded 403; a Moderator\'s is the 200',
  async () => {
    const baseUrl = apiBase();
    const customer = syntheticUser('reqcust');
    await registerUser(customer, { baseUrl });
    await placePlainOrderAsCustomer(baseUrl, customer);
    const moderator = syntheticUser('reqmod');
    await registerUser(moderator, { baseUrl });
    grantRole(moderator.username, 'MODERATOR');
    const d1 = await freshDeliveryPerson(baseUrl);

    const mine = await send(myOrdersPath, await accessToken(customer));
    expect(mine.status).toBe(200);
    const orderId = (mine.body.items as { id: string }[])[0]?.id;
    if (!orderId) throw new Error('The Customer has no Order');
    const token = await accessToken(moderator);
    const detail = await send(`${ordersPath}/${orderId}`, token);
    expect(detail.status).toBe(200);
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
    expect(picked.body).toMatchObject({ id: orderId, status: 'OUT_FOR_DELIVERY' });
    const version = picked.body.version as number;

    expectEnvelope(await send(requestPath(orderId), await accessToken(customer), { method: 'POST', json: requestBody(version) }),
      403, 'ACCESS_DENIED');
    expectEnvelope(await send(requestPath(orderId), await accessToken(d1), { method: 'POST', json: requestBody(version) }),
      403, 'ACCESS_DENIED');
    const unchanged = await send(`${ordersPath}/${orderId}`, await accessToken(moderator));
    expect(unchanged.body, 'the refusals left the Order Out at the same version')
      .toMatchObject({ status: 'OUT_FOR_DELIVERY', version, cancellationRequest: null });

    const recorded = await send(requestPath(orderId), await accessToken(moderator),
      { method: 'POST', json: requestBody(version) });
    expect(recorded.status).toBe(200);
    expect(recorded.cacheControl).toContain('no-store');
    expect(recorded.body, 'the request leaves the Order Out for delivery at the next version')
      .toMatchObject({ id: orderId, status: 'OUT_FOR_DELIVERY', version: version + 1 });
    expect(recorded.body.cancellationRequest).toMatchObject({ reason: 'CUSTOMER_REQUEST', outcome: null, notes: [] });
  }, 120_000);
