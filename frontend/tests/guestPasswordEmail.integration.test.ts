import { randomBytes, randomInt, randomUUID } from 'node:crypto';
import { expect, it } from 'vitest';
import { ApiError, type ApiClientOptions } from '../src/lib/api';
import { createCatalogClient } from '../src/lib/catalog';
import * as checkoutModule from '../src/lib/checkout';
import { createSessionClient, type SessionClient } from '../src/lib/session';
import { registerUser } from '../src/lib/user';
import { grantRole, testSchemaVariable } from './browser/testApi';

// Ticket 32 at the real API in plain Node (N-32-01): the client functions of `src/lib/checkout.ts` and
// `src/lib/storeSettings.ts` against the running test backend. Under the harness an Admin enables the option, a guest
// Order with an email is placed through the real checkout client and the send maps to the sent result; the option is then
// restored. Always: a refused send (unknown Tracking Number) and a Customer setting write map to their bounded error keys.
// Passwords, Tracking Numbers, mobiles and emails are never printed: failures name the step.
//
// Written test-first on 2026-12-09. The plan (T3) names `loadGuestCheckoutOptions` and `sendGuestPasswordEmail` in
// `src/lib/checkout.ts` and the module `src/lib/storeSettings.ts`, but no signatures; the ones below follow the existing
// clients (`loadDeliveryFee`, `placeGuestOrder`, `regenerateGuestPassword`) and the storeSettings function names are this
// test's assumption (`loadGuestPasswordEmailSetting`, `saveGuestPasswordEmailSetting`). They are reached through a
// local contract type and a dynamic import, so the project typechecks before T3; until T3 the test fails at run time.

/** The Ticket 32 additions to `src/lib/checkout.ts` this test expects. */
type CheckoutEmailClient = {
  loadGuestCheckoutOptions(signal?: AbortSignal, options?: ApiClientOptions): Promise<{ passwordEmail: boolean }>;
  sendGuestPasswordEmail(csrfToken: string, body: { commandId: string; trackingNumber: string; password: string },
    options?: ApiClientOptions): Promise<{ commandId: string; outcome: 'SENT' | 'FAILED' | 'UNKNOWN'; replayed: boolean }>;
  placeGuestOrder: typeof checkoutModule.placeGuestOrder;
};

/** The Admin setting client this test expects in `src/lib/storeSettings.ts`. */
type StoreSettingsClient = {
  loadGuestPasswordEmailSetting(session: SessionClient): Promise<{ enabled: boolean }>;
  saveGuestPasswordEmailSetting(session: SessionClient, enabled: boolean): Promise<{ enabled: boolean }>;
};

const checkout = checkoutModule as unknown as CheckoutEmailClient;

/** `src/lib/storeSettings.ts`, imported at run time (the module is added by T3). */
async function storeSettings(): Promise<StoreSettingsClient> {
  const path = '../src/lib/storeSettings';
  return await import(/* @vite-ignore */ path) as StoreSettingsClient;
}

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

