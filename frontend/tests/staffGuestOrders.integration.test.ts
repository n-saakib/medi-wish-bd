import { randomBytes, randomInt, randomUUID } from 'node:crypto';
import { expect, it } from 'vitest';
import { ApiError } from '../src/lib/api';
import { createCatalogClient } from '../src/lib/catalog';
import { checkoutTotal, loadDeliveryFee, openGuestCheckout, placeGuestOrder } from '../src/lib/checkout';
import { searchGuestOrders } from '../src/lib/staffGuestOrders';
import { createSessionClient, type SessionClient } from '../src/lib/session';
import { registerUser } from '../src/lib/user';
import { grantRole, testSchemaVariable } from './browser/testApi';

// Ticket 44 at the real API in plain Node (N-44-01): `searchGuestOrders` from `src/lib/staffGuestOrders.ts` against the
// running test backend. A Customer is refused with the bounded 403; under the harness a Moderator finds the guest Order a
// real checkout placed under a fresh mobile (a filtered success projects, newest first, no credentials) and an invalid
// filter or page maps to the bounded `INVALID_REQUEST` 400 (`ApiError`). Mobiles and Tracking Numbers are never printed:
// failures name the step.
// Written test-first on 2026-12-08: until T3 adds the client module this file fails to import it; until T4 wires the
// route the Customer read, the positive control of the refusal case, gets the catch-all denyAll 401 instead of 403.
// The client signature is the plan's: `searchGuestOrders(session, { mobile?, trackingNumber? }, page)` with normalized
// filters, resolving to the page `{ items, page, size, totalItems }`.

function apiBase(): string {
  const baseUrl = process.env.MEDI_WISH_API_URL;
  if (!baseUrl) throw new Error('Set MEDI_WISH_API_URL to the running test backend before integration tests.');
  return baseUrl;
}

function syntheticUser(prefix: string) {
  return { username: `${prefix}.${randomBytes(4).toString('hex')}`, mobile: `018${randomInt(10_000_000, 100_000_000)}`,
    password: `Synthetic-${randomBytes(8).toString('hex')}` };
}

/** A fresh sign-in per phase: Node fetch keeps no refresh cookie, and the test API's access tokens live 10 s. */
async function signedIn(user: { username: string; password: string }): Promise<SessionClient> {
  const session = createSessionClient({ baseUrl: apiBase() });
  await session.signIn(user.username, user.password);
  return session;
}

/** The bounded failure of `run`: its status and code, or a failure naming the step when it did not reject. */
async function refusal(run: () => Promise<unknown>, step: string): Promise<{ status: number; code: string }> {
  try {
    await run();
  } catch (error) {
    if (error instanceof ApiError) return { status: error.status, code: error.code };
    throw new Error(`${step}: rejected with something other than a bounded API error`);
  }
  throw new Error(`${step}: expected a refusal`);
}

