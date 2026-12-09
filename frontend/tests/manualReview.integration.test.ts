import { randomBytes, randomInt, randomUUID } from 'node:crypto';
import { expect, it } from 'vitest';
import { putCartLine } from '../src/lib/accountCart';
import { createCatalogClient } from '../src/lib/catalog';
import { checkoutTotal, loadDeliveryFee, placeAccountOrder } from '../src/lib/checkout';
import { createSessionClient } from '../src/lib/session';
import { registerUser } from '../src/lib/user';
import { grantRole, testSchemaVariable } from './browser/testApi';

// Ticket 37 at the real API in plain Node (N-37-01, Sanity failure path): approving a well-formed random Order id without
// a Bearer token is the bounded 401 and a fresh Customer gets the 403; under the harness a Moderator finds a flagged Order
// a fresh Customer without an email placed, a whitespace-only rejection reason is the bounded 400 (nothing echoed, the
// Order still pending), the approval answers 200 APPROVED, and a second approval with the old version is the 409.
// Written test-first on 2026-12-09: until T2 wires the routes and exempts them from CSRF, the anonymous POST is refused
// by CSRF with 403, so the 401 (the positive control) fails; the Customer's 403 passes through CSRF today and is not the
// control. The harness case fails at its first Review-queue read (`?review=PENDING` answers 400).
// Plain fetch, not a client module: `src/lib` has no review client until T3.

const queuePath = '/api/staff/orders';
const approvePath = (id: string) => `${queuePath}/${id}/approve`;
const rejectPath = (id: string) => `${queuePath}/${id}/reject`;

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
  const admin = syntheticUser('mradmin');
  await registerUser(admin, { baseUrl });
  grantRole(admin.username, 'ADMIN');
  const staff = createSessionClient({ baseUrl });
  await staff.signIn(admin.username, admin.password);
  const catalog = createCatalogClient(staff);
  const category = await catalog.createCategory({ id: randomUUID(), name: `Review IT ${randomBytes(4).toString('hex')}` });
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

type QueueItem = { id: string; trackingNumber: string; status: string; review: string };

/** Pages the Review queue from page 0 until `trackingNumber` is listed; null when the queue ends without it. */
async function findPending(token: string, trackingNumber: string): Promise<QueueItem | null> {
  for (let page = 0; page < 10_000; page += 1) {
    const answer = await send(`${queuePath}?review=PENDING&page=${page}`, token);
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

it('N-37-01 approve refuses a caller without a Bearer token with the bounded 401 and a Customer with the 403', async () => {
  const baseUrl = apiBase();
  expectEnvelope(await send(approvePath(randomUUID()), null, { method: 'POST', json: { version: 0 } }), 401,
    'AUTHENTICATION_REQUIRED');
  const customer = syntheticUser('mrcust');
  await registerUser(customer, { baseUrl });
  expectEnvelope(await send(approvePath(randomUUID()), await accessToken(customer), { method: 'POST', json: { version: 0 } }),
    403, 'ACCESS_DENIED');
}, 120_000);

/** Staff exist only through the harness's operator SQL (`grantRole`), so this case is skipped without it. */
it.skipIf(!process.env[testSchemaVariable])('N-37-01 a Moderator is refused a blank reason, approves a flagged Order and a stale approval is a bounded 409', async () => {
  const baseUrl = apiBase();
  const customer = syntheticUser('mrcust');
  await registerUser(customer, { baseUrl });
  const trackingNumber = await placeFlaggedOrderAsCustomer(baseUrl, customer);
  const moderator = syntheticUser('mrmod');
  await registerUser(moderator, { baseUrl });
  grantRole(moderator.username, 'MODERATOR');

  const found = await findPending(await accessToken(moderator), trackingNumber);
  if (!found) throw new Error('The Order is not listed in the Review queue');
  expect([found.status, found.review]).toEqual(['PLACED', 'PENDING']);

  const token = await accessToken(moderator);
  const detail = await send(`${queuePath}/${found.id}`, token);
  expect(detail.status).toBe(200);
  expect(detail.body).toMatchObject({ id: found.id, status: 'PLACED', review: 'PENDING', reviews: [] });
  const version = detail.body.version as number;

  const blank = ' \t \n ';
  const refused = await send(rejectPath(found.id), token, { method: 'POST', json: { version, reason: blank } });
  expectEnvelope(refused, 400, 'INVALID_REQUEST');
  expect(refused.text.includes('\\t') || refused.text.includes(blank), 'the reason is not echoed').toBe(false);
  const still = await send(`${queuePath}/${found.id}`, token);
  expect(still.body).toMatchObject({ id: found.id, status: 'PLACED', review: 'PENDING', reviews: [], version });

  const approved = await send(approvePath(found.id), token, { method: 'POST', json: { version } });
  expect(approved.status).toBe(200);
  expect(approved.cacheControl).toContain('no-store');
  expect(approved.body).toMatchObject({ id: found.id, status: 'PLACED', review: 'APPROVED', version: version + 1 });
  const reviews = approved.body.reviews as { decision: string; actor: string; contentsRevision: number; reason: unknown }[];
  expect(reviews.map((entry) => [entry.decision, entry.contentsRevision, entry.reason])).toEqual([['APPROVED', 1, null]]);
  expect(reviews[0].actor === moderator.username, 'the approval names the Moderator').toBe(true);

  expectEnvelope(await send(approvePath(found.id), await accessToken(moderator), { method: 'POST', json: { version } }),
    409, 'STALE_UPDATE');
}, 120_000);
