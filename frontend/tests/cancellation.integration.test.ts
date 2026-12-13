import { randomBytes, randomInt, randomUUID } from 'node:crypto';
import { expect, it } from 'vitest';
import { putCartLine } from '../src/lib/accountCart';
import { createCatalogClient } from '../src/lib/catalog';
import { checkoutTotal, loadDeliveryFee, placeAccountOrder } from '../src/lib/checkout';
import { createSessionClient } from '../src/lib/session';
import { registerUser } from '../src/lib/user';
import { checkedTarget, grantRole, psql, testSchemaVariable } from './browser/testApi';

// Ticket 38 at the real API in plain Node (N-38-01, Sanity failure path): a customer cancel of a well-formed random
// Order id without a Bearer token is the bounded 401, and a cutoff write by a fresh Customer is the bounded 403. Under
// the harness a fresh Customer K places a plain Order: another Customer K2's cancel is the bounded 404, K's cancel
// answers 200 CANCELLED with option NONE, and a replay is the 409 with the stored version unchanged (read with `psql`
// from `testApi.ts`: customer views carry no `version`, and `staffOrdersSupport.ts` imports `@playwright/test`).
// Written test-first on 2026-12-13: until T2 wires the cancel and cutoff routes the anonymous POST is refused by CSRF
// (403) or answers 404, so the 401 (the positive control) fails; the harness case fails at K2's cancel.
// Plain fetch, not a client module: `src/lib` has no cancel client until T3.

const myOrdersPath = '/api/user/me/orders';
const cancelPath = (id: string) => `${myOrdersPath}/${id}/cancel`;
const cutoffPath = '/api/admin/settings/cancellation-cutoff';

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
async function send(path: string, token: string | null, init: { method?: 'GET' | 'POST' | 'PUT'; json?: unknown } = {}):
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
  const admin = syntheticUser('cxladmin');
  await registerUser(admin, { baseUrl });
  grantRole(admin.username, 'ADMIN');
  const staff = createSessionClient({ baseUrl });
  await staff.signIn(admin.username, admin.password);
  const catalog = createCatalogClient(staff);
  const category = await catalog.createCategory({ id: randomUUID(), name: `Cancel IT ${randomBytes(4).toString('hex')}` });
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

/** The stored version of Order `orderId` (operator SQL; the id is a UUID read from the API). */
function storedVersion(orderId: string): number {
  if (!/^[0-9a-f-]{36}$/.test(orderId)) throw new Error('Unexpected Order id');
  return Number(psql(`SELECT version FROM ${checkedTarget('storedVersion')}.orders WHERE id = '${orderId}';`));
}

it('N-38-01 cancel refuses a caller without a Bearer token with the bounded 401; a Customer\'s cutoff write is the 403', async () => {
  const baseUrl = apiBase();
  expectEnvelope(await send(cancelPath(randomUUID()), null, { method: 'POST', json: {} }), 401, 'AUTHENTICATION_REQUIRED');
  const customer = syntheticUser('cxlcust');
  await registerUser(customer, { baseUrl });
  expectEnvelope(await send(cutoffPath, await accessToken(customer), { method: 'PUT', json: { cutoff: 'CONFIRMED' } }), 403,
    'ACCESS_DENIED');
}, 120_000);

/** The Admin who creates the Product exists only through operator SQL (`grantRole`), so this case is skipped without the harness. */
it.skipIf(!process.env[testSchemaVariable])('N-38-01 only the owner cancels a Placed Order; a replay is a bounded 409', async () => {
  const baseUrl = apiBase();
  const customer = syntheticUser('cxlcust');
  await registerUser(customer, { baseUrl });
  await placePlainOrderAsCustomer(baseUrl, customer);
  const other = syntheticUser('cxlother');
  await registerUser(other, { baseUrl });

  const mine = await send(myOrdersPath, await accessToken(customer));
  expect(mine.status).toBe(200);
  const orderId = (mine.body.items as { id: string }[])[0]?.id;
  if (!orderId) throw new Error('The Customer has no Order');
  const version = storedVersion(orderId);

  expectEnvelope(await send(cancelPath(orderId), await accessToken(other), { method: 'POST', json: {} }), 404, 'NOT_FOUND');
  expect(storedVersion(orderId), 'the refusal left the version unchanged').toBe(version);

  const cancelled = await send(cancelPath(orderId), await accessToken(customer), { method: 'POST', json: {} });
  expect(cancelled.status).toBe(200);
  expect(cancelled.cacheControl).toContain('no-store');
  expect(cancelled.body).toMatchObject({ id: orderId, status: 'CANCELLED', cancellation: 'NONE' });
  expect(cancelled.body, 'a customer view carries no version').not.toHaveProperty('version');
  expect(storedVersion(orderId), 'the cancel advanced the version once').toBe(version + 1);

  expectEnvelope(await send(cancelPath(orderId), await accessToken(customer), { method: 'POST', json: {} }), 409,
    'STALE_UPDATE');
  expect(storedVersion(orderId), 'the replay left the version unchanged').toBe(version + 1);
}, 120_000);
