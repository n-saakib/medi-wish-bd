import { randomBytes, randomInt, randomUUID } from 'node:crypto';
import { expect, it } from 'vitest';
import { putCartLine } from '../src/lib/accountCart';
import { createCatalogClient } from '../src/lib/catalog';
import { checkoutTotal, loadDeliveryFee, placeAccountOrder } from '../src/lib/checkout';
import { createSessionClient } from '../src/lib/session';
import { registerUser } from '../src/lib/user';
import { grantRole, testSchemaVariable } from './browser/testApi';

// Ticket 46 at the real API in plain Node (N-46-01, Sanity failure path): `GET /api/user/me/closure` refuses a caller
// without a Bearer token with the bounded 401. Under the harness a fresh Customer K places one COD Order and requests
// closure with the right password (200, state CLOSURE_REQUESTED, one open item); a new account placement is then the
// bounded 409 ACCOUNT_CLOSING and the Order history still answers 200 with the Order. The routes and bodies are inlined
// (E1 body exactly `{currentPassword}`): plain fetch, not a client module, as N-43-01.
// Written test-first on 2026-12-16: until the route exists the anonymous read is not the bounded 401 (it answers 404 or
// is refused by CSRF) and the harness case fails at the closure request.

const closurePath = '/api/user/me/closure';
const myOrdersPath = '/api/user/me/orders';

function apiBase(): string {
  const baseUrl = process.env.MEDI_WISH_API_URL;
  if (!baseUrl) throw new Error('Set MEDI_WISH_API_URL to the running test backend before integration tests.');
  return baseUrl;
}

/** A synthetic User without an email, so no email notice is written. */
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
 * Places one account Order of a plain MEDICINE for `customer` (an Admin through operator SQL creates and prices the
 * Product). Returns the Product id and the placement lines so the caller can try a second placement.
 */
async function placePlainOrderAsCustomer(baseUrl: string, customer: SyntheticUser):
  Promise<{ productId: string; expectedTotal: string }> {
  const admin = syntheticUser('closeadmin');
  await registerUser(admin, { baseUrl });
  grantRole(admin.username, 'ADMIN');
  const staff = createSessionClient({ baseUrl });
  await staff.signIn(admin.username, admin.password);
  const catalog = createCatalogClient(staff);
  const category = await catalog.createCategory({ id: randomUUID(), name: `Closure IT ${randomBytes(4).toString('hex')}` });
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
  const expectedTotal = checkoutTotal(cart.cart.summary.items, await loadDeliveryFee(undefined, { baseUrl }));
  const placed = await placeAccountOrder(session, {
    placementId: randomUUID(), paymentMethod: 'COD', lines: [{ productId: created.id, quantity: 1 }], expectedTotal,
    address: { recipientName: 'Synthetic Recipient', mobile: `017${randomInt(10_000_000, 100_000_000)}`,
      addressLine: 'House 1, Road 2, Synthetic Area', city: 'Dhaka' },
  });
  if (placed.kind !== 'placed') throw new Error(`Expected a new Order, got ${placed.kind}`);
  return { productId: created.id, expectedTotal };
}

it('N-46-01 the closure read refuses a caller without a Bearer token with the bounded 401', async () => {
  expectEnvelope(await send(closurePath, null), 401, 'AUTHENTICATION_REQUIRED');
}, 120_000);

/** Customers are fresh and the Product is created through operator SQL, so this case is skipped without the harness. */
it.skipIf(!process.env[testSchemaVariable])(
  'N-46-01 a Customer requests closure with one open Order: 200, then a new placement is 409 ACCOUNT_CLOSING and the history stays readable',
  async () => {
    const baseUrl = apiBase();
    const customer = syntheticUser('closecust');
    await registerUser(customer, { baseUrl });
    const { productId, expectedTotal } = await placePlainOrderAsCustomer(baseUrl, customer);

    const requested = await send(closurePath, await accessToken(customer),
      { method: 'POST', json: { currentPassword: customer.password } });
    expect(requested.status).toBe(200);
    expect(requested.cacheControl).toContain('no-store');
    expect(Object.keys(requested.body).sort()).toEqual(['openItems', 'requestedAt', 'state']);
    expect(requested.body.state).toBe('CLOSURE_REQUESTED');
    expect(requested.body.openItems).toBe(1);
    expect(typeof requested.body.requestedAt).toBe('string');

    const refused = await send(myOrdersPath, await accessToken(customer), {
      method: 'POST',
      json: { placementId: randomUUID(), paymentMethod: 'COD', lines: [{ productId, quantity: 1 }], expectedTotal,
        address: { recipientName: 'Synthetic Recipient', mobile: `017${randomInt(10_000_000, 100_000_000)}`,
          addressLine: 'House 1, Road 2, Synthetic Area', city: 'Dhaka' } },
    });
    expectEnvelope(refused, 409, 'ACCOUNT_CLOSING');

    const history = await send(myOrdersPath, await accessToken(customer));
    expect(history.status).toBe(200);
    expect(history.cacheControl).toContain('no-store');
    expect((history.body.items as unknown[]).length).toBe(1);
  }, 120_000);
