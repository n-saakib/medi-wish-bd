// What the API integration tests share: synthetic Users and fresh sign-ins, the raw answer behind a client call, one
// browser's cookies for a guest, and the journey steps that set up an Order through the real `src/lib` clients.
// Every failure names the step and never prints a password, token, mobile, note or Tracking Number.

import { randomBytes, randomInt, randomUUID } from 'node:crypto';
import { expect } from 'vitest';
import { putCartLine } from '../src/lib/accountCart';
import { ApiError, apiRequest, endpoint, type ApiClientOptions, type ApiFetch } from '../src/lib/api';
import { createCatalogClient } from '../src/lib/catalog';
import {
  checkoutTotal, loadDeliveryFee, openGuestCheckout, placeAccountOrder, placeGuestOrder, type CheckoutAddress,
} from '../src/lib/checkout';
import { loadDeliveryOrders, pickUpDeliveryOrder } from '../src/lib/deliveryOrders';
import { loadOrderPage } from '../src/lib/orders';
import { createSessionClient, type SessionClient } from '../src/lib/session';
import { searchGuestOrders } from '../src/lib/staffGuestOrders';
import {
  confirmStaffOrder, loadDeliveryPeople, loadStaffOrderDetail, markReadyForDelivery, type StaffOrderDetail,
} from '../src/lib/staffOrders';
import { registerUser } from '../src/lib/user';
import { grantRole, type GrantableRole } from './browser/testApi';

export type SyntheticUser = { username: string; mobile: string; password: string };
/** A raw answer: `bytes` keeps a BOM that `text` drops, and `body` is `{}` unless the content type is JSON. */
type Answer = { status: number; headers: Headers; bytes: Buffer; text: string; body: Record<string, unknown> };
export type Recorder = { fetch: ApiFetch; last(): Answer };
type Guest = { csrfToken: string; options: ApiClientOptions; has(cookie: string): boolean };

export function apiBase(): string {
  const baseUrl = process.env.MEDI_WISH_API_URL;
  if (!baseUrl) throw new Error('Set MEDI_WISH_API_URL to the running test backend before integration tests.');
  return baseUrl;
}

/** A User nobody has registered yet; `prefix` has at most 11 characters, so the username fits the API's 20. */
export function syntheticUser(prefix: string): SyntheticUser {
  return { username: `${prefix}.${randomBytes(4).toString('hex')}`, mobile: `018${randomInt(10_000_000, 100_000_000)}`,
    password: `Synthetic-${randomBytes(8).toString('hex')}` };
}

export function syntheticAddress(): CheckoutAddress {
  return { recipientName: 'Synthetic Recipient', mobile: `017${randomInt(10_000_000, 100_000_000)}`,
    addressLine: 'House 1, Road 2, Synthetic Area', city: 'Dhaka' };
}

async function step<T>(name: string, run: () => Promise<T>): Promise<T> {
  try {
    return await run();
  } catch (error) {
    const answer = error instanceof ApiError ? `: ${error.status} ${error.code}` : '';
    throw new Error(`${name} failed${answer}`, { cause: error });
  }
}

/** A registered User without an email; a staff `role` is operator SQL and needs the test API harness. */
export async function freshUser(prefix: string, role?: GrantableRole): Promise<SyntheticUser> {
  const user = syntheticUser(prefix);
  await step(`freshUser ${prefix}: registration`, () => registerUser(user, { baseUrl: apiBase() }));
  if (role) grantRole(user.username, role);
  return user;
}

/** One sign-in per phase: Node fetch keeps no refresh cookie, and the test API's access tokens live 10 s. */
export async function signedIn(user: SyntheticUser, recorder?: Recorder): Promise<SessionClient> {
  const session = createSessionClient({ baseUrl: apiBase(), fetch: recorder?.fetch });
  await session.signIn(user.username, user.password);
  return session;
}

/** Sends a client's own request without a Bearer token, so the API itself answers the anonymous call. */
export function anonymousSession(recorder?: Recorder): Pick<SessionClient, 'authenticatedFetch'> {
  return {
    authenticatedFetch: (path, init, readResponse) =>
      apiRequest(recorder?.fetch ?? fetch, endpoint(path, apiBase()), init, readResponse),
  };
}

async function answerOf(response: Response): Promise<Answer> {
  const bytes = Buffer.from(await response.arrayBuffer());
  const text = new TextDecoder().decode(bytes);
  const json = response.headers.get('content-type')?.includes('json') === true && text !== '';
  return { status: response.status, headers: response.headers, bytes, text,
    body: json ? JSON.parse(text) as Record<string, unknown> : {} };
}

