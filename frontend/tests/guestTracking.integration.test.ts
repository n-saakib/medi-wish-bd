import { randomBytes, randomInt, randomUUID } from 'node:crypto';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { expect, it } from 'vitest';
import type { ApiClientOptions, ApiFetch } from '../src/lib/api';
import { createCatalogClient } from '../src/lib/catalog';
import { checkoutTotal, loadDeliveryFee, openGuestCheckout, placeGuestOrder, trackingNumberPattern } from '../src/lib/checkout';
import { createSessionClient, type SessionClient } from '../src/lib/session';
import { registerUser } from '../src/lib/user';
import { grantRole, testSchemaVariable } from './browser/testApi';

// Ticket 30 at the real API in plain Node (plan 8.3; E2E plan, Node integration test): a guest Order placed through the
// real checkout client is opened, read and ended through the real tracking client (A15). Written test-first on
// 2026-12-08: until T3 adds `src/lib/guestTracking.ts` the import below fails, and until T4 wires the routes the first
// lookup does not answer `204`. Passwords and Tracking Numbers are never printed: failures name the step.

/**
 * The tracking client of plan 7.5 (A15), as the test expects it. Each call takes `ApiClientOptions` last, as the other
 * clients do (`openGuestCheckout`, `placeGuestOrder`), so Node can pass the API URL and a cookie-carrying fetch.
 */
type GuestTrackingClient = {
  lookupGuestOrder(csrfToken: string, body: { trackingNumber: string; password: string }, options?: ApiClientOptions):
    Promise<'opened' | 'mismatch' | 'limited' | 'invalid'>;
  loadTrackedOrder(options?: ApiClientOptions): Promise<{ kind: 'found'; order: Record<string, unknown> } | { kind: 'noAccess' }>;
  endTrackedOrder(csrfToken: string, options?: ApiClientOptions): Promise<void>;
};

/** Loads `src/lib/guestTracking.ts` at run time, so type checking passes before the module exists. */
async function guestTrackingClient(): Promise<GuestTrackingClient> {
  const location = pathToFileURL(path.resolve(import.meta.dirname, '../src/lib/guestTracking.ts')).href;
  return await import(/* @vite-ignore */ location) as GuestTrackingClient;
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

/**
 * One browser session's cookie jar by hand (Node keeps none): sends every held cookie and stores each `Set-Cookie`,
 * dropping one cleared with `Max-Age=0`. Values stay in memory and are never printed.
 */
function cookieJar() {
  const cookies = new Map<string, string>();
  const send: ApiFetch = async (input, init) => {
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
  return { fetch: send, has: (name: string) => cookies.has(name) };
}

/** Products exist only through staff routes, and staff only through the harness's operator SQL (`grantRole`). */
it.skipIf(!process.env[testSchemaVariable])('ticket 30: a guest Order opens, reads and ends through the real tracking client',
  { timeout: 15_000 }, async () => {
    const baseUrl = apiBase();
    const client = await guestTrackingClient();
    const admin = syntheticUser('gtadmin');
    await registerUser(admin, { baseUrl });
    grantRole(admin.username, 'ADMIN');

    const catalog = createCatalogClient(await signedIn(admin));
    const category = await catalog.createCategory({ id: randomUUID(), name: `Tracking IT ${randomBytes(4).toString('hex')}` });
    const draft = {
      id: randomUUID(), kind: 'EQUIPMENT' as const, name: `Synthetic oximeter ${randomBytes(4).toString('hex')}`,
      brandName: null, genericName: null, dosageForm: null, manufacturer: 'Synthetic Care', categoryId: category.id,
      saleUnit: '1 piece', description: null, requireValidation: false,
    };
    const created = await catalog.createProduct(draft);
    const priced = await catalog.updatePricing(created.id, { sellingPrice: '31.00', mrp: null, version: created.version });
    const { id, kind, ...fields } = draft;
    expect([id, kind]).toEqual([created.id, 'EQUIPMENT']);
    await catalog.updateProduct(created.id, { ...fields, active: true, version: priced.version });

    const jar = cookieJar();
    const options: ApiClientOptions = { baseUrl, fetch: jar.fetch };
    const csrfAnswer = await jar.fetch(new URL('/api/auth/csrf', baseUrl), { method: 'GET' });
    expect(csrfAnswer.status, 'the CSRF token').toBe(200);
    const { csrfToken } = await csrfAnswer.json() as { csrfToken: string };
    await openGuestCheckout(csrfToken, options);
    const total = checkoutTotal('31.00', await loadDeliveryFee(undefined, { baseUrl }));
    const placed = await placeGuestOrder(csrfToken, {
      placementId: randomUUID(), paymentMethod: 'COD', lines: [{ productId: created.id, quantity: 1 }], expectedTotal: total,
      address: { recipientName: 'Synthetic Recipient', mobile: `017${randomInt(10_000_000, 100_000_000)}`,
        addressLine: 'House 1, Road 2, Synthetic Area', city: 'Dhaka' },
    }, options);
    if (placed.kind !== 'placed' || placed.guestPassword === null) throw new Error(`Expected a new guest Order, got ${placed.kind}`);
    const { trackingNumber } = placed.order;
    expect(trackingNumberPattern.test(trackingNumber), 'a Tracking Number').toBe(true);
    const password = placed.guestPassword;
    const wrong = password.split('').reverse().join('');
    expect(wrong === password, 'the wrong password differs').toBe(false);

    expect(await client.lookupGuestOrder(csrfToken, { trackingNumber, password: wrong }, options), 'a wrong password')
      .toBe('mismatch');
    expect(jar.has('MW_GUEST_ORDER'), 'a mismatch sets no access cookie').toBe(false);
    expect(await client.lookupGuestOrder(csrfToken, { trackingNumber, password }, options), 'the right pair').toBe('opened');
    expect(jar.has('MW_GUEST_ORDER'), 'the lookup set the access cookie').toBe(true);

    const found = await client.loadTrackedOrder(options);
    if (found.kind !== 'found') throw new Error(`Expected the tracked Order, got ${found.kind}`);
    expect(found.order.trackingNumber === trackingNumber, 'the tracked Order is the placed one').toBe(true);
    expect(found.order).toMatchObject({ status: 'PLACED', paymentMethod: 'COD', summary: { total } });
    expect(found.order, 'the tracked Order carries no id').not.toHaveProperty('id');

    await client.endTrackedOrder(csrfToken, options);
    expect(jar.has('MW_GUEST_ORDER'), 'ending access cleared the cookie').toBe(false);
    expect(await client.loadTrackedOrder(options), 'no access after the end').toEqual({ kind: 'noAccess' });
  });