/** One browser session's cookie jar by hand (Node keeps none), for the guest checkout's binding cookie. */
function cookieJar() {
  const cookies = new Map<string, string>();
  const send = async (input: Parameters<typeof fetch>[0], init: RequestInit = {}) => {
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

/** A guest checkout session: its own cookie jar holding the binding, the client options and the CSRF token. */
async function guestSession(baseUrl: string): Promise<{ options: ApiClientOptions; csrfToken: string }> {
  const jar = cookieJar();
  const options = { baseUrl, fetch: jar.fetch };
  const csrfAnswer = await jar.fetch(new URL('/api/auth/csrf', baseUrl), { method: 'GET' });
  expect(csrfAnswer.status, 'the CSRF token').toBe(200);
  const { csrfToken } = await csrfAnswer.json() as { csrfToken: string };
  await checkoutModule.openGuestCheckout(csrfToken, options);
  return { options, csrfToken };
}

/** One active priced Product created by `admin` through the catalog client; returns its id. */
async function seedProduct(admin: { username: string; password: string }): Promise<string> {
  const catalogPhase = async () => createCatalogClient(await signedIn(admin));
  const category = await (await catalogPhase()).createCategory({ id: randomUUID(), name: `Email IT ${randomBytes(4).toString('hex')}` });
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
  return created.id;
}

/** Staff exist only through the harness's operator SQL (`grantRole`), so this case is skipped without it. */
it.skipIf(!process.env[testSchemaVariable])(
  'N-32-01 with the option on, a guest Order placed with an email sends its password once and maps to the sent result',
  async () => {
    const baseUrl = apiBase();
    const settings = await storeSettings();
    const admin = syntheticUser('gpeadmin');
    await registerUser(admin, { baseUrl });
    grantRole(admin.username, 'ADMIN');
    const prior = (await settings.loadGuestPasswordEmailSetting(await signedIn(admin))).enabled;
    try {
      expect(await settings.saveGuestPasswordEmailSetting(await signedIn(admin), true), 'the saved setting')
        .toEqual({ enabled: true });
      expect(await checkout.loadGuestCheckoutOptions(undefined, { baseUrl }), 'the public options')
        .toEqual({ passwordEmail: true });

      const productId = await seedProduct(admin);
      const guest = await guestSession(baseUrl);
      const total = checkoutModule.checkoutTotal('36.00', await checkoutModule.loadDeliveryFee(undefined, { baseUrl }));
      const placed = await checkout.placeGuestOrder(guest.csrfToken, {
        placementId: randomUUID(), paymentMethod: 'COD', lines: [{ productId, quantity: 1 }], expectedTotal: total,
        address: { recipientName: 'Synthetic Recipient', mobile: `017${randomInt(10_000_000, 100_000_000)}`,
          addressLine: 'House 1, Road 2, Synthetic Area', city: 'Dhaka' },
        email: `guest.${randomBytes(6).toString('hex')}@example.test`,
      } as Parameters<typeof checkoutModule.placeGuestOrder>[1], guest.options);
      if (placed.kind !== 'placed') throw new Error(`Expected a new guest Order, got ${placed.kind}`);
      const { trackingNumber } = placed.order;
      const password = (placed as unknown as { guestPassword?: string }).guestPassword;
      expect(typeof password === 'string', 'the placement projects the password').toBe(true);
      expect((placed as unknown as { passwordEmail?: boolean }).passwordEmail, 'the placement offers the email').toBe(true);

      const commandId = randomUUID();
      const sent = await checkout.sendGuestPasswordEmail(guest.csrfToken, { commandId, trackingNumber, password: password! },
        guest.options);
      expect(Object.keys(sent).sort(), 'the send result keys').toEqual(['commandId', 'outcome', 'replayed']);
      expect([sent.commandId === commandId, sent.outcome, sent.replayed], 'the sent result').toEqual([true, 'SENT', false]);
    } finally {
      await settings.saveGuestPasswordEmailSetting(await signedIn(admin), prior);
    }
  }, 180_000);

it('N-32-01 a refused send and a Customer setting write map to their bounded error keys', async () => {
  const baseUrl = apiBase();
  const guest = await guestSession(baseUrl);
  const unknown = `MW-${randomBytes(2).toString('hex').toUpperCase()}-ZZZZ`;
  expect(await refusal(() => checkout.sendGuestPasswordEmail(guest.csrfToken,
    { commandId: randomUUID(), trackingNumber: unknown, password: 'ABCD-EFGH-JKMN' }, guest.options), 'an unknown Order'),
  'an unknown Order').toEqual({ status: 401, code: 'AUTHENTICATION_FAILED' });

  const customer = syntheticUser('gpecust');
  await registerUser(customer, { baseUrl });
  const settings = await storeSettings();
  expect(await refusal(async () => settings.saveGuestPasswordEmailSetting(await signedIn(customer), true),
    'the Customer write'), 'the Customer write').toEqual({ status: 403, code: 'ACCESS_DENIED' });
});