export function recordingFetch(inner: ApiFetch = fetch): Recorder {
  let answer: Answer | undefined;
  return {
    fetch: async (input, init) => {
      const response = await inner(input, init);
      answer = await answerOf(response.clone());
      return response;
    },
    last() {
      if (!answer) throw new Error('no answer was recorded');
      return answer;
    },
  };
}

/** A plain request, only for what a client hides. */
export async function send(path: string, init: RequestInit = {}, fetcher: ApiFetch = fetch): Promise<Answer> {
  return answerOf(await fetcher(new URL(path, apiBase()), init));
}

const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/** The bounded error envelope on the wire; no value in `absent` may come back. */
export function expectEnvelope(answer: Answer, status: number, code: string, absent: readonly string[] = []): void {
  const requestId = answer.headers.get('x-request-id');
  expect(answer.status, 'the refusal status').toBe(status);
  expect(answer.headers.get('cache-control'), 'the refusal is not cached').toBe('no-store');
  expect(Object.keys(answer.body).sort(), 'the envelope keys').toEqual(['code', 'message', 'requestId']);
  expect(answer.body.code, 'the envelope code').toBe(code);
  expect(requestId, 'the request id header').toMatch(uuidPattern);
  expect(answer.body.requestId, 'the envelope request id').toBe(requestId);
  expect(typeof answer.body.message === 'string' && answer.body.message.length <= 200, 'a bounded message').toBe(true);
  expect(answer.bytes.length, 'the envelope size').toBeLessThan(512);
  const text = answer.text.toLowerCase();
  expect(absent.filter((value) => text.includes(value.toLowerCase())).length, 'sent values in the envelope').toBe(0);
}

/** The status and code of the `ApiError` that `run` throws; fails, naming `step`, when it throws none. */
export async function refusal(step: string, run: () => Promise<unknown>): Promise<{ status: number; code: string }> {
  try {
    await run();
  } catch (error) {
    if (error instanceof ApiError) return { status: error.status, code: error.code };
    throw new Error(`${step}: rejected with something other than an ApiError`);
  }
  throw new Error(`${step}: expected a refusal`);
}

/** One browser's cookies by hand (Node keeps none): sends every held cookie and drops a cleared one. */
function cookieJar(): { fetch: ApiFetch; has(cookie: string): boolean } {
  const cookies = new Map<string, string>();
  return {
    fetch: async (input, init) => {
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
    },
    has: (cookie) => cookies.has(cookie),
  };
}

/** A guest checkout session: its own cookies holding the binding, and the CSRF token. */
export async function guestSession(): Promise<Guest> {
  const jar = cookieJar();
  const options = { baseUrl: apiBase(), fetch: jar.fetch };
  const csrfToken = await step('guestSession: CSRF token', () => createSessionClient(options).csrfToken());
  await step('guestSession: guest binding', () => openGuestCheckout(csrfToken, options));
  return { csrfToken, options, has: jar.has };
}

/** An active MEDICINE at `price`, in its own category, created by its own Admin (harness only); returns its id. */
export async function seedProduct(price: string, { requireValidation = false } = {}): Promise<string> {
  const admin = await freshUser('seedadmin', 'ADMIN');
  return step('seedProduct', async () => {
    const catalog = createCatalogClient(await signedIn(admin));
    const category = await catalog.createCategory({ id: randomUUID(), name: `Seed IT ${randomBytes(4).toString('hex')}` });
    const draft = {
      id: randomUUID(), kind: 'MEDICINE' as const, name: `Synthetic tablet ${randomBytes(4).toString('hex')}`,
      brandName: 'Synthetic', genericName: 'Syntheticol', dosageForm: 'Tablet 10 mg', manufacturer: 'Synthetic Care',
      categoryId: category.id, saleUnit: 'Strip of 10 tablets', description: null, requireValidation,
    };
    const created = await catalog.createProduct(draft);
    const priced = await catalog.updatePricing(created.id, { sellingPrice: price, mrp: null, version: created.version });
    const { id, kind, ...fields } = draft;
    if (created.id !== id || created.requireValidation !== requireValidation) {
      throw new Error(`the created ${kind} differs from its draft`);
    }
    await catalog.updateProduct(id, { ...fields, active: true, version: priced.version });
    return id;
  });
}

