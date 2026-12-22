import type { APIRequestContext, Page } from '@playwright/test';
import { banglaRoutes, type BanglaRoute, type RouteActor } from './banglaRoutes';
import { digitProblem, lookUpGuestOrder, signInBanglaAndLand, snapshotControls } from './banglaJourneySupport';
import { ApiActor as CatalogActor, createCategory, expect, token, test as base } from './catalogSupport';
import { apiCustomer, apiStaff } from './apiSession';
import { watchHydration, writeStoredCart } from './cartSupport';
import { placeAccountOrderThroughApi, placeGuestOrderThroughApi, orderIdOf, seedDiscountedProduct, syntheticRecipient } from './checkoutSupport';
import { deliveryPerson, readyOrder, userIdOf } from './dispatchSupport';
import { banglaContext, flattenCatalog } from './localeSupport';
import { startStorefront } from './storefrontServer';
import { apiUrl, frontendUrl, outageSitePort } from './testApi';
import { word } from './searchSupport';
import { waitUntilAwayFromDhakaMidnight } from './dhakaMidnight';

/**
 * Ticket 65 English-leak and raw-key sweep (E2E-65-02) and accessible names (A-65-04). One test per actor visits every
 * row of `banglaRoutes` that actor owns, in a Bangla context (the `NEXT_LOCALE=bn` cookie; the main site's English pin
 * makes a context without it English), against records seeded through the real API: a Product with an active percent
 * Discount, an account Order, a ready Order for the DeliveryPerson, a guest Order, and a User.
 *
 * Per route it collects every visible text node, `aria-label`, `title`, `placeholder`, `alt` and `document.title`, and
 * the accessibility tree, then asserts: no string equals a Bangla-translated `en.json` value (so no English copy leaks);
 * no raw message key (`^[a-z][A-Za-z]+(\.[A-Za-z0-9]+)+$`), `MISSING_MESSAGE`, `NaN`, `undefined` or `[object Object]`;
 * no hydration error; digits follow plan section 2.1 (Latin only in Tracking Numbers, passwords, mobiles and format
 * examples); and every button, link and field has a non-empty accessible name that is not an English catalog value.
 * Problems are collected per route file and asserted once, so one run reports every leak. Seeded synthetic values (names,
 * usernames, Tracking Numbers), data values left by other specs (usernames, Latin Product names with their digits) and the
 * brand are allowed. Text from the page is never logged beyond 60 characters.
 */
const tags = { tag: ['@t65', '@t65-T5', '@a11y', '@regression'] };

const test = base;
test.describe.configure({ mode: 'serial' });

type World = {
  productId: string; productName: string; categoryId: string; categoryName: string;
  orderId: string; readyOrderId: string; userId: string; guestTracking: string; guestPassword: string;
  users: Record<Exclude<RouteActor, 'guest'>, { username: string; password: string }>;
  literals: string[];
};

let world: World | undefined;
let contexts: APIRequestContext[] = [];
let outage: Awaited<ReturnType<typeof startStorefront>> | undefined;

test.beforeAll(async ({ playwright }) => {
  test.setTimeout(240_000);
  await waitUntilAwayFromDhakaMidnight();
  const fresh = async () => {
    const http = await playwright.request.newContext({ baseURL: apiUrl });
    contexts.push(http);
    return http;
  };
  const admin = await CatalogActor.open(await fresh(), 'admin');
  const category = await createCategory(admin, `Sweep ${token()}`);
  const { product } = await seedDiscountedProduct(admin, category.id, `${word()} Napa`);
  const lines = [{ productId: product.id, quantity: 2 }];
  const recipient = syntheticRecipient();

  const customer = await apiCustomer(await fresh());
  const placed = await placeAccountOrderThroughApi(await fresh(), customer.user, lines, recipient);
  const orderId = orderIdOf(placed.order.trackingNumber);

  const moderator = await apiStaff(await fresh(), 'MODERATOR');
  const delivery = await deliveryPerson(await fresh());
  const second = await placeAccountOrderThroughApi(await fresh(), customer.user, lines, recipient);
  const readyId = orderIdOf(second.order.trackingNumber);
  await readyOrder(moderator.session, { trackingNumber: second.order.trackingNumber, orderId: readyId,
    placedAt: second.order.placedAt }, delivery);

  const guest = await placeGuestOrderThroughApi(playwright, lines, recipient);
  const adminUser = await apiStaff(await fresh(), 'ADMIN');

  world = {
    productId: product.id, productName: product.name, categoryId: category.id, categoryName: category.name,
    orderId, readyOrderId: readyId, userId: userIdOf(customer.user.username),
    guestTracking: guest.trackingNumber, guestPassword: guest.password,
    users: {
      customer: customer.user, deliveryPerson: delivery.user, moderator: moderator.user, admin: adminUser.user,
    },
    literals: [
      product.name, category.name, recipient.recipientName, recipient.addressLine, recipient.city, recipient.mobile,
      placed.order.trackingNumber, second.order.trackingNumber, guest.trackingNumber,
      customer.user.username, delivery.user.username, moderator.user.username, adminUser.user.username,
      customer.user.email, customer.user.mobile,
    ],
  };
  // The store `error.tsx` is reached on a second server whose API is closed (the Ticket 17 outage pattern).
  outage = await startStorefront(outageSitePort, 'http://127.0.0.1:9');
});

