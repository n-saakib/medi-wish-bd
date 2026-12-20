import type { Browser, BrowserContext, Locator, Page, Request } from '@playwright/test';
import { ApiSession } from './apiSession';
import { bengaliOf, freshMobile } from './bengaliDigitsSupport';
import { banglaContext, banglaCopy, latinDigits, localeCookie } from './localeSupport';
import { createCategory, createProduct, expect, medicineDraft, staffContext } from './catalogSupport';
import {
  cartStorageKey, seedCartProduct, storedQuantities, test, waitForHydration, writeStoredCart, type StoredCart,
} from './cartSupport';
import { isPlacementRequest, syntheticRecipient } from './checkoutSupport';
import { deliveredOrder } from './deliveryOutcomeSupport';
import { deliveryPerson } from './dispatchSupport';
import { discountApi, discountDraft, getDiscountProduct } from './discountSupport';
import { isLookupRequest } from './guestTrackingSupport';
import { guestReviewOrder, plainOrder, seedReviewProducts } from './manualReviewSupport';
import {
  accountSender, approvedRefund, isRefundRecordRequest, refundableOrder, seedRecordProducts,
} from './refundSupport';
import { AddressApi, syntheticAddress } from './addressSupport';
import { storedProfile, syntheticDigits } from './profileSupport';
import { registerThroughApi, syntheticCustomer, type Customer } from './support';
import { searchRoute } from './searchSupport';
import { storedOrderOf } from './staffOrdersSupport';
import { apiUrl, frontendUrl } from './testApi';

/**
 * Ticket 65 T6 page specs (E2E-65-08): every typed numeric field accepts Bengali digits, in the Bangla UI (`banglaContext`
 * on the pinned 3115 site), against the real jar, PostgreSQL and the built Next server. Each test types the Latin form
 * (the control) and the Bengali form of a value in the same run and compares what the page sent and what is stored;
 * the Latin result is computed here, no recorded characterization is read. Passwords, guest passwords and search text
 * are never altered (plan 2.2, decisions D1 and D3). Bangla copy comes from `bn.json` through `banglaCopy`; the typed
 * Bengali values are computed with `bengaliOf`, so no Bangla literal is written in this file. Mobiles are random per call
 * (`freshMobile`), usernames and names are synthetic, no value is written to a title or message.
 *
 * Written test-first on 2026-12-20. Before the feature each test fails at its first Bengali-digit positive control:
 * the field refuses the Bengali digits (client and API), and the Bangla UI has no sign-in or form labels to read.
 */
const t6 = (...extra: string[]) => ({ tag: ['@t65', '@t65-T6', ...extra] });

// ───────────────────────────────────────────── Helpers ─────────────────────────────────────────────

/** A Bangla page of a fresh context (the cookie opts in, so it works with the English pin). */
async function opened(browser: Browser): Promise<{ context: BrowserContext; page: Page }> {
  const context = await banglaContext(browser, { baseURL: frontendUrl });
  return { context, page: await context.newPage() };
}

/** Runs `body` on a Bangla page and closes its context afterwards. */
async function inBangla<T>(browser: Browser, body: (page: Page, context: BrowserContext) => Promise<T>): Promise<T> {
  const { context, page } = await opened(browser);
  try {
    return await body(page, context);
  } finally {
    await context.close();
  }
}

function jsonOf(text: string | null): Record<string, unknown> | null {
  if (text === null) return null;
  try {
    const value: unknown = JSON.parse(text);
    return typeof value === 'object' && value !== null ? value as Record<string, unknown> : null;
  } catch {
    return null;
  }
}

type Call = { body: Record<string, unknown> | null; status: number };
type Match = (request: Request) => boolean;

/** `method` on the API origin with a path that satisfies `path`. */
const api = (method: string, path: (pathname: string) => boolean): Match => (request) => {
  const url = new URL(request.url());
  return request.method() === method && url.origin === apiUrl && path(url.pathname);
};

/** Every answered request of `page` that `match` selects, with its JSON body; `calls.length = 0` clears it. */
function record(page: Page, match: Match): Call[] {
  const calls: Call[] = [];
  page.on('response', (response) => {
    const request = response.request();
    if (match(request)) calls.push({ body: jsonOf(request.postData()), status: response.status() });
  });
  return calls;
}

/** What a user could see of one attempt: the statuses of the matched requests, the alerts and the invalid fields. */
type Outcome = { statuses: number[]; alerts: string[]; invalid: number };

async function settle(page: Page, calls: Call[]): Promise<Outcome> {
  // Right after a click nothing is on the wire yet, so `networkidle` alone returns before the request starts: give the
  // request a few seconds to be answered first. A refusal by the page itself sends nothing, so running out is not an error
  // (Next's route announcer is always an `alert`, so an alert cannot tell the two apart).
  await expect.poll(() => calls.length, { timeout: 4_000 }).toBeGreaterThan(0).catch(() => undefined);
  await page.waitForLoadState('networkidle');
  const alerts = (await page.getByRole('alert').allInnerTexts()).map((text) => text.trim()).filter((text) => text !== '');
  return { statuses: calls.map(({ status }) => status), alerts, invalid: await page.locator('[aria-invalid="true"]').count() };
}

/** Refused: nothing was sent, or every answer was an error, and the page shows a problem. */
function expectRefused(outcome: Outcome, what: string): void {
  expect(outcome.statuses.every((status) => status >= 400), `${what}: no accepted request`).toBe(true);
  expect(outcome.statuses.length > 0 || outcome.invalid > 0 || outcome.alerts.length > 0,
    `${what}: the page shows the refusal`).toBe(true);
}

/**
 * The invalid shapes of a mobile as (Latin counterpart, Bengali form) pairs: ten digits, a letter in
 * place of a digit, and the long s `ſ` (U+017F), which case folding can turn into `s`. The Bengali form is always the
 * Latin one with its digits spelled in Bengali. (Twelve digits are not a shape here: the mobile fields have `maxlength="11"`
 * and keep the first eleven, so the page never holds a twelfth; the API's twelve-digit refusals have their own specs.)
 */
