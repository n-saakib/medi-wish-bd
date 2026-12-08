import { randomBytes, randomInt, randomUUID } from 'node:crypto';
import { expect, it } from 'vitest';
import { putCartLine } from '../src/lib/accountCart';
import { createCatalogClient } from '../src/lib/catalog';
import * as checkout from '../src/lib/checkout';
import { createSessionClient, type SessionClient } from '../src/lib/session';
import { registerUser } from '../src/lib/user';
import { grantRole, testGatewayUrlVariable, testSchemaVariable } from './browser/testApi';

/**
 * N-27-01 (Ticket 27, sanity): the real `src/lib/checkout` client against the packaged API started by `testApi.ts`
 * (run only under the E2E plan section 11 wrapper, which sets `MEDI_WISH_API_URL`). Written test-first on 2026-12-08;
 * T3 typed it against the real `PlacementBody`, `PaymentStartBody` and `startAccountPayment`. Steps that need
 * `grantRole` skip when the run's schema is unset; a skip is "not run", never a pass.
 */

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

it.skipIf(!process.env[testSchemaVariable])('N-27-01 the real client places ONLINE, opens one attempt, replays it, and is refused without a Bearer',
  { timeout: 30_000 }, async () => {
    const baseUrl = apiBase();
    const admin = syntheticUser('n27admin');
    const customer = syntheticUser('n27cust');
    await registerUser(admin, { baseUrl });
    await registerUser(customer, { baseUrl });
    grantRole(admin.username, 'ADMIN');

    const catalog = createCatalogClient(await signedIn(admin));
    const category = await catalog.createCategory({ id: randomUUID(), name: `Online IT ${randomBytes(4).toString('hex')}` });
    const draft = {
      id: randomUUID(), kind: 'EQUIPMENT' as const, name: `Synthetic oximeter ${randomBytes(4).toString('hex')}`,
      brandName: null, genericName: null, dosageForm: null, manufacturer: 'Synthetic Care', categoryId: category.id,
      saleUnit: '1 piece', description: null, requireValidation: false,
    };
    const created = await catalog.createProduct(draft);
    const priced = await catalog.updatePricing(created.id, { sellingPrice: '55.00', mrp: null, version: created.version });
    const { id, kind, ...fields } = draft;
    expect([id, kind]).toEqual([created.id, 'EQUIPMENT']);
    expect((await catalog.updateProduct(created.id, { ...fields, active: true, version: priced.version })).status).toBe('ACTIVE');

    // Step 1: place ONLINE through the Ticket 25 client.
    const session = await signedIn(customer);
    const cart = await putCartLine(session, created.id, 1);
    const fee = await checkout.loadDeliveryFee(undefined, { baseUrl });
    const total = checkout.checkoutTotal(cart.cart.summary.items, fee);
    const body: checkout.PlacementBody = {
      placementId: randomUUID(), paymentMethod: 'ONLINE', lines: [{ productId: created.id, quantity: 1 }], expectedTotal: total,
      address: { recipientName: 'Synthetic Recipient', mobile: `017${randomInt(10_000_000, 100_000_000)}`,
        addressLine: 'House 1, Road 2, Synthetic Area', city: 'Dhaka' },
    };
    const placed = await checkout.placeAccountOrder(session, body);
    if (placed.kind !== 'placed') throw new Error(`Expected a new Order, got ${placed.kind}`);
    expect(placed.order).toMatchObject({ status: 'PLACED', paymentMethod: 'ONLINE', summary: { total } });

    // Step 2: initiate through `startAccountPayment`, then repeat with the same key.
    const initiation: checkout.PaymentStartBody = { trackingNumber: placed.order.trackingNumber, attemptKey: randomUUID(), expectedAmount: total };
    const opened = await checkout.startAccountPayment(await signedIn(customer), initiation);
    expect(opened.replayed).toBe(false);
    expect(opened.attempt).toMatchObject({ state: 'OPEN', amount: total, currency: 'BDT' });
    const gatewayOrigin = process.env[testGatewayUrlVariable];
    expect(gatewayOrigin, 'the stub origin from the test API setup').toBeTruthy();
    if (opened.attempt.state !== 'OPEN') throw new Error('Expected an OPEN attempt');
    expect(new URL(opened.attempt.gatewayUrl).origin === gatewayOrigin, 'the gateway URL is on the stub origin')
      .toBe(true);
    const repeated = await checkout.startAccountPayment(await signedIn(customer), initiation);
    expect(repeated.replayed).toBe(true);
    expect(repeated.attempt.state === 'OPEN' && repeated.attempt.gatewayUrl === opened.attempt.gatewayUrl, 'the same gateway URL')
      .toBe(true);

    // Step 3: the account initiation without a Bearer is the bounded 401.
    const anonymous = await fetch(new URL('/api/user/me/orders/payment-attempts', baseUrl), {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(initiation),
    });
    expect(anonymous.status).toBe(401);
    expect(anonymous.headers.get('cache-control')).toContain('no-store');
    const text = await anonymous.text();
    expect(text.includes(initiation.attemptKey), 'the request is not echoed').toBe(false);
    const envelope = JSON.parse(text) as Record<string, unknown>;
    expect(Object.keys(envelope).sort()).toEqual(['code', 'message', 'requestId']);
    expect(envelope.code).toBe('AUTHENTICATION_REQUIRED');
    expect(envelope.requestId).toBe(anonymous.headers.get('x-request-id'));
  });