test.afterAll(async () => {
  test.setTimeout(60_000);
  const running = outage;
  outage = undefined;
  await running?.stop();
  for (const http of contexts) await http.dispose();
  contexts = [];
});

// ------------------------------------------------------------------ the catalogs

const english = flattenCatalog('en');
const bangla = flattenCatalog('bn');
/** Language names and the brand read the same in both catalogs, so a leak check must not flag them. */
const sharedNames = new Set(['Medi Wish', 'English', 'বাংলা']);
/** En values (plain text, no argument) that Bangla translates differently: a page showing one has leaked English. */
const leakable = new Map<string, string>();
for (const [key, value] of english) {
  const plain = value.trim();
  if (plain.length < 3 || /[{}<>]/.test(plain) || sharedNames.has(plain)) continue;
  if (bangla.get(key) === value) continue;
  leakable.set(plain, key);
}
const keyLike = /^[a-z][A-Za-z]+(\.[A-Za-z0-9]+)+$/;
/**
 * A raw message key starts with a catalog namespace (`cart.title`); a username such as `journey.9f3a1c` or `rider.07`, left
 * by this or another spec on the list pages the sweep visits, has the same shape but is a data value.
 */
const namespaces = new Set([...english.keys()].map((key) => key.split('.')[0]));
const rawKey = (text: string): boolean => keyLike.test(text) && namespaces.has(text.split('.')[0]);
const rawMarkers = /MISSING_MESSAGE|\bNaN\b|\bundefined\b|\[object Object\]/;

// ------------------------------------------------------------------ the page side

type Seen = { kind: 'text' | 'aria-label' | 'title' | 'placeholder' | 'alt' | 'document.title'; text: string };

/** Every string a reader or a screen reader gets from the page, trimmed and de-duplicated by kind and text. */
async function collect(page: Page): Promise<Seen[]> {
  return page.evaluate(() => {
    const found: { kind: string; text: string }[] = [];
    const add = (kind: string, raw: string | null) => {
      const text = (raw ?? '').replace(/\s+/g, ' ').trim();
      if (text !== '') found.push({ kind, text });
    };
    const shown = (element: Element | null): boolean => {
      for (let node = element; node; node = node.parentElement) {
        if (node.tagName === 'OPTION' || node.tagName === 'OPTGROUP') continue;
        if (node.getClientRects().length === 0) return false;
        const style = getComputedStyle(node);
        if (style.visibility === 'hidden' || style.display === 'none') return false;
      }
      return true;
    };
    add('document.title', document.title);
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      const parent = node.parentElement;
      if (!parent || ['SCRIPT', 'STYLE', 'NOSCRIPT', 'TEMPLATE'].includes(parent.tagName)) continue;
      if (shown(parent)) add('text', node.textContent);
    }
    for (const element of document.body.querySelectorAll('*')) {
      if (!shown(element)) continue;
      add('aria-label', element.getAttribute('aria-label'));
      add('title', element.getAttribute('title'));
      add('placeholder', element.getAttribute('placeholder'));
      add('alt', element.getAttribute('alt'));
    }
    return found as { kind: Seen['kind']; text: string }[];
  });
}

function leaked(text: string): string | null {
  const exact = leakable.get(text);
  if (exact) return `equals the English message ${exact}`;
  for (const [value, key] of leakable) if (value.length >= 12 && text.includes(value)) return `contains the English message ${key}`;
  return null;
}

function excerpt(text: string): string {
  return text.length > 60 ? `${text.slice(0, 60)}…` : text;
}