function refusedShapes(): { name: string; latin: string; bengali: string }[] {
  const body = freshMobile();
  const bengaliLetter = String.fromCodePoint(0x0995);
  const longS = String.fromCodePoint(0x017f);
  return [
    { name: 'ten digits', latin: body.slice(0, 10), bengali: bengaliOf(body.slice(0, 10)) },
    { name: 'a Bengali letter', latin: `${body.slice(0, 4)}x${body.slice(5)}`,
      bengali: `${bengaliOf(body.slice(0, 4))}${bengaliLetter}${bengaliOf(body.slice(5))}` },
    { name: 'the long s', latin: `${body.slice(0, 4)}s${body.slice(5)}`,
      bengali: `${bengaliOf(body.slice(0, 4))}${longS}${bengaliOf(body.slice(5))}` },
  ];
}

/** Signs `user` in through the Bangla form (ids, not labels) and waits for `/account`. */
async function signInBangla(page: Page, identifier: string, password: string): Promise<void> {
  await page.goto('/sign-in');
  const submit = page.getByRole('button', { name: banglaCopy('signIn', 'submit'), exact: true });
  await waitForHydration(submit);
  await page.locator('#sign-in-identifier').fill(identifier);
  await page.locator('#sign-in-password').fill(password);
  await submit.click();
}

const loginRoute = api('POST', (pathname) => pathname === '/api/auth/login');
const registerRoute = api('POST', (pathname) => pathname === '/api/auth/register');

// ───────────────────────────────────────────── Mobiles ─────────────────────────────────────────────

