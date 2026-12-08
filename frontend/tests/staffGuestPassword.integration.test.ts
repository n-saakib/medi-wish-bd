import { randomBytes, randomInt, randomUUID } from 'node:crypto';
import { expect, it } from 'vitest';
import { ApiError } from '../src/lib/api';
import { createCatalogClient } from '../src/lib/catalog';
import { checkoutTotal, loadDeliveryFee, openGuestCheckout, placeGuestOrder } from '../src/lib/checkout';
import { searchGuestOrders } from '../src/lib/staffGuestOrders';
import { loadStaffOrderDetail, regenerateGuestPassword } from '../src/lib/staffOrders';
import { createSessionClient, type SessionClient } from '../src/lib/session';
import { registerUser } from '../src/lib/user';
import { grantRole, testSchemaVariable } from './browser/testApi';

// Ticket 45 at the real API in plain Node (N-45-01): `regenerateGuestPassword` and the `guestAccess` projection of
// `src/lib/staffOrders.ts` against the running test backend. Under the harness a Moderator regenerates a guest Order
// placed by a real checkout: the verified answer projects the password once, the replay projects `null`, a not-verified
// check projects `null` with the version unchanged, and a stale, conflicting or invalid command maps to the bounded
// `ApiError` keys. Passwords, notes, mobiles and Tracking Numbers are never printed: failures name the step.
// Written test-first on 2026-12-08: until T3 adds `regenerateGuestPassword` and the `guestAccess` field this file fails
// to import and to typecheck; until T4 wires the route the commands get the catch-all denyAll 401.
// The client signature is the plan's: `regenerateGuestPassword(session, orderId, { commandId, credentialVersion, methods,
// outcome, note })`, resolving to `{ commandId, outcome, recordedAt, credentialVersion, password, replayed }`.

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

const displayPassword = /^[0-9A-HJKMNP-TV-Z]{4}(-[0-9A-HJKMNP-TV-Z]{4}){2}$/;

/** Staff exist only through the harness's operator SQL (`grantRole`), so this case is skipped without it. */
it.skipIf(!process.env[testSchemaVariable])(
  'N-45-01 a Moderator regenerates a guest password: the answer projects it once, a replay and a not-verified check project null, and a bad command is a bounded error',
  async () => {
    const baseUrl = apiBase();
    const mobile = `017${randomInt(10_000_000, 100_000_000)}`;
    const trackingNumber = await placeGuestOrderUnder(baseUrl, mobile);
    const moderator = syntheticUser('sgpmod');
    await registerUser(moderator, { baseUrl });
    grantRole(moderator.username, 'MODERATOR');

    const found = await searchGuestOrders(await signedIn(moderator), { mobile, trackingNumber }, 0);
    expect(found.items.map((item) => item.trackingNumber === trackingNumber), 'the placed Order is listed').toEqual([true]);
    const orderId = found.items[0].id;
    const detailOf = async () => {
      const result = await loadStaffOrderDetail(await signedIn(moderator), orderId);
      if (result.kind !== 'found') throw new Error('the detail read found no Order');
      return result.order;
    };
    const note = `Synthetic check ${randomBytes(4).toString('hex')}`;
    const command = (credentialVersion: number, overrides: Partial<Parameters<typeof regenerateGuestPassword>[2]> = {}) => ({
      commandId: randomUUID(), credentialVersion, methods: ['PRODUCTS' as const, 'ADDRESS' as const],
      outcome: 'VERIFIED' as const, note, ...overrides,
    });

    expect((await detailOf()).guestAccess, 'a guest Order projects its credential version').toEqual({ credentialVersion: 1 });

    const first = command(1);
    const fresh = await regenerateGuestPassword(await signedIn(moderator), orderId, first);
    expect(Object.keys(fresh).sort(), 'the answer keys')
      .toEqual(['commandId', 'credentialVersion', 'outcome', 'password', 'recordedAt', 'replayed']);
    expect(fresh.password !== null && displayPassword.test(fresh.password), 'a fresh verified answer projects the password').toBe(true);
    expect([fresh.commandId === first.commandId, fresh.outcome, fresh.credentialVersion, fresh.replayed], 'the fresh answer')
      .toEqual([true, 'VERIFIED', 2, false]);
    expect((await detailOf()).guestAccess, 'the detail projects the new version').toEqual({ credentialVersion: 2 });

    const replay = await regenerateGuestPassword(await signedIn(moderator), orderId, first);
    expect(replay.password === null, 'a replay projects no password').toBe(true);
    expect([replay.replayed, replay.credentialVersion, replay.recordedAt === fresh.recordedAt], 'the replay answer')
      .toEqual([true, 2, true]);

    const recorded = await regenerateGuestPassword(await signedIn(moderator), orderId,
      command(2, { outcome: 'NOT_VERIFIED' }));
    expect(recorded.password === null, 'a not-verified check projects no password').toBe(true);
    expect([recorded.outcome, recorded.credentialVersion, recorded.replayed], 'the not-verified answer')
      .toEqual(['NOT_VERIFIED', 2, false]);
    expect((await detailOf()).guestAccess, 'a not-verified check leaves the version').toEqual({ credentialVersion: 2 });

    const phase = async () => regenerateGuestPassword(await signedIn(moderator), orderId, command(1));
    expect(await refusal(phase, 'a stale version'), 'a stale version').toEqual({ status: 409, code: 'STALE_UPDATE' });
    expect(await refusal(async () => regenerateGuestPassword(await signedIn(moderator), orderId,
      { ...first, outcome: 'NOT_VERIFIED' }), 'a reused command id'), 'a reused command id')
      .toEqual({ status: 409, code: 'ID_CONFLICT' });
    expect(await refusal(async () => regenerateGuestPassword(await signedIn(moderator), orderId, command(2, { note: '   ' })),
      'a blank note'), 'a blank note').toEqual({ status: 400, code: 'INVALID_REQUEST' });
    expect(await refusal(async () => regenerateGuestPassword(await signedIn(moderator), randomUUID(), command(1)),
      'an unknown Order'), 'an unknown Order').toMatchObject({ status: 404 });
    expect((await detailOf()).guestAccess, 'refused commands leave the version').toEqual({ credentialVersion: 2 });
  }, 180_000);

it('N-45-01 a Customer is refused with the bounded 403', async () => {
  const baseUrl = apiBase();
  const customer = syntheticUser('sgpcust');
  await registerUser(customer, { baseUrl });
  const session = await signedIn(customer);
  expect(await refusal(() => regenerateGuestPassword(session, randomUUID(), {
    commandId: randomUUID(), credentialVersion: 1, methods: ['OTHER'], outcome: 'NOT_VERIFIED', note: 'Synthetic check',
  }), 'the Customer command'), 'the Customer command').toEqual({ status: 403, code: 'ACCESS_DENIED' });
});
