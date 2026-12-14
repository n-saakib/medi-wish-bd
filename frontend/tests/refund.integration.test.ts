import { randomBytes, randomInt, randomUUID } from 'node:crypto';
import { expect, it } from 'vitest';
import type { ApiClientOptions, ApiFetch } from '../src/lib/api';
import { putCartLine } from '../src/lib/accountCart';
import { createCatalogClient } from '../src/lib/catalog';
import { checkoutTotal, loadDeliveryFee, openGuestCheckout, placeAccountOrder, placeGuestOrder } from '../src/lib/checkout';
import { lookupGuestOrder } from '../src/lib/guestTracking';
import { createSessionClient } from '../src/lib/session';
import { registerUser } from '../src/lib/user';
import { grantRole, testSchemaVariable } from './browser/testApi';

// Ticket 36 appends N-36-01 (record route, bottom of this file). Ticket 35 at the real API in plain Node (N-35-01, Sanity failure path): a refund request on a well-formed random Order id
// without a Bearer token is the bounded 401, a fresh Customer gets the identical 404 for an Order that is not theirs and
// the 403 on the Refunds tab. Under the harness (three separate cases, so none fails on time alone): an account Order is
// delivered by a fresh DeliveryPerson and recorded by a Moderator, the Customer submits (a repeat returns the same request),
// the DeliveryPerson's review is the 403, the Moderator approves and the Customer reads APPROVED while the collection and
// the money are unchanged and `orders.version` grew by exactly 2; a collected guest Order is requested through tracking and
// the same submit without the CSRF header is the 403; recording excess cash opens an excess request and a void withdraws it.
// Failures name the step and never print amounts, reasons, Tracking Numbers or passwords.
// Plain fetch, so the test pins the wire shapes independently of the `src/lib` refund clients.

const ordersPath = '/api/staff/orders';
const confirmPath = (id: string) => `${ordersPath}/${id}/confirm`;
const readyPath = (id: string) => `${ordersPath}/${id}/ready`;
const collectionPath = (id: string) => `${ordersPath}/${id}/collection`;
const voidPath = (id: string) => `${ordersPath}/${id}/collection/void`;
const reviewPath = (id: string) => `${ordersPath}/${id}/refund/review`;
const recordPath = (id: string) => `${ordersPath}/${id}/refund/record`;
const refundTabPath = `${ordersPath}?refund=PENDING&page=0`;
const peoplePath = '/api/staff/delivery-people';
const myOrdersPath = '/api/user/me/orders';
const submitPath = (id: string) => `${myOrdersPath}/${id}/refund-request`;
const guestSubmitPath = '/api/guest-orders/current/refund-request';
const guestSearchPath = '/api/staff/guest-orders/search';
const readyListPath = '/api/delivery/orders?status=READY_FOR_DELIVERY&page=0';
const pickupPath = (id: string) => `/api/delivery/orders/${id}/pickup`;
const deliveredPath = (id: string) => `/api/delivery/orders/${id}/delivered`;

/** Excess cash with three integer digits, so a leak into a log would be recognisable. */
const excessCash = '4271.35';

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