/** One account COD Order of `productId`; the Customer's cart holds nothing else. */
export async function placeAccountOrderFor(customer: SyntheticUser, productId: string, quantity = 1):
  Promise<{ orderId: string; trackingNumber: string; total: string }> {
  const session = await step('placeAccountOrderFor: sign-in', () => signedIn(customer));
  const { cart } = await step('placeAccountOrderFor: cart line', () => putCartLine(session, productId, quantity));
  const fee = await step('placeAccountOrderFor: Delivery Fee', () => loadDeliveryFee(undefined, { baseUrl: apiBase() }));
  const placed = await step('placeAccountOrderFor: placement', () => placeAccountOrder(session, {
    placementId: randomUUID(), paymentMethod: 'COD', lines: [{ productId, quantity }],
    expectedTotal: checkoutTotal(cart.summary.items, fee), address: syntheticAddress(),
  }));
  if (placed.kind !== 'placed') throw new Error(`placeAccountOrderFor: expected a new Order, got ${placed.kind}`);
  const { trackingNumber, summary } = placed.order;
  const { items } = await step('placeAccountOrderFor: Order history', () => loadOrderPage(session, 0));
  const listed = items.find((item) => item.trackingNumber === trackingNumber);
  if (!listed) throw new Error('placeAccountOrderFor: the new Order is not on the first history page');
  return { orderId: listed.id, trackingNumber, total: summary.total };
}

/** One guest COD Order of one `productId` at the `price` given to `seedProduct`. */
export async function placeGuestOrderFor(guest: Guest, productId: string, price: string,
  { mobile, email }: { mobile?: string; email?: string } = {}):
  Promise<{ trackingNumber: string; guestPassword: string; passwordEmail: boolean; total: string }> {
  const fee = await step('placeGuestOrderFor: Delivery Fee', () => loadDeliveryFee(undefined, { baseUrl: apiBase() }));
  const address = syntheticAddress();
  const placed = await step('placeGuestOrderFor: placement', () => placeGuestOrder(guest.csrfToken, {
    placementId: randomUUID(), paymentMethod: 'COD', lines: [{ productId, quantity: 1 }],
    expectedTotal: checkoutTotal(price, fee), address: { ...address, mobile: mobile ?? address.mobile },
    ...(email === undefined ? {} : { email }),
  }, guest.options));
  if (placed.kind !== 'placed' || placed.guestPassword === null) {
    throw new Error(`placeGuestOrderFor: expected a new guest Order, got ${placed.kind}`);
  }
  const { order, guestPassword, passwordEmail } = placed;
  return { trackingNumber: order.trackingNumber, guestPassword, passwordEmail, total: order.summary.total };
}

/** A guest placement answers no id, so staff find it by Tracking Number. */
export async function guestOrderId(moderator: SyntheticUser, trackingNumber: string): Promise<string> {
  const { items } = await step('guestOrderId: staff search',
    async () => searchGuestOrders(await signedIn(moderator), { trackingNumber }, 0));
  const found = items.find((item) => item.trackingNumber === trackingNumber);
  if (!found) throw new Error('guestOrderId: staff do not find the guest Order');
  return found.id;
}

async function readOrder(session: SessionClient, orderId: string): Promise<StaffOrderDetail> {
  const result = await loadStaffOrderDetail(session, orderId);
  if (result.kind !== 'found') throw new Error('the staff detail read found no Order');
  return result.order;
}

export async function staffOrder(staff: SyntheticUser, orderId: string): Promise<StaffOrderDetail> {
  return step('staffOrder', async () => readOrder(await signedIn(staff), orderId));
}

/**
 * Confirms a Placed Order that needs no review, readies it for `person` and has them pick it up; answers the version of
 * the Order, now Out for delivery.
 */
export async function outForDelivery(moderator: SyntheticUser, person: SyntheticUser, orderId: string):
  Promise<number> {
  const staff = await step('outForDelivery: Moderator sign-in', () => signedIn(moderator));
  const { version } = await step('outForDelivery: staff detail', () => readOrder(staff, orderId));
  const confirmed = await step('outForDelivery: confirm', () => confirmStaffOrder(staff, orderId, version));
  const people = await step('outForDelivery: delivery people', () => loadDeliveryPeople(staff));
  const offered = people.items.find((item) => item.username === person.username);
  if (!offered) throw new Error('outForDelivery: the DeliveryPerson is not offered');
  await step('outForDelivery: ready', () => markReadyForDelivery(staff, orderId, confirmed.version, offered.id));
  const courier = await step('outForDelivery: DeliveryPerson sign-in', () => signedIn(person));
  const ready = await step('outForDelivery: delivery list',
    () => loadDeliveryOrders(courier, 'READY_FOR_DELIVERY', 0));
  const item = ready.items.find((entry) => entry.id === orderId);
  if (!item) throw new Error('outForDelivery: the DeliveryPerson does not list the Order');
  const picked = await step('outForDelivery: pickup', () => pickUpDeliveryOrder(courier, orderId, item.version));
  return picked.version;
}

/** The UTC minute of an Order's last Delivered entry, which the collection dialog prefills as the collection time. */
export function deliveredMinute({ history }: StaffOrderDetail): string {
  const entry = history.filter((event) => event.status === 'DELIVERED').at(-1);
  if (!entry) throw new Error('the staff history has no Delivered entry');
  return `${new Date(entry.at).toISOString().slice(0, 16)}:00Z`;
}
