import { randomBytes, randomInt, randomUUID } from 'node:crypto';
import { expect, it } from 'vitest';
import { putCartLine } from '../src/lib/accountCart';
import { createCatalogClient } from '../src/lib/catalog';
import { checkoutTotal, loadDeliveryFee, placeAccountOrder } from '../src/lib/checkout';
import { createSessionClient } from '../src/lib/session';
import { registerUser } from '../src/lib/user';
import { grantRole, testSchemaVariable } from './browser/testApi';

// Ticket 34 at the real API in plain Node (N-34-01): the staff queue refuses a Customer (403) and a caller without a
// Bearer token (401); under the harness a Moderator pages the Placed tab to an Order a fresh Customer without an email
// placed, confirms it, reads CONFIRMED, and a second confirm with the old version is the bounded 409 STALE_UPDATE.
// Written test-first on 2026-12-08: until T4 wires the routes every unmatched GET gets the catch-all denyAll 401 (plan
// V1), so the Customer read, the positive control of the refusal case, fails with 401 instead of 403, and the harness
// case fails at its first queue read. The anonymous 401 is asserted only after that control.
// Plain fetch, not a client module: `src/lib` has no staff Order client until T3.

const queuePath = '/api/staff/orders';

function apiBase(): string {
  const baseUrl = process.env.MEDI_WISH_API_URL;
  if (!baseUrl) throw new Error('Set MEDI_WISH_API_URL to the running test backend before integration tests.');
  return baseUrl;
}

/** A synthetic User without an email, so a confirmation writes no notification event. */
function syntheticUser(prefix: string) {
  return { username: `${prefix}.${randomBytes(4).toString('hex')}`, mobile: `018${randomInt(10_000_000, 100_000_000)}`,
    password: `Synthetic-${randomBytes(8).toString('hex')}` };
}
type SyntheticUser = ReturnType<typeof syntheticUser>;

/** A fresh access token per phase: Node fetch keeps no refresh cookie, and the test API's access tokens live 10 s. */
async function accessToken(user: SyntheticUser): Promise<string> {
  return (await createSessionClient({ baseUrl: apiBase() }).signIn(user.username, user.password)).accessToken;
}

type Answer = { status: number; cacheControl: string; requestId: string | null; body: Record<string, unknown> };

/** One request with an optional Bearer token and JSON body, read as status, headers and JSON body. */
async function send(path: string, token: string | null, init: { method?: 'GET' | 'POST'; json?: unknown } = {}):
  Promise<Answer> {
  const headers: Record<string, string> = {};
  if (token !== null) headers.Authorization = `Bearer ${token}`;
  if (init.json !== undefined) headers['Content-Type'] = 'application/json';
  const response = await fetch(new URL(path, apiBase()), {
    method: init.method ?? 'GET', headers, body: init.json === undefined ? undefined : JSON.stringify(init.json),
  });
  return { status: response.status, cacheControl: response.headers.get('cache-control') ?? '',
    requestId: response.headers.get('x-request-id'), body: await response.json() as Record<string, unknown> };
}

/** The bounded envelope: exactly `code`, `message` and `requestId`, correlated and `no-store`. */
function expectEnvelope(answer: Answer, status: number, code: string): void {
  expect(answer.status).toBe(status);
  expect(answer.cacheControl).toContain('no-store');
  expect(Object.keys(answer.body).sort()).toEqual(['code', 'message', 'requestId']);
  expect(answer.body.code).toBe(code);
  expect(answer.body.requestId).toBe(answer.requestId);
}

