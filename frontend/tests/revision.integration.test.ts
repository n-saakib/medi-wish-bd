import { randomBytes, randomInt, randomUUID } from 'node:crypto';
import { expect, it } from 'vitest';
import { putCartLine } from '../src/lib/accountCart';
import { createCatalogClient } from '../src/lib/catalog';
import { checkoutTotal, loadDeliveryFee, placeAccountOrder } from '../src/lib/checkout';
import { createSessionClient } from '../src/lib/session';
import { registerUser } from '../src/lib/user';
import { grantRole, testSchemaVariable } from './browser/testApi';

// Ticket 39 at the real API in plain Node (N-39-01, Sanity failure path): a revision of a well-formed random Order id
// without a Bearer token is the bounded 401. Under the harness a fresh Customer K places a Placed plain x 3 Order (no
// Discount): K's own revision is the bounded 403 (a Customer is not staff), and a Moderator M's revision 3 to 2 is the
// 200 positive control (the replay is IT-39-02 step 3). Plain fetch, not a client module: `src/lib` has no revise
// client until T3, and the route answers 404 (or 403 through CSRF) until T2.
// Written test-first on 2026-12-13: the 401 and the 403 fail until the route exists; the harness case fails at K's 403.

const myOrdersPath = '/api/user/me/orders';
const staffOrderPath = (id: string) => `/api/staff/orders/${id}`;
const revisePath = (id: string) => `${staffOrderPath(id)}/revise`;

function apiBase(): string {
  const baseUrl = process.env.MEDI_WISH_API_URL;
  if (!baseUrl) throw new Error('Set MEDI_WISH_API_URL to the running test backend before integration tests.');
  return baseUrl;
}

/** A synthetic User without an email, so a revision writes no email notice. */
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
 * Places one account Order of a plain (not flagged) MEDICINE x 3 for `customer`: an Admin (operator SQL) creates the
 * Product with `requireValidation: false` and prices it, and no Discount is seeded, so the Order needs no review.
 */
async function placePlainThreeAsCustomer(baseUrl: string, customer: SyntheticUser): Promise<void> {
  const admin = syntheticUser('revadmin');
  await registerUser(admin, { baseUrl });
  grantRole(admin.username, 'ADMIN');
  const staff = createSessionClient({ baseUrl });
  await staff.signIn(admin.username, admin.password);
  const catalog = createCatalogClient(staff);
  const category = await catalog.createCategory({ id: randomUUID(), name: `Revise IT ${randomBytes(4).toString('hex')}` });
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
  const cart = await putCartLine(session, created.id, 3);
  const placed = await placeAccountOrder(session, {
    placementId: randomUUID(), paymentMethod: 'COD', lines: [{ productId: created.id, quantity: 3 }],
    expectedTotal: checkoutTotal(cart.cart.summary.items, await loadDeliveryFee(undefined, { baseUrl })),
    address: { recipientName: 'Synthetic Recipient', mobile: `017${randomInt(10_000_000, 100_000_000)}`,
      addressLine: 'House 1, Road 2, Synthetic Area', city: 'Dhaka' },
  });
  if (placed.kind !== 'placed') throw new Error(`Expected a new Order, got ${placed.kind}`);
}

it('N-39-01 revise refuses a caller without a Bearer token with the bounded 401', async () => {
  expectEnvelope(await send(revisePath(randomUUID()), null,
    { method: 'POST', json: { version: 0, changes: [{ line: 1, quantity: 1 }], note: 'Synthetic agreement' } }), 401,
  'AUTHENTICATION_REQUIRED');
}, 120_000);

/** The Moderator exists only through operator SQL (`grantRole`), so this case is skipped without the harness. */
it.skipIf(!process.env[testSchemaVariable])('N-39-01 a Customer\'s revision is the bounded 403; a Moderator\'s 3 to 2 is the 200',
  async () => {
    const baseUrl = apiBase();
    const customer = syntheticUser('revcust');
    await registerUser(customer, { baseUrl });
    await placePlainThreeAsCustomer(baseUrl, customer);
    const moderator = syntheticUser('revmod');
    await registerUser(moderator, { baseUrl });
    grantRole(moderator.username, 'MODERATOR');

    const mine = await send(myOrdersPath, await accessToken(customer));
    expect(mine.status).toBe(200);
    const orderId = (mine.body.items as { id: string }[])[0]?.id;
    if (!orderId) throw new Error('The Customer has no Order');
    const note = `Synthetic agreement ${randomBytes(3).toString('hex')}`;

    const opened = await send(staffOrderPath(orderId), await accessToken(moderator));
    expect(opened.status).toBe(200);
    const version = opened.body.version as number;
    const body = { version, changes: [{ line: 1, quantity: 2 }], note };

    expectEnvelope(await send(revisePath(orderId), await accessToken(customer), { method: 'POST', json: body }), 403,
      'ACCESS_DENIED');
    const unchanged = await send(staffOrderPath(orderId), await accessToken(moderator));
    expect(unchanged.body.version, 'the refusal left the version unchanged').toBe(version);

    const revised = await send(revisePath(orderId), await accessToken(moderator), { method: 'POST', json: body });
    expect(revised.status).toBe(200);
    expect(revised.cacheControl).toContain('no-store');
    expect(revised.body).toMatchObject({ id: orderId, revision: 2, version: version + 1 });
    const lines = revised.body.lines as { quantity: number; originalQuantity: number }[];
    expect([lines[0].quantity, lines[0].originalQuantity], 'the line went from 3 to 2').toEqual([2, 3]);
  }, 120_000);