function resolve(route: BanglaRoute, w: World): string {
  const orderId = route.seed === 'staffOrder' ? w.readyOrderId : w.orderId;
  return route.path
    .replace(':productId', w.productId).replace(':categoryId', w.categoryId).replace(':orderId', orderId)
    .replace(':userId', w.userId).replace(':productName', encodeURIComponent(w.productName));
}

async function settle(page: Page): Promise<void> {
  await page.waitForLoadState('load');
  await page.waitForLoadState('networkidle').catch(() => undefined);
  await expect(page.locator('[aria-busy="true"]')).toHaveCount(0, { timeout: 10_000 }).catch(() => undefined);
  await page.waitForTimeout(300);
}

async function visit(page: Page, route: BanglaRoute, w: World): Promise<void> {
  const target = resolve(route, w);
  if (route.forcedState === 'apiFailure') {
    // The Store error boundary: the outage server answers the Categories page with `error.tsx`; the home page survives.
    await page.goto(`http://127.0.0.1:${outageSitePort}${target === '/' ? '/categories' : target}`);
  } else if (route.seed === 'guestOrder' && target === '/track/order') {
    await lookUpGuestOrder(page, w.guestTracking, w.guestPassword);
  } else if (route.actor === 'guest' && (target === '/cart' || target === '/checkout')) {
    await page.goto('/');
    await writeStoredCart(page, {
      v: 2, lines: [{ productId: w.productId, quantity: 2, seenPrice: '27.00', name: w.productName, saleUnit: 'Strip' }],
    });
    await page.goto(target);
  } else {
    await page.goto(target);
  }
  await settle(page);
}

// ------------------------------------------------------------------ the sweep

const actorsInTable = [...new Set(banglaRoutes.map((route) => route.actor))];

for (const actor of actorsInTable) {
  const rows = banglaRoutes.filter((route) => route.actor === actor);
  test(`E2E-65-02 A-65-04 sweep as ${actor}: ${rows.length} routes show no English, raw key, NaN or unnamed control`, tags,
    async ({ browser }) => {
      test.setTimeout(60_000 + rows.length * 30_000);
      const w = world!;
      const context = await banglaContext(browser, { baseURL: frontendUrl });
      const page = await context.newPage();
      const hydration = watchHydration(page);
      const consoleProblems: string[] = [];
      page.on('console', (message) => {
        if (rawMarkers.test(message.text())) consoleProblems.push(`${message.type()}: ${excerpt(message.text())}`);
      });
      try {
        if (actor !== 'guest') {
          const user = w.users[actor];
          await signInBanglaAndLand(page, user.username, user.password);
        }
        const problems: string[] = [];
        for (const route of rows) {
          const label = route.file;
          if (route.forcedState === 'apiFailure' && actor !== 'guest') {
            await page.route((url) => url.href.startsWith(apiUrl) && !url.pathname.startsWith('/api/auth/'),
              (call) => call.abort('failed'));
          }
          await visit(page, route, w);
          const seen = await collect(page);
          const unique = [...new Map(seen.map((item) => [`${item.kind}|${item.text}`, item])).values()];
          for (const { kind, text } of unique) {
            if (w.literals.includes(text)) continue;
            const where = `${label} ${kind} "${excerpt(text)}"`;
            if (rawKey(text)) problems.push(`${where} looks like a raw message key`);
            if (rawMarkers.test(text)) problems.push(`${where} shows a placeholder value`);
            const leak = leaked(text);
            if (leak) problems.push(`${where} ${leak}`);
            if (kind !== 'placeholder') {
              const digits = digitProblem(text, w.literals);
              if (digits) problems.push(`${where} ${digits}`);
            }
          }
          const lang = await page.locator('html').getAttribute('lang');
          if (lang !== 'bn') problems.push(`${label} declares lang=${lang}`);
          for (const control of snapshotControls(await page.locator('body').ariaSnapshot())) {
            if (control.name === '') problems.push(`${label} has a ${control.role} with no accessible name`);
            else if (leakable.has(control.name)) problems.push(`${label} ${control.role} "${excerpt(control.name)}" is named in English`);
          }
          await page.unrouteAll({ behavior: 'ignoreErrors' });
        }
        expect(problems, 'leaks, raw keys, digit-class and accessible-name problems by route').toEqual([]);
        expect(consoleProblems, 'console messages with a raw-key marker').toEqual([]);
        hydration.expectNone();
      } finally {
        await context.close();
      }
    });
}