/** One request with an optional Bearer token, extra headers and JSON body, read as status, headers, raw text and JSON body. */
async function send(path: string, token: string | null,
  init: { method?: 'GET' | 'POST'; json?: unknown; headers?: Record<string, string>; fetcher?: ApiFetch } = {}): Promise<Answer> {
  const headers: Record<string, string> = { ...init.headers };
  if (token !== null) headers.Authorization = `Bearer ${token}`;
  if (init.json !== undefined) headers['Content-Type'] = 'application/json';
  const response = await (init.fetcher ?? fetch)(new URL(path, apiBase()), {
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

/** One active priced plain MEDICINE created by a fresh Admin through the catalog client (no review before dispatch). */
async function seedPlainProduct(baseUrl: string): Promise<string> {
  const admin = syntheticUser('refadmin');
  await registerUser(admin, { baseUrl });
  grantRole(admin.username, 'ADMIN');
  const staff = createSessionClient({ baseUrl });
  await staff.signIn(admin.username, admin.password);
  const catalog = createCatalogClient(staff);
  const category = await catalog.createCategory({ id: randomUUID(), name: `Refund IT ${randomBytes(4).toString('hex')}` });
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
  return created.id;
}

const address = () => ({ recipientName: 'Synthetic Recipient', mobile: `017${randomInt(10_000_000, 100_000_000)}`,
  addressLine: 'House 1, Road 2, Synthetic Area', city: 'Dhaka' });

/** Places one account Order of `productId` for `customer`. */
async function placeAccountOrderFor(baseUrl: string, customer: SyntheticUser, productId: string): Promise<void> {
  const session = createSessionClient({ baseUrl });
  await session.signIn(customer.username, customer.password);
  const cart = await putCartLine(session, productId, 1);
  const placed = await placeAccountOrder(session, {
    placementId: randomUUID(), paymentMethod: 'COD', lines: [{ productId, quantity: 1 }],
    expectedTotal: checkoutTotal(cart.cart.summary.items, await loadDeliveryFee(undefined, { baseUrl })), address: address(),
  });
  if (placed.kind !== 'placed') throw new Error(`Expected a new Order, got ${placed.kind}`);
}

/** One browser session's cookie jar by hand (Node keeps none): holds every `Set-Cookie`, dropping one cleared. */
function cookieJar() {
  const cookies = new Map<string, string>();
  const jarFetch: ApiFetch = async (input, init) => {
    const headers = new Headers(init.headers);
    if (cookies.size > 0) headers.set('Cookie', [...cookies].map(([name, value]) => `${name}=${value}`).join('; '));
    const response = await fetch(input, { ...init, headers });
    for (const line of response.headers.getSetCookie()) {
      const [pair, ...attributes] = line.split(';').map((part) => part.trim());
      const at = pair.indexOf('=');
      const [name, value] = [pair.slice(0, at), pair.slice(at + 1)];
      if (attributes.some((attribute) => /^max-age=0$/i.test(attribute)) || value === '') cookies.delete(name);
      else cookies.set(name, value);
    }
    return response;
  };
  return { fetch: jarFetch };
}

/** A fresh DeliveryPerson through operator SQL; its username sorts first (`aa.dp.`), so the picker lists it. */
async function freshDeliveryPerson(baseUrl: string): Promise<SyntheticUser> {
  const user = syntheticUser('aa.dp');
  await registerUser(user, { baseUrl });
  grantRole(user.username, 'DELIVERY_PERSON');
  return user;
}

function minuteOf(instant: string): string {
  const ms = Date.parse(instant);
  if (Number.isNaN(ms)) throw new Error('minuteOf needs a valid instant');
  return `${new Date(ms).toISOString().slice(0, 16)}:00Z`;
}

type DeliveryItem = { id: string; version: number };
type StaffDetail = {
  version: number; status: string; summary: { total: string };
  history: { status: string; at: string }[];
  payment: { state: string; collected: string; collections: unknown[]; openRefund?: string; refunds?: Record<string, unknown>[] };
};

async function staffDetail(moderator: SyntheticUser, orderId: string): Promise<StaffDetail> {
  const answer = await send(`${ordersPath}/${orderId}`, await accessToken(moderator));
  expect(answer.status).toBe(200);
  return answer.body as unknown as StaffDetail;
}

/** Confirms, readies for `d1`, and has `d1` deliver the Order; returns the Delivered version and the Delivered minute. */
async function deliver(moderator: SyntheticUser, d1: SyntheticUser, orderId: string): Promise<{ version: number; at: string }> {
  let token = await accessToken(moderator);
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
  const listed = await send(readyListPath, d1Token);
  expect(listed.status).toBe(200);
  const item = (listed.body.items as DeliveryItem[]).find((entry) => entry.id === orderId);
  if (!item) throw new Error('D1 does not list the Order');
  const picked = await send(pickupPath(orderId), d1Token, { method: 'POST', json: { version: item.version } });
  expect(picked.status).toBe(200);
  const delivered = await send(deliveredPath(orderId), await accessToken(d1), { method: 'POST', json: { version: picked.body.version } });
  expect(delivered.status).toBe(200);
  token = await accessToken(moderator);
  const history = ((await send(`${ordersPath}/${orderId}`, token)).body.history) as { status: string; at: string }[];
  const entry = history.filter((row) => row.status === 'DELIVERED').at(-1);
  if (!entry) throw new Error('The staff history has no Delivered entry');
  return { version: delivered.body.version as number, at: minuteOf(entry.at) };
}

/**
 * The Moderator records `amount` at the Delivered minute; answers the recorded detail. An amount other than the total
 * needs a `note` (Ticket 42 OD5).
 */
async function record(moderator: SyntheticUser, orderId: string, delivered: { version: number; at: string },
  amount: string, note: string | null = null): Promise<Answer> {
  const answer = await send(collectionPath(orderId), await accessToken(moderator),
    { method: 'POST', json: { version: delivered.version, amount, collectedAt: delivered.at, note } });
  expect(answer.status, 'the collection is recorded').toBe(200);
  return answer;
}

it('N-35-01 a refund request refuses a caller without a Bearer token with the bounded 401; a fresh Customer gets the 404 and the Refunds tab 403',
  async () => {
    const baseUrl = apiBase();
    expectEnvelope(await send(submitPath(randomUUID()), null, { method: 'POST', json: { reason: 'Synthetic: damaged' } }), 401,
      'AUTHENTICATION_REQUIRED');
    const customer = syntheticUser('refcust');
    await registerUser(customer, { baseUrl });
    expect((await send(myOrdersPath, await accessToken(customer))).status, 'positive control: the Customer reads their orders').toBe(200);
    expectEnvelope(await send(submitPath(randomUUID()), await accessToken(customer),
      { method: 'POST', json: { reason: 'Synthetic: damaged' } }), 404, 'NOT_FOUND');
    expectEnvelope(await send(refundTabPath, await accessToken(customer)), 403, 'ACCESS_DENIED');
  }, 120_000);

/** Staff and DeliveryPeople exist only through the harness's operator SQL (`grantRole`), so these cases are skipped without it. */
it.skipIf(!process.env[testSchemaVariable])(
  'N-35-01 an account Customer asks, a repeat returns the same request, only staff decide, and approval moves no money', async () => {
    const baseUrl = apiBase();
    const customer = syntheticUser('refcust');
    await registerUser(customer, { baseUrl });
    await placeAccountOrderFor(baseUrl, customer, await seedPlainProduct(baseUrl));
    const moderator = syntheticUser('refmod');
    await registerUser(moderator, { baseUrl });
    grantRole(moderator.username, 'MODERATOR');
    const d1 = await freshDeliveryPerson(baseUrl);

    const mine = await send(myOrdersPath, await accessToken(customer));
    expect(mine.status).toBe(200);
    const orderId = (mine.body.items as { id: string }[])[0]?.id;
    if (!orderId) throw new Error('The Customer has no Order');
    const payable = (await staffDetail(moderator, orderId)).summary.total;
    const delivered = await deliver(moderator, d1, orderId);
    await record(moderator, orderId, delivered, payable);
    const before = await staffDetail(moderator, orderId);
    expect(before.payment.state === 'COLLECTED' && before.payment.collected === payable, 'collected at the total').toBe(true);

    const reason = 'Synthetic: box arrived damaged';
    const first = await send(submitPath(orderId), await accessToken(customer), { method: 'POST', json: { reason } });
    expect(first.status, 'the submit').toBe(200);
    const firstRefund = (first.body.payment as { refund: { state: string; requestedAt: string } | null }).refund;
    expect(firstRefund?.state, 'the request is REQUESTED').toBe('REQUESTED');
    const again = await send(submitPath(orderId), await accessToken(customer), { method: 'POST', json: { reason: 'Synthetic: again' } });
    expect(again.status, 'the repeat').toBe(200);
    expect((again.body.payment as { refund: { requestedAt: string } | null }).refund?.requestedAt === firstRefund?.requestedAt,
      'the repeat returns the same request').toBe(true);

    const requested = await staffDetail(moderator, orderId);
    expect(requested.version, 'the submit bumped the version once; the repeat did not').toBe(before.version + 1);
    const decision = { version: requested.version, outcome: 'APPROVE', amount: payable, reason: 'Synthetic: approved in full' };
    expectEnvelope(await send(reviewPath(orderId), await accessToken(d1), { method: 'POST', json: decision }), 403, 'ACCESS_DENIED');
    expect((await staffDetail(moderator, orderId)).version, 'the refusal changed nothing').toBe(requested.version);

    const approved = await send(reviewPath(orderId), await accessToken(moderator), { method: 'POST', json: decision });
    expect(approved.status, 'the approval').toBe(200);
    expect(approved.cacheControl).toContain('no-store');
    const customerView = await send(`${myOrdersPath}/${orderId}`, await accessToken(customer));
    expect(customerView.status).toBe(200);
    const view = customerView.body.payment as { paid: string; refund: { state: string } | null };
    expect(view.refund?.state === 'APPROVED' && view.paid === payable, 'the Customer reads APPROVED and the Paid amount').toBe(true);

    const after = await staffDetail(moderator, orderId);
    expect(after.payment.state === 'COLLECTED' && after.payment.collected === payable, 'approval is not a refund: still collected').toBe(true);
    expect(after.payment.collections.length, 'a single collection entry').toBe(1);
    expect(after.payment.collections, 'the same collection entry').toEqual(before.payment.collections);
    expect(after.version, 'orders.version grew by exactly 2 (submit, approve)').toBe(before.version + 2);
  }, 300_000);

it.skipIf(!process.env[testSchemaVariable])(
  'N-35-01 a guest asks through tracking with the CSRF pair; the same submit without it is refused', async () => {
    const baseUrl = apiBase();
    const productId = await seedPlainProduct(baseUrl);
    const jar = cookieJar();
    const options: ApiClientOptions = { baseUrl, fetch: jar.fetch };
    const csrfAnswer = await jar.fetch(new URL('/api/auth/csrf', baseUrl), { method: 'GET' });
    expect(csrfAnswer.status, 'the CSRF token').toBe(200);
    const { csrfToken } = await csrfAnswer.json() as { csrfToken: string };
    await openGuestCheckout(csrfToken, options);
    const placed = await placeGuestOrder(csrfToken, {
      placementId: randomUUID(), paymentMethod: 'COD', lines: [{ productId, quantity: 1 }],
      expectedTotal: checkoutTotal('52.00', await loadDeliveryFee(undefined, { baseUrl })), address: address(),
    }, options);
    if (placed.kind !== 'placed' || placed.guestPassword === null) throw new Error(`Expected a new guest Order, got ${placed.kind}`);
    const { trackingNumber } = placed.order;

    const moderator = syntheticUser('refmod');
    await registerUser(moderator, { baseUrl });
    grantRole(moderator.username, 'MODERATOR');
    const d1 = await freshDeliveryPerson(baseUrl);
    const found = await send(guestSearchPath, await accessToken(moderator), { method: 'POST', json: { trackingNumber, page: 0 } });
    expect(found.status, 'the staff search').toBe(200);
    const orderId = (found.body.items as { id: string }[])[0]?.id;
    if (!orderId) throw new Error('Staff do not find the guest Order');
    const payable = (await staffDetail(moderator, orderId)).summary.total;
    await record(moderator, orderId, await deliver(moderator, d1, orderId), payable);

    expect(await lookupGuestOrder(csrfToken, { trackingNumber, password: placed.guestPassword }, options), 'the lookup').toBe('opened');
    const body = { reason: 'Synthetic: box arrived damaged' };
    expectEnvelope(await send(guestSubmitPath, null, { method: 'POST', json: body, fetcher: jar.fetch }), 403, 'ACCESS_DENIED');
    const sent = await send(guestSubmitPath, null, { method: 'POST', json: body, headers: { 'X-XSRF-TOKEN': csrfToken }, fetcher: jar.fetch });
    expect(sent.status, 'the guest submit with the CSRF pair').toBe(200);
    const refund = (sent.body.payment as { canRequestRefund: boolean; refund: { state: string } | null });
    expect(refund.refund?.state === 'REQUESTED' && refund.canRequestRefund === false, 'the guest reads REQUESTED').toBe(true);
    expect((await staffDetail(moderator, orderId)).payment.refunds?.length, 'exactly one request was written').toBe(1);
  }, 300_000);

it.skipIf(!process.env[testSchemaVariable])(
  'N-35-01 recording excess cash opens an excess request and voiding the collection withdraws it', async () => {
    const baseUrl = apiBase();
    const customer = syntheticUser('refcust');
    await registerUser(customer, { baseUrl });
    await placeAccountOrderFor(baseUrl, customer, await seedPlainProduct(baseUrl));
    const moderator = syntheticUser('refmod');
    await registerUser(moderator, { baseUrl });
    grantRole(moderator.username, 'MODERATOR');
    const d1 = await freshDeliveryPerson(baseUrl);
    const orderId = ((await send(myOrdersPath, await accessToken(customer))).body.items as { id: string }[])[0]?.id;
    if (!orderId) throw new Error('The Customer has no Order');
    const payable = (await staffDetail(moderator, orderId)).summary.total;
    const delivered = await deliver(moderator, d1, orderId);
    const total = (BigInt(payable.replace('.', '')) + BigInt(excessCash.replace('.', '')));
    const amount = `${total / 100n}.${(total % 100n).toString().padStart(2, '0')}`;
    await record(moderator, orderId, delivered, amount, 'Synthetic: excess cash counted');

    const opened = await staffDetail(moderator, orderId);
    const entry = opened.payment.refunds?.[0];
    expect(opened.payment.refunds?.length, 'one request was opened').toBe(1);
    expect(entry?.source === 'COLLECTION_EXCESS' && entry?.state === 'PENDING_REVIEW', 'an excess request is pending').toBe(true);

    const voided = await send(voidPath(orderId), await accessToken(moderator),
      { method: 'POST', json: { version: opened.version, reason: 'Synthetic: recorded by mistake' } });
    expect(voided.status, 'the void').toBe(200);
    const closed = await staffDetail(moderator, orderId);
    expect(closed.payment.refunds?.length === 1 && closed.payment.refunds[0].state === 'WITHDRAWN',
      'the excess request is withdrawn').toBe(true);
  }, 300_000);

// Ticket 36 (N-36-01, Sanity failure path): an approved refund is recorded as sent. The Customer's record is the 403, the
// Moderator's is accepted (the staff `refunded` is the approved amount), the same body again is the 409 and the Customer
// reads `refunded` and the REFUNDED state. Failures name the step and never print amounts, references or Tracking Numbers.

/** The Asia/Dhaka calendar date of now (UTC+6 all year), as `YYYY-MM-DD`. */
function dhakaToday(): string {
  return new Date(Date.now() + 6 * 3_600_000).toISOString().slice(0, 10);
}

it.skipIf(!process.env[testSchemaVariable])(
  'N-36-01 a Moderator records an approved refund as sent; the Customer cannot; a repeat is stale; the Customer reads it refunded',
  async () => {
    const baseUrl = apiBase();
    const customer = syntheticUser('refcust');
    await registerUser(customer, { baseUrl });
    await placeAccountOrderFor(baseUrl, customer, await seedPlainProduct(baseUrl));
    const moderator = syntheticUser('refmod');
    await registerUser(moderator, { baseUrl });
    grantRole(moderator.username, 'MODERATOR');
    const d1 = await freshDeliveryPerson(baseUrl);
    const orderId = ((await send(myOrdersPath, await accessToken(customer))).body.items as { id: string }[])[0]?.id;
    if (!orderId) throw new Error('The Customer has no Order');
    const payable = (await staffDetail(moderator, orderId)).summary.total;
    await record(moderator, orderId, await deliver(moderator, d1, orderId), payable);
    const submitted = await send(submitPath(orderId), await accessToken(customer),
      { method: 'POST', json: { reason: 'Synthetic: box arrived damaged' } });
    expect(submitted.status, 'the submit').toBe(200);
    const requested = await staffDetail(moderator, orderId);
    const approved = await send(reviewPath(orderId), await accessToken(moderator), { method: 'POST',
      json: { version: requested.version, outcome: 'APPROVE', amount: payable, reason: 'Synthetic: approved in full' } });
    expect(approved.status, 'the approval').toBe(200);
    const open = await staffDetail(moderator, orderId);
    const body = { version: open.version, amount: payable, refundedOn: dhakaToday(), reference: `Synthetic-${randomBytes(4).toString('hex')}`, note: null };

    expectEnvelope(await send(recordPath(orderId), await accessToken(customer), { method: 'POST', json: body }), 403, 'ACCESS_DENIED');
    expect((await staffDetail(moderator, orderId)).version, 'the refusal changed nothing').toBe(open.version);

    const recorded = await send(recordPath(orderId), await accessToken(moderator), { method: 'POST', json: body });
    expect(recorded.status, 'the record').toBe(200);
    expect(recorded.cacheControl).toContain('no-store');
    const payment = recorded.body.payment as { refunded: string; refunds: { state: string }[] };
    expect(payment.refunded === payable, 'the staff refunded total is the approved amount').toBe(true);
    expect(payment.refunds.at(-1)?.state, 'the entry is completed').toBe('COMPLETED');

    expectEnvelope(await send(recordPath(orderId), await accessToken(moderator), { method: 'POST', json: body }), 409, 'STALE_UPDATE');
    const view = (await send(`${myOrdersPath}/${orderId}`, await accessToken(customer))).body.payment as
      { paid: string; refunded: string; refund: { state: string } | null };
    expect(view.refunded === payable && view.refund?.state === 'REFUNDED', 'the Customer reads it refunded').toBe(true);
    expect((await staffDetail(moderator, orderId)).version, 'the record bumped the version once').toBe(open.version + 1);
  }, 300_000);