/** One browser session's cookie jar by hand (Node keeps none), for the guest checkout's session cookies. */
function cookieJar() {
  const cookies = new Map<string, string>();
  const send = async (input: Parameters<typeof fetch>[0], init: RequestInit) => {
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
  return { fetch: send };
}

/** Places one guest Order with the checkout `mobile` through the real checkout client; returns its Tracking Number. */
async function placeGuestOrderUnder(baseUrl: string, mobile: string): Promise<string> {
  const admin = syntheticUser('sgadmin');
  await registerUser(admin, { baseUrl });
  grantRole(admin.username, 'ADMIN');
  const catalogPhase = async () => createCatalogClient(await signedIn(admin));
  const category = await (await catalogPhase()).createCategory({ id: randomUUID(), name: `Guest IT ${randomBytes(4).toString('hex')}` });
  const draft = {
    id: randomUUID(), kind: 'EQUIPMENT' as const, name: `Synthetic monitor ${randomBytes(4).toString('hex')}`,
    brandName: null, genericName: null, dosageForm: null, manufacturer: 'Synthetic Care', categoryId: category.id,
    saleUnit: '1 piece', description: null, requireValidation: false,
  };
  const created = await (await catalogPhase()).createProduct(draft);
  const priced = await (await catalogPhase()).updatePricing(created.id, { sellingPrice: '36.00', mrp: null, version: created.version });
  const { id, kind, ...fields } = draft;
  expect([id, kind]).toEqual([created.id, 'EQUIPMENT']);
  await (await catalogPhase()).updateProduct(created.id, { ...fields, active: true, version: priced.version });

  const jar = cookieJar();
  const options = { baseUrl, fetch: jar.fetch };
  const csrfAnswer = await jar.fetch(new URL('/api/auth/csrf', baseUrl), { method: 'GET' });
  expect(csrfAnswer.status, 'the CSRF token').toBe(200);
  const { csrfToken } = await csrfAnswer.json() as { csrfToken: string };
  await openGuestCheckout(csrfToken, options);
  const total = checkoutTotal('36.00', await loadDeliveryFee(undefined, { baseUrl }));
  const placed = await placeGuestOrder(csrfToken, {
    placementId: randomUUID(), paymentMethod: 'COD', lines: [{ productId: created.id, quantity: 1 }], expectedTotal: total,
    address: { recipientName: 'Synthetic Recipient', mobile, addressLine: 'House 1, Road 2, Synthetic Area', city: 'Dhaka' },
  }, options);
  if (placed.kind !== 'placed') throw new Error(`Expected a new guest Order, got ${placed.kind}`);
  return placed.order.trackingNumber;
}

it('N-44-01 the guest Order search refuses a Customer with the bounded 403', async () => {
  const baseUrl = apiBase();
  const customer = syntheticUser('sgcust');
  await registerUser(customer, { baseUrl });
  const session = await signedIn(customer);
  expect(await refusal(() => searchGuestOrders(session, { mobile: customer.mobile }, 0), 'the Customer search'))
    .toEqual({ status: 403, code: 'ACCESS_DENIED' });
});

/** Staff exist only through the harness's operator SQL (`grantRole`), so this case is skipped without it. */
it.skipIf(!process.env[testSchemaVariable])(
  'N-44-01 a Moderator finds a guest Order by mobile and Tracking Number; an invalid filter or page is a bounded 400',
  async () => {
    const baseUrl = apiBase();
    const mobile = `017${randomInt(10_000_000, 100_000_000)}`;
    const trackingNumber = await placeGuestOrderUnder(baseUrl, mobile);
    const moderator = syntheticUser('sgmod');
    await registerUser(moderator, { baseUrl });
    grantRole(moderator.username, 'MODERATOR');

    const byMobile = await searchGuestOrders(await signedIn(moderator), { mobile }, 0);
    expect(byMobile).toMatchObject({ page: 0, size: 20, totalItems: 1 });
    expect(byMobile.items.map((item) => item.trackingNumber === trackingNumber), 'the placed Order is listed').toEqual([true]);
    expect(byMobile.items[0], 'the row projects the listed fields').toMatchObject({
      status: 'PLACED', mobile, recipientName: 'Synthetic Recipient',
    });
    expect(Object.keys(byMobile.items[0]).sort(), 'no credential or binding key')
      .toEqual(['id', 'mobile', 'placedAt', 'recipientName', 'status', 'total', 'trackingNumber']);

    const byBoth = await searchGuestOrders(await signedIn(moderator), { mobile, trackingNumber }, 0);
    expect(byBoth.items.map((item) => item.trackingNumber === trackingNumber), 'both filters find it').toEqual([true]);
    const none = await searchGuestOrders(await signedIn(moderator), { mobile: `017${randomInt(10_000_000, 100_000_000)}` }, 0);
    expect(none).toMatchObject({ items: [], totalItems: 0 });

    const invalid = await signedIn(moderator);
    expect(await refusal(() => searchGuestOrders(invalid, { trackingNumber: 'MW-IIII-0000' }, 0), 'an invalid Tracking Number'))
      .toEqual({ status: 400, code: 'INVALID_REQUEST' });
    expect(await refusal(() => searchGuestOrders(invalid, { mobile }, -1), 'a negative page'))
      .toEqual({ status: 400, code: 'INVALID_REQUEST' });
  }, 120_000);