test.describe('E2E-65-08 Bengali digits in a typed mobile', () => {
  test('E2E-65-08 registration: the Bengali form registers like the Latin form; invalid shapes are refused identically',
    t6(), async ({ browser }) => {
      test.setTimeout(240_000);
      const attempt = async (page: Page, calls: Call[], mobile: string, customer: Customer) => {
        calls.length = 0;
        await page.goto('/register');
        const submit = page.getByRole('button', { name: banglaCopy('register', 'submit'), exact: true });
        await waitForHydration(submit);
        await page.locator('#register-username').fill(customer.username);
        await page.locator('#register-mobile').fill(mobile);
        await page.locator('#register-email').fill(customer.email);
        await page.locator('#register-password').fill(customer.password);
        const shown = await page.locator('#register-mobile').inputValue();
        await submit.click();
        return { shown, outcome: await settle(page, calls) };
      };

      const control = freshMobile();
      const typed = freshMobile();
      const controlCustomer = { ...syntheticCustomer(), mobile: control };
      const bengaliCustomer = { ...syntheticCustomer(), mobile: typed };
      const controlCall = await inBangla(browser, async (page) => {
        const calls = record(page, registerRoute);
        const { shown } = await attempt(page, calls, control, controlCustomer);
        expect(shown, 'the control shows Latin digits').toBe(control);
        await expect(page).toHaveURL('/account');
        expect(calls.map(({ status }) => status)).toEqual([201]);
        return calls[0];
      });
      const bengaliCall = await inBangla(browser, async (page) => {
        const calls = record(page, registerRoute);
        const { shown } = await attempt(page, calls, bengaliOf(typed), bengaliCustomer);
        expect(shown, 'the field shows Latin digits after typing').toBe(typed);
        await expect(page).toHaveURL('/account');
        expect(calls.map(({ status }) => status)).toEqual([201]);
        return calls[0];
      });
      expect(bengaliCall.body?.mobile, 'the request carries the Latin form').toBe(typed);
      expect(controlCall.body?.mobile).toBe(control);
      expect(Object.keys(bengaliCall.body ?? {}).sort(), 'the same request body shape').toEqual(Object.keys(controlCall.body ?? {}).sort());
      expect(storedProfile(controlCustomer.username).mobile).toBe(control);
      expect(storedProfile(bengaliCustomer.username).mobile, 'the stored mobile is Latin').toBe(typed);

      await inBangla(browser, async (page) => {
        const calls = record(page, registerRoute);
        for (const shape of refusedShapes()) {
          const latin = await attempt(page, calls, shape.latin, { ...syntheticCustomer(), mobile: shape.latin });
          const bengali = await attempt(page, calls, shape.bengali, { ...syntheticCustomer(), mobile: shape.bengali });
          expectRefused(latin.outcome, `${shape.name} (Latin)`);
          expectRefused(bengali.outcome, `${shape.name} (Bengali)`);
          expect(bengali.outcome, `${shape.name}: refused exactly like the Latin counterpart`).toEqual(latin.outcome);
        }
      });
    });

  test('E2E-65-08 sign-in: a Bengali-digit mobile signs in like the Latin mobile, with the same request body',
    t6(), async ({ browser, api: http }) => {
      test.setTimeout(240_000);
      const customer = await registerThroughApi(http);
      const latin = await inBangla(browser, async (page) => {
        const calls = record(page, loginRoute);
        await signInBangla(page, customer.mobile, customer.password);
        await expect(page).toHaveURL('/account');
        return calls[0];
      });
      const bengali = await inBangla(browser, async (page) => {
        const calls = record(page, loginRoute);
        await signInBangla(page, bengaliOf(customer.mobile), customer.password);
        await expect(page).toHaveURL('/account');
        expect(await page.locator('#sign-in-identifier').count(), 'signed in, off the form').toBe(0);
        return calls[0];
      });
      expect(bengali.status).toBe(latin.status);
      // Plan 2.2: the sign-in identifier has no client mapping; the API maps the mobile candidate, so the request carries
      // the typed Bengali digits and the same password, and the API signs the same User in.
      expect(bengali.body, 'the request carries the typed identifier and the same password')
        .toEqual({ ...latin.body, identifier: bengaliOf(customer.mobile) });

      // A Bengali-digit string that is no mobile is treated like its Latin counterpart: an unknown identifier.
      const shape = refusedShapes()[0];
      const outcomes = await inBangla(browser, async (page) => {
        const calls = record(page, loginRoute);
        const attempt = async (identifier: string) => {
          calls.length = 0;
          await signInBangla(page, identifier, customer.password);
          return settle(page, calls);
        };
        return { latin: await attempt(shape.latin), bengali: await attempt(shape.bengali) };
      });
      expectRefused(outcomes.latin, 'Latin');
      expect(outcomes.bengali, 'a Bengali-digit non-mobile fails like its Latin counterpart').toEqual(outcomes.latin);
    });

  test('E2E-65-08 checkout: a Bengali-digit mobile places the same Order as the Latin mobile; invalid shapes are refused alike',
    t6(), async ({ browser, actors }) => {
      test.setTimeout(300_000);
      const admin = await actors('admin');
      const category = await createCategory(admin);
      const product = await seedCartProduct(admin, category.id, `Napa 500 ${Date.now()}`, '25.00');
      const line = { productId: product.id, quantity: 1, seenPrice: '25.00', name: product.name, saleUnit: product.saleUnit };
      const place = async (page: Page, calls: Call[], mobile: string, recipient: ReturnType<typeof syntheticRecipient>) => {
        calls.length = 0;
        await page.goto('/');
        await writeStoredCart(page, { v: 1, lines: [line] } satisfies StoredCart);
        await page.goto('/checkout');
        const submit = page.getByRole('button', { name: banglaCopy('checkout', 'placeOrder'), exact: true });
        await waitForHydration(submit);
        await page.locator('#checkout-recipientName').fill(recipient.recipientName);
        await page.locator('#checkout-mobile').fill(mobile);
        await page.locator('#checkout-addressLine').fill(recipient.addressLine);
        await page.locator('#checkout-city').fill(recipient.city);
        const shown = await page.locator('#checkout-mobile').inputValue();
        await submit.click();
        return { shown, outcome: await settle(page, calls) };
      };

      const recipient = syntheticRecipient({ mobile: freshMobile() });
      const placements = await inBangla(browser, async (page) => {
        const calls = record(page, isPlacementRequest);
        const latin = await place(page, calls, recipient.mobile, recipient);
        const latinCall = calls[0];
        const bengali = await place(page, calls, bengaliOf(recipient.mobile), recipient);
        return { latin, latinCall, bengali, bengaliCall: calls[0] };
      });
      expect(placements.latin.shown).toBe(recipient.mobile);
      expect(placements.bengali.shown, 'the field shows Latin digits after typing').toBe(recipient.mobile);
      expect(placements.latin.outcome.statuses).toEqual([201]);
      expect(placements.bengali.outcome.statuses, 'the Bengali form is accepted too').toEqual([201]);
      const sent = (call: Call) => ({ ...call.body, placementId: undefined });
      expect(sent(placements.bengaliCall), 'the same request body but for the placement id').toEqual(sent(placements.latinCall));
      expect((placements.bengaliCall.body?.address as { mobile: string }).mobile).toBe(recipient.mobile);

      await inBangla(browser, async (page) => {
        const calls = record(page, isPlacementRequest);
        for (const shape of refusedShapes()) {
          const latin = await place(page, calls, shape.latin, recipient);
          const bengali = await place(page, calls, shape.bengali, recipient);
          expectRefused(latin.outcome, `${shape.name} (Latin)`);
          expectRefused(bengali.outcome, `${shape.name} (Bengali)`);
          expect(bengali.outcome, `${shape.name}: refused exactly like the Latin counterpart`).toEqual(latin.outcome);
        }
      });
    });

  test('E2E-65-08 address and profile: a Bengali-digit mobile is stored as the Latin mobile; invalid shapes are refused alike',
    t6(), async ({ browser, api: http }) => {
      test.setTimeout(300_000);
      const book = await AddressApi.register(http);
      const customer = book.user;
      const addressRoute = api('POST', (pathname) => pathname === '/api/user/me/addresses');
      const profileRoute = api('PUT', (pathname) => pathname === '/api/user/me/profile');
      await inBangla(browser, async (page) => {
        await signInBangla(page, customer.username, customer.password);
        await expect(page).toHaveURL('/account');

        // Address dialog.
        const addressCalls = record(page, addressRoute);
        const addAddress = async (mobile: string) => {
          addressCalls.length = 0;
          await page.goto('/account/addresses');
          const add = page.getByRole('button', { name: banglaCopy('addresses', 'add') });
          await waitForHydration(add.first());
          await add.first().click();
          const draft = syntheticAddress();
          await page.locator('#address-label').fill(draft.label ?? '');
          await page.locator('#address-recipientName').fill(draft.recipientName);
          await page.locator('#address-mobile').fill(mobile);
          await page.locator('#address-addressLine').fill(draft.addressLine);
          await page.locator('#address-city').fill(draft.city);
          const shown = await page.locator('#address-mobile').inputValue();
          await page.getByRole('dialog').getByRole('button', { name: banglaCopy('addresses', 'save'), exact: true }).click();
          return { shown, outcome: await settle(page, addressCalls) };
        };
        const latinMobile = freshMobile();
        const bengaliMobile = freshMobile();
        const latin = await addAddress(latinMobile);
        const latinCall = addressCalls[0];
        const bengali = await addAddress(bengaliOf(bengaliMobile));
        expect(latin.outcome.statuses).toEqual([201]);
        expect(bengali.outcome.statuses, 'the Bengali form is accepted too').toEqual([201]);
        expect(bengali.shown, 'the field shows Latin digits after typing').toBe(bengaliMobile);
        expect(addressCalls[0].body?.mobile).toBe(bengaliMobile);
        expect(Object.keys(addressCalls[0].body ?? {}).sort()).toEqual(Object.keys(latinCall.body ?? {}).sort());
        const stored = (await book.book()).items.map(({ mobile }) => mobile).sort();
        expect(stored, 'both addresses are stored with Latin mobiles').toEqual([latinMobile, bengaliMobile].sort());
        for (const shape of refusedShapes()) {
          const refusedLatin = await addAddress(shape.latin);
          const refusedBengali = await addAddress(shape.bengali);
          expectRefused(refusedLatin.outcome, `address ${shape.name} (Latin)`);
          expectRefused(refusedBengali.outcome, `address ${shape.name} (Bengali)`);
          expect(refusedBengali.outcome, `address ${shape.name}: refused like the Latin counterpart`).toEqual(refusedLatin.outcome);
        }

        // Profile form (a mobile change asks for the current password).
        const profileCalls = record(page, profileRoute);
        const changeMobile = async (mobile: string) => {
          profileCalls.length = 0;
          await page.goto('/account/profile');
          const save = page.getByRole('button', { name: banglaCopy('profile', 'saveChanges'), exact: true });
          await waitForHydration(save);
          await expect(page.locator('#profile-mobile')).toBeEnabled();
          await page.locator('#profile-mobile').fill(mobile);
          await page.locator('#profile-current-password').fill(customer.password);
          const shown = await page.locator('#profile-mobile').inputValue();
          await save.click();
          return { shown, outcome: await settle(page, profileCalls) };
        };
        const first = freshMobile();
        const second = freshMobile();
        const profileLatin = await changeMobile(first);
        expect(profileLatin.outcome.statuses).toEqual([200]);
        const profileBengali = await changeMobile(bengaliOf(second));
        expect(profileBengali.outcome.statuses, 'the Bengali form is accepted too').toEqual([200]);
        expect(profileBengali.shown, 'the field shows Latin digits after typing').toBe(second);
        expect(profileCalls[0].body?.mobile).toBe(second);
        expect(storedProfile(customer.username).mobile, 'the stored mobile is Latin').toBe(second);
        for (const shape of refusedShapes()) {
          const refusedLatin = await changeMobile(shape.latin);
          const refusedBengali = await changeMobile(shape.bengali);
          expectRefused(refusedLatin.outcome, `profile ${shape.name} (Latin)`);
          expectRefused(refusedBengali.outcome, `profile ${shape.name} (Bengali)`);
          expect(refusedBengali.outcome, `profile ${shape.name}: refused like the Latin counterpart`).toEqual(refusedLatin.outcome);
        }
        expect(storedProfile(customer.username).mobile, 'no refused value was stored').toBe(second);
      });
    });
});

