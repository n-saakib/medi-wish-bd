import { randomBytes, randomInt, randomUUID } from 'node:crypto';
import { expect, it } from 'vitest';
import { putCartLine } from '../src/lib/accountCart';
import { createCatalogClient } from '../src/lib/catalog';
import { checkoutTotal, loadDeliveryFee, placeAccountOrder } from '../src/lib/checkout';
import { createSessionClient } from '../src/lib/session';
import { registerUser } from '../src/lib/user';
import {
  awaitDeliveryState, deliveryKeys, eventKeys, notificationStatus, notificationStatusBody, statusKeys,
} from './browser/notificationStatus';
import { grantRole, testSchemaVariable } from './browser/testApi';

/** Set only under the test API harness, which owns the operator SQL (`grantRole`) the account journey needs. */
const schema = process.env[testSchemaVariable];

function apiBase(): string {
  const baseUrl = process.env.MEDI_WISH_API_URL;
  if (!baseUrl) throw new Error('Set MEDI_WISH_API_URL to the running test backend before integration tests.');
  return baseUrl;
}

type SyntheticUser = { username: string; mobile: string; email: string; password: string };

function syntheticUser(prefix: string): SyntheticUser {
  const suffix = randomBytes(4).toString('hex');
  return { username: `${prefix}.${suffix}`, mobile: `018${randomInt(10_000_000, 100_000_000)}`,
    email: `${prefix}.${suffix}@example.test`, password: `Synthetic-${randomBytes(8).toString('hex')}` };
}

/** A fresh access token: Node fetch keeps no refresh cookie, and the test API's access tokens live 10 s. */
async function accessToken(user: SyntheticUser): Promise<string> {
  return (await createSessionClient({ baseUrl: apiBase() }).signIn(user.username, user.password)).accessToken;
}

/** A well-formed Tracking Number (Crockford Base32) that names no Order. */
function unknownTrackingNumber(): string {
  const alphabet = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
  const group = () => Array.from({ length: 4 }, () => alphabet[randomInt(alphabet.length)]).join('');
  return `MW-${group()}-${group()}`;
}

/**
 * Places one account Order through the real clients: an Admin (granted by operator SQL) creates and prices an Equipment
 * Product, and the Customer puts it in the account cart and places it. Returns the Tracking Number.
 */
async function placeOrderAsCustomer(baseUrl: string, customer: SyntheticUser): Promise<string> {
  const admin = syntheticUser('ntadmin');
  await registerUser(admin, { baseUrl });
  grantRole(admin.username, 'ADMIN');
  const staff = createSessionClient({ baseUrl });
  await staff.signIn(admin.username, admin.password);
  const catalog = createCatalogClient(staff);
  const category = await catalog.createCategory({ id: randomUUID(), name: `Notify IT ${randomBytes(4).toString('hex')}` });
  const draft = {
    id: randomUUID(), kind: 'EQUIPMENT' as const, name: `Synthetic scale ${randomBytes(4).toString('hex')}`,
    brandName: null, genericName: null, dosageForm: null, manufacturer: 'Synthetic Care', categoryId: category.id,
    saleUnit: '1 piece', description: null, requireValidation: false,
  };
  const created = await catalog.createProduct(draft);
  const priced = await catalog.updatePricing(created.id, { sellingPrice: '36.00', mrp: null, version: created.version });
  const { id, kind, ...fields } = draft;
  expect([id, kind]).toEqual([created.id, 'EQUIPMENT']);
  expect((await catalog.updateProduct(created.id, { ...fields, active: true, version: priced.version })).status)
    .toBe('ACTIVE');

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

/**
 * The Customer, signed in now (an earlier poll may outlast a 10 s token), reads the status of `trackingNumber` and is
 * refused with the bounded `403 ACCESS_DENIED` body, without an echo of the Tracking Number in any letter case.
 */
async function expectCustomerDenied(baseUrl: string, customer: SyntheticUser, trackingNumber: string): Promise<void> {
  const denied = await notificationStatus(await accessToken(customer), trackingNumber, baseUrl);
  expect(denied.response.status).toBe(403);
  expect(denied.response.headers.get('cache-control')).toContain('no-store');
  const requestId = denied.response.headers.get('x-request-id');
  expect(requestId).toMatch(/^[A-Za-z0-9_-]{1,64}$/);
  expect(denied.text.toUpperCase(), 'the Tracking Number is not echoed in any case').not.toContain(trackingNumber);
  const body = denied.body as Record<string, unknown>;
  expect(Object.keys(body).sort()).toEqual(['code', 'message', 'requestId']);
  expect(body).toMatchObject({ code: 'ACCESS_DENIED', requestId });
}

/** The account journey needs operator SQL (`grantRole`), so it is skipped, and reported as skipped, without the harness. */
it.skipIf(!schema)('N-26-01 an account Order is sent by SMS and email; its own Customer may not read the notification status', async () => {
  const baseUrl = apiBase();
  const customer = syntheticUser('ntcust');
  await registerUser(customer, { baseUrl });
  const trackingNumber = await placeOrderAsCustomer(baseUrl, customer);
  const moderator = syntheticUser('ntmod');
  await registerUser(moderator, { baseUrl });
  grantRole(moderator.username, 'MODERATOR');
  const signIn = () => accessToken(moderator);

  const sms = await awaitDeliveryState(signIn, trackingNumber, 'SMS', 'SENT', 15_000, baseUrl);
  const email = await awaitDeliveryState(signIn, trackingNumber, 'EMAIL', 'SENT', 15_000, baseUrl);
  for (const delivery of [sms, email]) {
    expect(delivery).toMatchObject({ state: 'SENT', attempts: 1, outcome: null, nextAttemptAt: null });
  }

  const read = await notificationStatus(await signIn(), trackingNumber, baseUrl);
  expect(read.response.status).toBe(200);
  expect(read.response.headers.get('cache-control')).toContain('no-store');
  expect(read.response.headers.get('x-request-id')).toMatch(/^[A-Za-z0-9_-]{1,64}$/);
  expect(read.text, 'no Tracking Number echo').not.toContain(trackingNumber);
  const status = notificationStatusBody(read.body);
  expect(Object.keys(read.body as object).sort()).toEqual(statusKeys);
  expect(status.events).toHaveLength(1);
  const [event] = status.events;
  expect(Object.keys(event).sort()).toEqual(eventKeys);
  expect(event).toMatchObject({ type: 'ORDER_PLACED', state: 'PROCESSED' });
  expect(event.deliveries.map((delivery) => delivery.channel)).toEqual(['SMS', 'EMAIL']);
  for (const delivery of event.deliveries) {
    expect(Object.keys(delivery).sort()).toEqual(deliveryKeys);
    expect(delivery).toMatchObject({ state: 'SENT', attempts: 1, outcome: null, nextAttemptAt: null });
  }

  await expectCustomerDenied(baseUrl, customer, trackingNumber);
}, 60_000);

/**
 * Runs against any API, harness or not: a fresh Customer reads a well-formed unknown Tracking Number, which the role
 * check refuses before any lookup.
 */
it('N-26-01 a Customer may not read the notification status (denied path)', async () => {
  const baseUrl = apiBase();
  const customer = syntheticUser('ntcust');
  await registerUser(customer, { baseUrl });
  await expectCustomerDenied(baseUrl, customer, unknownTrackingNumber());
});