/** Places one account Order for `customer`: an Admin (operator SQL) creates and prices a Product; returns the Tracking Number. */
async function placeOrderAsCustomer(baseUrl: string, customer: SyntheticUser): Promise<string> {
  const admin = syntheticUser('soadmin');
  await registerUser(admin, { baseUrl });
  grantRole(admin.username, 'ADMIN');
  const staff = createSessionClient({ baseUrl });
  await staff.signIn(admin.username, admin.password);
  const catalog = createCatalogClient(staff);
  const category = await catalog.createCategory({ id: randomUUID(), name: `Staff IT ${randomBytes(4).toString('hex')}` });
  const draft = {
    id: randomUUID(), kind: 'EQUIPMENT' as const, name: `Synthetic scale ${randomBytes(4).toString('hex')}`,
    brandName: null, genericName: null, dosageForm: null, manufacturer: 'Synthetic Care', categoryId: category.id,
    saleUnit: '1 piece', description: null, requireValidation: false,
  };
  const created = await catalog.createProduct(draft);
  const priced = await catalog.updatePricing(created.id, { sellingPrice: '44.00', mrp: null, version: created.version });
  const { id, kind, ...fields } = draft;
  expect([id, kind]).toEqual([created.id, 'EQUIPMENT']);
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

type QueueItem = { id: string; trackingNumber: string; status: string };

/** Pages the Placed tab from page 0 until `trackingNumber` is listed; null when the tab ends without it. */
async function findPlaced(token: string, trackingNumber: string): Promise<QueueItem | null> {
  for (let page = 0; page < 10_000; page += 1) {
    const answer = await send(`${queuePath}?status=PLACED&page=${page}`, token);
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

it('N-34-01 the staff queue refuses a Customer with the bounded 403 and a caller without a Bearer token with the 401', async () => {
  const baseUrl = apiBase();
  const customer = syntheticUser('socust');
  await registerUser(customer, { baseUrl });
  expectEnvelope(await send(queuePath, await accessToken(customer)), 403, 'ACCESS_DENIED');
  expectEnvelope(await send(`${queuePath}?status=PLACED&page=0`, null), 401, 'AUTHENTICATION_REQUIRED');
});

/** Staff exist only through the harness's operator SQL (`grantRole`), so this case is skipped without it. */
it.skipIf(!process.env[testSchemaVariable])('N-34-01 a Moderator finds, confirms and re-reads an Order; a stale confirm is a bounded 409', async () => {
  const baseUrl = apiBase();
  const customer = syntheticUser('socust');
  await registerUser(customer, { baseUrl });
  const trackingNumber = await placeOrderAsCustomer(baseUrl, customer);
  const moderator = syntheticUser('somod');
  await registerUser(moderator, { baseUrl });
  grantRole(moderator.username, 'MODERATOR');

  const found = await findPlaced(await accessToken(moderator), trackingNumber);
  if (!found) throw new Error('The Order is not listed under Placed');
  expect(found.status).toBe('PLACED');

  const token = await accessToken(moderator);
  const detail = await send(`${queuePath}/${found.id}`, token);
  expect(detail.status).toBe(200);
  expect(detail.cacheControl).toContain('no-store');
  expect(detail.body).toMatchObject({ id: found.id, trackingNumber, status: 'PLACED', orderType: 'ACCOUNT', version: 0 });

  const confirmed = await send(`${queuePath}/${found.id}/confirm`, token, { method: 'POST', json: { version: 0 } });
  expect(confirmed.status).toBe(200);
  expect(confirmed.body).toMatchObject({ id: found.id, status: 'CONFIRMED', version: 1 });

  const reread = await send(`${queuePath}/${found.id}`, await accessToken(moderator));
  expect(reread.status).toBe(200);
  expect(reread.body).toMatchObject({ id: found.id, status: 'CONFIRMED', version: 1 });
  const history = reread.body.history as { status: string; actor: string | null }[];
  expect(history.map((entry) => entry.status)).toEqual(['PLACED', 'CONFIRMED']);
  expect(history[1].actor === moderator.username, 'the confirmation names the Moderator').toBe(true);

  expectEnvelope(await send(`${queuePath}/${found.id}/confirm`, await accessToken(moderator),
    { method: 'POST', json: { version: 0 } }), 409, 'STALE_UPDATE');
}, 120_000);