// ───────────────────────────────────────────── Tracking Number ─────────────────────────────────────────────

test.describe('E2E-65-08 Bengali digits in the guest Tracking Number', () => {
  test('E2E-65-08 tracking: a Bengali-digit Tracking Number with its Latin password looks the Order up like the Latin one; other non-ASCII is refused',
    t6(), async ({ browser, actors, api: http, playwright }) => {
      test.setTimeout(300_000);
      const admin = await actors('admin');
      const products = await seedReviewProducts(admin, 'Digits tracking');
      const order = await guestReviewOrder(playwright, 'plain', products);
      const lookups = api('POST', (pathname) => pathname.endsWith('/guest-orders/lookup'));
      void http;
      const lookup = async (page: Page, calls: Call[], tracking: string, password: string) => {
        calls.length = 0;
        await page.goto('/track');
        const submit = page.getByRole('button', { name: banglaCopy('tracking', 'submit'), exact: true });
        await waitForHydration(submit);
        await page.locator('#track-trackingNumber').fill(tracking);
        await page.locator('#track-password').fill(password);
        const shown = { tracking: await page.locator('#track-trackingNumber').inputValue(), password: await page.locator('#track-password').inputValue() };
        await submit.click();
        return { shown, outcome: await settle(page, calls) };
      };
      await inBangla(browser, async (page) => {
        const calls = record(page, (request) => isLookupRequest(new URL(request.url()), request.method()) || lookups(request));
        const latin = await lookup(page, calls, order.trackingNumber, order.password);
        const latinCall = calls[0];
        expect(latin.outcome.statuses, 'the Latin Tracking Number finds the Order').toEqual([204]);
        const bengali = await lookup(page, calls, bengaliOf(order.trackingNumber), order.password);
        expect(bengali.shown.tracking, 'the field shows Latin digits after typing').toBe(order.trackingNumber);
        expect(bengali.outcome.statuses, 'the Bengali-digit Tracking Number finds the Order too').toEqual([204]);
        expect(calls[0].body, 'the same request body').toEqual(latinCall.body);

        // Other non-ASCII stays refused: a fullwidth digit, a Bengali letter, the long s (compared with its Latin counterpart).
        const mutate = (replacement: string) => `${order.trackingNumber.slice(0, 3)}${replacement}${order.trackingNumber.slice(4)}`;
        for (const bad of [String.fromCodePoint(0xff17), String.fromCodePoint(0x0995)]) {
          const refused = await lookup(page, calls, mutate(bad), order.password);
          expect(refused.outcome.statuses.includes(204), 'the Order is not shown').toBe(false);
          expectRefused(refused.outcome, 'non-ASCII Tracking Number');
        }
        const long = await lookup(page, calls, mutate(String.fromCodePoint(0x017f)), order.password);
        const short = await lookup(page, calls, mutate('S'), order.password);
        expect(long.outcome.statuses.includes(204)).toBe(false);
        // The Latin `S` has the right shape, so the API answers 401; the long s fails the page's own format check first.
        // Both are refused: case folding never turns `ſ` into `S` for the lookup.
        expectRefused(long.outcome, 'the long s');
        expectRefused(short.outcome, 'its Latin counterpart');
      });
    });
});

// ───────────────────────────────────────────── Quantity ─────────────────────────────────────────────

test.describe('E2E-65-08 Bengali digits in the add-to-cart quantity', () => {
  test('E2E-65-08 quantity: ২ adds two like 2; zero, over-limit and non-digit shapes are refused alike',
    t6(), async ({ browser, actors }) => {
      test.setTimeout(240_000);
      const admin = await actors('admin');
      const category = await createCategory(admin);
      const product = await seedCartProduct(admin, category.id, `Napa 500 ${Date.now()}`, '12.00');
      const add = async (page: Page, quantity: string) => {
        await page.goto(`/products/${product.id}`);
        const button = page.getByRole('button', { name: banglaCopy('cart', 'addToCart'), exact: true });
        await waitForHydration(button);
        const field = page.getByLabel(banglaCopy('cart', 'quantity'), { exact: true });
        await field.fill(quantity);
        const shown = await field.inputValue();
        await button.click();
        await page.waitForLoadState('networkidle');
        return { shown, stored: await storedQuantities(page), message: (await page.locator('.cart-message').innerText()).trim() };
      };
      const two = bengaliOf('2');
      const latin = await inBangla(browser, (page) => add(page, '2'));
      const bengali = await inBangla(browser, (page) => add(page, two));
      expect(latin.stored).toEqual({ [product.id]: 2 });
      expect(bengali.stored, 'the same quantity is stored').toEqual(latin.stored);
      expect(bengali.shown, 'the field shows Latin digits after typing').toBe('2');
      expect(bengali.message).toBe(latin.message);

      for (const [latinShape, bengaliShape] of [['0', bengaliOf('0')], ['100', bengaliOf('100')], ['x', String.fromCodePoint(0x0995)]]) {
        const refusedLatin = await inBangla(browser, (page) => add(page, latinShape));
        const refusedBengali = await inBangla(browser, (page) => add(page, bengaliShape));
        expect(refusedLatin.stored, `${latinShape}: nothing is added`).toEqual({});
        expect(refusedBengali.stored, `${latinShape}: nothing is added (Bengali)`).toEqual({});
        expect(refusedBengali.message, `${latinShape}: the same message`).toBe(refusedLatin.message);
        expect(refusedLatin.message).toBe(banglaCopy('cart', 'quantityInvalid'));
      }
      expect(cartStorageKey).toBe('mediwish.cart');
    });
});

// ───────────────────────────────────────────── Staff money fields ─────────────────────────────────────────────

test.describe('E2E-65-08 Bengali digits in staff money fields', () => {
  test('E2E-65-08 product price: ১০৪০.৫০ saves 1040.50 like the Latin form; invalid shapes are refused alike',
    t6(), async ({ browser, actors }) => {
      test.setTimeout(300_000);
      const admin = await actors('admin');
      const category = await createCategory(admin);
      const pricingRoute = api('PUT', (pathname) => /^\/api\/staff\/products\/[^/]+\/pricing$/.test(pathname));
      const price = '1040.50';
      const draftOf = (name: string) => createProduct(admin, medicineDraft(category.id, { name }));
      const control = await draftOf(`Napa 500 ${Date.now()}`);
      const typed = await draftOf(`Napa 500 ${Date.now() + 1}`);
      const refusedProduct = await draftOf(`Napa 500 ${Date.now() + 2}`);
      const save = async (page: Page, calls: Call[], id: string, selling: string) => {
        calls.length = 0;
        await page.goto(`/staff/products/${id}`);
        const button = page.getByRole('button', { name: banglaCopy('catalog', 'savePricing'), exact: true });
        await waitForHydration(button);
        await page.locator('#catalog-sellingPrice').fill(selling);
        const shown = await page.locator('#catalog-sellingPrice').inputValue();
        await button.click();
        return { shown, outcome: await settle(page, calls) };
      };
      const staff = await staffContext(browser, 'admin');
      try {
        await staff.context.addCookies([localeCookie('bn')]);
        const calls = record(staff.page, pricingRoute);
        const latin = await save(staff.page, calls, control.id, price);
        const latinCall = calls[0];
        const bengali = await save(staff.page, calls, typed.id, bengaliOf(price));
        expect(latin.outcome.statuses).toEqual([200]);
        expect(bengali.outcome.statuses, 'the Bengali form is accepted too').toEqual([200]);
        expect(bengali.shown, 'the field shows Latin digits after typing').toBe(price);
        expect(calls[0].body?.sellingPrice).toBe(price);
        expect({ ...calls[0].body, version: undefined }, 'the same request body but for the version')
          .toEqual({ ...latinCall.body, version: undefined });
        for (const id of [control.id, typed.id]) {
          const stored = await admin.get(`/api/staff/products/${id}`);
          expect((await stored.json() as { sellingPrice: string }).sellingPrice, 'the stored price is Latin').toBe(price);
        }
        const shapes: [string, string][] = [['10x0.50', `${bengaliOf('10')}${String.fromCodePoint(0x0995)}${bengaliOf('0.50')}`],
          ['1040.505', bengaliOf('1040.505')], ['10,40.50x', `${bengaliOf('1040.50')}${String.fromCodePoint(0x017f)}`]];
        for (const [latinShape, bengaliShape] of shapes) {
          const refusedLatin = await save(staff.page, calls, refusedProduct.id, latinShape);
          const refusedBengali = await save(staff.page, calls, refusedProduct.id, bengaliShape);
          expectRefused(refusedLatin.outcome, `${latinShape} (Latin)`);
          expectRefused(refusedBengali.outcome, `${latinShape} (Bengali)`);
          expect(refusedBengali.outcome, `${latinShape}: refused like the Latin counterpart`).toEqual(refusedLatin.outcome);
        }
        const unchanged = await (await admin.get(`/api/staff/products/${refusedProduct.id}`)).json() as { sellingPrice: string | null };
        expect(unchanged.sellingPrice, 'no refused value was stored').toBeNull();
      } finally {
        await staff.context.close();
      }
    });

  test('E2E-65-08 discount value: a Bengali-digit percentage saves like the Latin one',
    t6(), async ({ browser, actors }) => {
      test.setTimeout(300_000);
      const admin = await actors('admin');
      const category = await createCategory(admin);
      const product = await seedCartProduct(admin, category.id, `Napa 500 ${Date.now()}`, '100.00');
      const discount = await discountApi(admin).create(discountDraft('PRODUCT', product.id, { value: '10' }));
      const updateRoute = api('PUT', (pathname) => pathname === `/api/staff/discounts/${discount.id}`);
      const change = async (page: Page, calls: Call[], value: string) => {
        calls.length = 0;
        await page.goto('/staff/discounts');
        const row = page.getByRole('row').filter({ hasText: product.name });
        const edit = row.getByRole('button', { name: new RegExp(banglaCopy('discounts', 'edit')) }).first();
        await waitForHydration(edit);
        await edit.click();
        const field = page.getByRole('dialog').locator('#discount-value');
        await field.fill(value);
        const shown = await field.inputValue();
        await page.getByRole('dialog').getByRole('button', { name: banglaCopy('discounts', 'save'), exact: true }).click();
        return { shown, outcome: await settle(page, calls) };
      };
      const staff = await staffContext(browser, 'admin');
      try {
        await staff.context.addCookies([localeCookie('bn')]);
        const calls = record(staff.page, updateRoute);
        const latin = await change(staff.page, calls, '25');
        const latinCall = calls[0];
        expect(latin.outcome.statuses).toEqual([200]);
        const bengali = await change(staff.page, calls, bengaliOf('30'));
        expect(bengali.outcome.statuses, 'the Bengali form is accepted too').toEqual([200]);
        expect(bengali.shown, 'the field shows Latin digits after typing').toBe('30');
        expect(calls[0].body?.value, 'the request carries the Latin form').toBe('30');
        expect(Object.keys(calls[0].body ?? {}).sort()).toEqual(Object.keys(latinCall.body ?? {}).sort());
        // There is no read-by-id route for a Discount; the Product shows the Discount applied to it, with its stored value.
        const applied = (await getDiscountProduct(admin, product.id)).appliedDiscount;
        expect(applied, 'the Product shows the saved Discount').not.toBeNull();
        expect(applied?.id).toBe(discount.id);
        expect(applied?.value, 'the stored value is Latin').toBe('30');
        const refusedLatin = await change(staff.page, calls, '3x');
        const refusedBengali = await change(staff.page, calls, `${bengaliOf('3')}${String.fromCodePoint(0x0995)}`);
        expectRefused(refusedLatin.outcome, 'Latin');
        expect(refusedBengali.outcome, 'refused like the Latin counterpart').toEqual(refusedLatin.outcome);
      } finally {
        await staff.context.close();
      }
    });

  test('E2E-65-08 collection and refund amount: a Bengali-digit amount records the same money as the Latin amount',
    t6(), async ({ browser, actors, api: http }) => {
      test.setTimeout(600_000);
      const admin = await actors('admin');
      const collectionProducts = await seedReviewProducts(admin, 'Digits collection');
      const refundProducts = await seedRecordProducts(admin, 'Digits refund');
      const customer = await registerThroughApi(http);
      const driver = await deliveryPerson(http);
      const staff = await staffContext(browser, 'moderator');
      try {
        const session = await ApiSession.signIn(staff.user);
        const customerSession = await ApiSession.signIn(customer);
        await staff.context.addCookies([localeCookie('bn')]);
        const page = staff.page;
        const open = async (orderId: string) => {
          await page.goto(`/staff/orders/${orderId}`);
          await page.waitForLoadState('networkidle');
        };

        // Collection: the dialog's amount field, Latin control and Bengali form of the order total.
        const collectionRoute = api('POST', (pathname) => /^\/api\/staff\/orders\/[^/]+\/collection$/.test(pathname));
        const collect = async (order: { orderId: string; trackingNumber: string }, typed: (payable: string) => string) => {
          const calls = record(page, collectionRoute);
          await open(order.orderId);
          const payable = storedOrderOf(order.trackingNumber).originalTotal;
          await page.getByRole('button', { name: banglaCopy('collection', 'record'), exact: true }).click();
          const dialog = page.getByRole('dialog');
          const amount = dialog.locator('input[id$="-amount"]');
          await amount.fill(typed(payable));
          const shown = await amount.inputValue();
          await dialog.getByRole('button', { name: banglaCopy('collection', 'submit'), exact: true }).click();
          const outcome = await settle(page, calls);
          return { payable, shown, outcome, body: calls[0]?.body ?? null };
        };
        const first = await deliveredOrder(session, await plainOrder(http, customer, collectionProducts), driver);
        const second = await deliveredOrder(session, await plainOrder(http, customer, collectionProducts), driver);
        const latin = await collect(first, (payable) => payable);
        const bengali = await collect(second, (payable) => bengaliOf(payable));
        expect(latin.outcome.statuses).toEqual([200]);
        expect(bengali.outcome.statuses, 'the Bengali form is accepted too').toEqual([200]);
        expect(bengali.shown, 'the field shows Latin digits after typing').toBe(bengali.payable);
        expect(bengali.body?.amount, 'the request carries the Latin form').toBe(bengali.payable);
        expect({ ...bengali.body, collectedAt: undefined, version: undefined })
          .toEqual({ ...latin.body, collectedAt: undefined, version: undefined });
        const third = await deliveredOrder(session, await plainOrder(http, customer, collectionProducts), driver);
        const refusedLatin = await collect(third, () => '12x.00');
        const refusedBengali = await collect(third, () => `${bengaliOf('12')}${String.fromCodePoint(0x0995)}${bengaliOf('.00')}`);
        expectRefused(refusedLatin.outcome, 'collection (Latin)');
        expect(refusedBengali.outcome, 'collection: refused like the Latin counterpart').toEqual(refusedLatin.outcome);

        // Refund: the record dialog's amount field on an approved refund.
        const recordRoute = isRefundRecordRequest;
        const refund = async (typed: string) => {
          const order = await refundableOrder(session, await plainOrder(http, customer, refundProducts), driver);
          await approvedRefund(session, staff.user.username, accountSender(customerSession), order, order, { amount: '200.00' });
          const calls = record(page, (request) => recordRoute(new URL(request.url()), request.method()));
          await open(order.orderId);
          await page.getByRole('button', { name: banglaCopy('staffOrders', 'refund.record.button'), exact: true }).first().click();
          const dialog = page.getByRole('dialog');
          const amount = dialog.locator('input[id$="-amount"]');
          await amount.fill(typed);
          const shown = await amount.inputValue();
          await dialog.locator('input[id$="-reference"]').fill(`REF-${Date.now()}`);
          // A wrong amount shows its error at once and leaves the button disabled: that is the refusal, nothing to click.
          const recordButton = dialog.locator('button[type="submit"]');
          if (await recordButton.isEnabled()) await recordButton.click();
          return { shown, outcome: await settle(page, calls), body: calls[0]?.body ?? null };
        };
        const refundLatin = await refund('200.00');
        const refundBengali = await refund(bengaliOf('200.00'));
        expect(refundLatin.outcome.statuses).toEqual([200]);
        expect(refundBengali.outcome.statuses, 'the Bengali refund amount is accepted too').toEqual([200]);
        expect(refundBengali.shown, 'the field shows Latin digits after typing').toBe('200.00');
        expect(refundBengali.body?.amount).toBe('200.00');
        expect(refundBengali.body?.amount).toBe(refundLatin.body?.amount);
        const refundRefused = await refund('2x0.00');
        const refundRefusedBengali = await refund(`${bengaliOf('2')}${String.fromCodePoint(0x0995)}${bengaliOf('0.00')}`);
        expectRefused(refundRefused.outcome, 'refund (Latin)');
        expect(refundRefusedBengali.outcome, 'refund: refused like the Latin counterpart').toEqual(refundRefused.outcome);
      } finally {
        await staff.context.close();
      }
    });
});

// ───────────────────────────────────────────── Passwords and search ─────────────────────────────────────────────

/** Six Bengali digits as a typed password tail: it must reach the API exactly as typed. */
const bengaliPassword = (): string => `Pw-${bengaliOf(syntheticDigits(6))}-${Date.now().toString(36)}`;

test.describe('E2E-65-08 Passwords are never altered', () => {
  test('E2E-65-08 registration and sign-in passwords keep Bengali digits; the exact string signs in, the Latin spelling does not',
    t6(), async ({ browser }) => {
      test.setTimeout(240_000);
      const password = bengaliPassword();
      const customer = { ...syntheticCustomer(), password };
      const registered = await inBangla(browser, async (page) => {
        const calls = record(page, registerRoute);
        await page.goto('/register');
        const submit = page.getByRole('button', { name: banglaCopy('register', 'submit'), exact: true });
        await waitForHydration(submit);
        await page.locator('#register-username').fill(customer.username);
        await page.locator('#register-mobile').fill(customer.mobile);
        await page.locator('#register-email').fill(customer.email);
        await page.locator('#register-password').fill(password);
        expect(await page.locator('#register-password').inputValue(), 'the password field keeps Bengali digits').toBe(password);
        await submit.click();
        await expect(page).toHaveURL('/account');
        return calls[0];
      });
      expect(registered.body?.password, 'the request carries the password unchanged').toBe(password);

      await inBangla(browser, async (page) => {
        const calls = record(page, loginRoute);
        await signInBangla(page, customer.username, password);
        await expect(page).toHaveURL('/account');
        expect(calls[0].body?.password, 'sign-in sends the Bengali digits unchanged').toBe(password);
      });
      await inBangla(browser, async (page) => {
        const calls = record(page, loginRoute);
        await signInBangla(page, customer.username, latinDigits(password));
        const outcome = await settle(page, calls);
        expectRefused(outcome, 'the Latin spelling of the password');
        expect(outcome.statuses).toEqual([401]);
        await expect(page).toHaveURL(/\/sign-in/);
      });
    });

  test('E2E-65-08 recovery, closure and profile current password keep Bengali digits unchanged',
    t6(), async ({ browser, api: http }) => {
      test.setTimeout(300_000);
      const password = bengaliPassword();
      const user = await registerThroughApi(http, { ...syntheticCustomer(), password });
      await inBangla(browser, async (page) => {
        // Recovery: the new password is sent as typed (the code is a made-up one, so the request is refused).
        const recoveryCalls = record(page, api('POST', (pathname) => pathname.includes('/account-recovery/')));
        await page.goto('/recover-access');
        const submit = page.getByRole('button', { name: banglaCopy('recoverAccess', 'submit'), exact: true });
        await waitForHydration(submit);
        await page.locator('#recover-access-username').fill(user.username);
        await page.locator('#recover-access-code').fill('ABCD-EFGH-JKMN');
        await page.locator('#recover-access-password').fill(password);
        expect(await page.locator('#recover-access-password').inputValue()).toBe(password);
        await submit.click();
        await settle(page, recoveryCalls);
        expect(JSON.stringify(recoveryCalls[0]?.body ?? {}), 'recovery sends the Bengali digits unchanged').toContain(password);

        // Profile current password: the mobile change succeeds only with the exact string.
        await signInBangla(page, user.username, password);
        await expect(page).toHaveURL('/account');
        const profileCalls = record(page, api('PUT', (pathname) => pathname === '/api/user/me/profile'));
        await page.goto('/account/profile');
        const save = page.getByRole('button', { name: banglaCopy('profile', 'saveChanges'), exact: true });
        await waitForHydration(save);
        const next = freshMobile();
        await page.locator('#profile-mobile').fill(next);
        await page.locator('#profile-current-password').fill(password);
        expect(await page.locator('#profile-current-password').inputValue()).toBe(password);
        await save.click();
        await settle(page, profileCalls);
        expect(profileCalls[0].status, 'the exact string is the current password').toBe(200);
        expect(profileCalls[0].body?.currentPassword).toBe(password);

        // Closure: the password is sent unchanged and closes the account (last, because it ends the session's use).
        const closureCalls = record(page, api('POST', (pathname) => pathname.includes('/closure')));
        await page.goto('/account/closure');
        const close = page.getByRole('button', { name: banglaCopy('closure', 'submit'), exact: true });
        await waitForHydration(close);
        await page.locator('#closure-password').fill(password);
        expect(await page.locator('#closure-password').inputValue()).toBe(password);
        await close.click();
        await settle(page, closureCalls);
        expect(JSON.stringify(closureCalls[0]?.body ?? {}), 'closure sends the Bengali digits unchanged').toContain(password);
      });
    });

  test('E2E-65-08 guest password keeps Bengali digits and is refused; the Latin password looks the Order up',
    t6(), async ({ browser, actors, playwright }) => {
      test.setTimeout(240_000);
      const admin = await actors('admin');
      const products = await seedReviewProducts(admin, 'Digits guest password');
      let order = await guestReviewOrder(playwright, 'plain', products);
      // The Bengali form of the real password only differs from it when the password has a digit (about 1 in 100 has none).
      for (let attempt = 0; attempt < 5 && !/[0-9]/.test(order.password); attempt += 1) {
        order = await guestReviewOrder(playwright, 'plain', products);
      }
      expect(/[0-9]/.test(order.password), 'the guest password has a digit to write in Bengali').toBe(true);
      const typed = bengaliOf(order.password);
      expect(typed, 'the Bengali form is a different string').not.toBe(order.password);
      await inBangla(browser, async (page) => {
        const calls = record(page, (request) => isLookupRequest(new URL(request.url()), request.method()));
        await page.goto('/track');
        const submit = page.getByRole('button', { name: banglaCopy('tracking', 'submit'), exact: true });
        await waitForHydration(submit);
        await page.locator('#track-trackingNumber').fill(order.trackingNumber);
        await page.locator('#track-password').fill(typed);
        expect(await page.locator('#track-password').inputValue(), 'the guest password field keeps Bengali digits').toBe(typed);
        await submit.click();
        const outcome = await settle(page, calls);
        expect(outcome.statuses.includes(204), 'the Bengali-digit password finds nothing').toBe(false);
        expectRefused(outcome, 'a Bengali-digit guest password');
        await page.locator('#track-password').fill(order.password);
        calls.length = 0;
        await submit.click();
        expect((await settle(page, calls)).statuses, 'the Latin password finds the Order').toEqual([204]);
      });
    });
});

test.describe('E2E-65-08 Search text is not normalised (recorded limitation)', () => {
  test('E2E-65-08 header search sends Napa ৫০০ unchanged and shows the empty state; the admin profile search sends the Bengali mobile unchanged',
    t6(), async ({ browser, actors }) => {
      test.setTimeout(300_000);
      const admin = await actors('admin');
      const category = await createCategory(admin);
      const word = `Napa 500 ${Date.now().toString(36)}`;
      await seedCartProduct(admin, category.id, word, '30.00');
      const bengaliQuery = `Napa ${bengaliOf('500')}`;
      await inBangla(browser, async (page) => {
        const requests: Record<string, unknown>[] = [];
        page.on('request', (request) => {
          if (request.method() === 'POST' && request.url().endsWith(searchRoute)) {
            const body = jsonOf(request.postData());
            if (body !== null) requests.push(body);
          }
        });
        await page.goto('/');
        const input = page.locator('#header-search-input');
        await waitForHydration(input);
        await input.fill(bengaliQuery);
        await input.press('Enter');
        await expect(page).toHaveURL(/\/search/);
        await page.waitForLoadState('networkidle');
        expect(requests.some((body) => body.q === bengaliQuery), 'the query is sent unchanged').toBe(true);
        expect(requests.every((body) => body.q !== 'Napa 500'), 'the query is never mapped to Latin digits').toBe(true);

        // A mixed query may still reach the Product through the shared word (the fuzzy tier), so the empty
        // state is asserted for a digits-only query, which nothing but the digits themselves can match.
        const digitsOnly = bengaliOf('500');
        requests.length = 0;
        await page.goto('/');
        await waitForHydration(input);
        await input.fill(digitsOnly);
        await input.press('Enter');
        await expect(page).toHaveURL(/\/search/);
        await page.waitForLoadState('networkidle');
        expect(requests.some((body) => body.q === digitsOnly), 'the digits-only query is sent unchanged').toBe(true);
        expect(requests.every((body) => body.q !== '500'), 'and never mapped to Latin digits').toBe(true);
        const [before] = banglaCopy('search', 'noResultsTitle').split('{query}');
        await expect(page.getByText(before.trim()).first(), 'the empty state, not the Product').toBeVisible();
        await expect(page.getByText(word)).toHaveCount(0);
      });

      const staff = await staffContext(browser, 'admin');
      try {
        await staff.context.addCookies([localeCookie('bn')]);
        const page = staff.page;
        const bengaliMobile = bengaliOf('01712345678');
        const bodies: string[] = [];
        page.on('request', (request) => {
          if (request.method() === 'POST' && request.url().endsWith('/api/admin/users/profile-search')) bodies.push(request.postData() ?? '');
        });
        await page.goto('/admin/users');
        const profiles: Locator = page.getByRole('button', { name: banglaCopy('adminUsers', 'tabs.profiles'), exact: true });
        await waitForHydration(profiles);
        await profiles.click();
        await page.locator('#admin-profile-search').fill(bengaliMobile);
        await page.locator('#admin-profile-search').press('Enter');
        await page.waitForLoadState('networkidle');
        expect(bodies.length, 'the search was sent').toBeGreaterThan(0);
        expect(bodies.at(-1), 'the Bengali mobile is sent unchanged').toContain(bengaliMobile);
        expect(bodies.at(-1), 'and never mapped to Latin digits').not.toContain('01712345678');
      } finally {
        await staff.context.close();
      }
    });
});
