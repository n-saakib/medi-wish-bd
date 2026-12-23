import type { APIRequestContext, Browser, BrowserContext, Locator, Page } from '@playwright/test';
import { banglaRoutes, type BanglaRoute, type RouteActor } from './banglaRoutes';
import { digitProblem, lookUpGuestOrder, signInBanglaAndLand, snapshotControls } from './banglaJourneySupport';
import { ApiActor as CatalogActor, createCategory, expect, test, token } from './catalogSupport';
import { apiCustomer, apiStaff } from './apiSession';
import { expectTargets, horizontalOverflow, watchHydration, writeStoredCart } from './cartSupport';
import { placeAccountOrderThroughApi, placeGuestOrderThroughApi, orderIdOf, seedDiscountedProduct, syntheticRecipient } from './checkoutSupport';
import { deliveryPerson, readyOrder, userIdOf } from './dispatchSupport';
import { recordDiagnostic } from './diagnostics';
import { banglaContext, flattenCatalog, readHtmlLang, type Locale } from './localeSupport';
import { startStorefront } from './storefrontServer';
import { apiUrl, checkedTarget, frontendUrl, outageSitePort, psql } from './testApi';
import { word } from './searchSupport';
import { waitUntilAwayFromDhakaMidnight } from './dhakaMidnight';

/**
 * Ticket 65 on every route and layout in Bangla, against the built Next server. The actor sweep (E2E-65-02, A-65-04,
 * A-65-03) visits every row of `banglaRoutes` that its actor owns, in a Bangla context (the `NEXT_LOCALE=bn` cookie; the
 * main site's English pin makes a context without it English), against records seeded through the real API: a Product with
 * an active percent Discount, an account Order, a ready Order for the DeliveryPerson, a guest Order, and a User. A-65-01
 * checks the switch in the five layouts; A-65-02 and P-65-02 check fonts and requested hosts.
 *
 * Per route the sweep collects every visible text node, `aria-label`, `title`, `placeholder`, `alt` and `document.title`,
 * and the accessibility tree, then asserts: no string equals a Bangla-translated `en.json` value (so no English copy
 * leaks); no raw message key (`^[a-z][A-Za-z]+(\.[A-Za-z0-9]+)+$`), `MISSING_MESSAGE`, `NaN`, `undefined` or
 * `[object Object]`; no hydration error; digits follow plan section 2.1 (Latin only in Tracking Numbers, passwords,
 * mobiles and format examples); and every button, link and field has a non-empty accessible name that is not an English
 * catalog value. At 1280 and 360 px nothing overflows or clips. Problems are collected per route file and asserted once,
 * so one run reports every leak. Seeded synthetic values (names, usernames, Tracking Numbers), data values left by other
 * specs (usernames, Latin Product names with their digits) and the brand are allowed, and so are the exact stored names
 * of `namesWithBareDigits`. Text from the page is never logged beyond 60 characters; the CI diagnostics get only the route
 * file, rule, kind, message key, width and count.
 *
 * A-65-02 takes no baseline file and no `dev` input: the English `--font` literal of `src/app/globals.css` is pinned as a
 * constant here and compared with the computed value. Platform fonts come from CDP `CSS.getPlatformFontsForNode`; they are
 * recorded as a test attachment. The `dev`-versus-branch font comparison and P-65-03 (the `next build` route table) are
 * manual steps.
 */
// Not serial: a failing actor or case must not hide what the others show.

type World = {
  productId: string; productName: string; categoryId: string; categoryName: string;
  orderId: string; readyOrderId: string; userId: string; guestTracking: string; guestPassword: string;
  users: Record<Exclude<RouteActor, 'guest'>, { username: string; password: string }>;
  literals: string[];
  /** `namesWithBareDigits()`: exempt from the digit rule only, never from the leak and raw-key rules. */
  digitNames: string[];
};

/**
 * The stored Category, Product and Order recipient names the digit rule alone would report: names other specs leave
 * behind whose digit stands outside a Latin word (`=1+1`, `00123`, `<svg onload="window.__t17=3">`). Store navigation and
 * the staff Product list sort by name and show them first; the guest-order list shows recent recipients. Each is data
 * only as its whole stored text (4 characters or more, longest first), so any other digit, beside it or elsewhere, is
 * still reported.
 */
function namesWithBareDigits(): string[] {
  const schema = checkedTarget('namesWithBareDigits');
  const names = JSON.parse(psql(`SELECT coalesce(json_agg(name), '[]') FROM (SELECT name FROM ${schema}.product_categories`
    + ` UNION SELECT name FROM ${schema}.products UNION SELECT recipient_name FROM ${schema}.orders) n;`)) as string[];
  return names.map((name) => name.replace(/\s+/g, ' ').trim())
    .filter((name) => name.length >= 4 && digitProblem(name, []) !== null)
    .sort((left, right) => right.length - left.length);
}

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
    digitNames: namesWithBareDigits(),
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

function leaked(text: string): { key: string; problem: string } | null {
  const exact = leakable.get(text);
  if (exact) return { key: exact, problem: `equals the English message ${exact}` };
  for (const [value, key] of leakable) {
    if (value.length >= 12 && text.includes(value)) return { key, problem: `contains the English message ${key}` };
  }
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

/** The page has loaded and its requests are done. */
async function loaded(page: Page): Promise<void> {
  await page.waitForLoadState('load');
  await page.waitForLoadState('networkidle').catch(() => undefined);
}

/** `loaded`, then no busy region and a short render pause before the sweep reads the page. */
async function settle(page: Page): Promise<void> {
  await loaded(page);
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

// ------------------------------------------------------------------ layout

/** What overflows, clips or crowds on the loaded page; empty means the layout is sound. Runs in the page. */
async function layoutProblems(page: Page): Promise<string[]> {
  return page.evaluate(() => {
    const found: string[] = [];
    const name = (element: Element) => `${element.tagName.toLowerCase()}${(element as HTMLElement).className ? `.${String((element as HTMLElement).className).split(' ')[0]}` : ''}`;
    // Visually hidden text (`.sr-only`: a 1px box with `overflow: hidden` and a clip) is meant to be cut off, and a zero-size
    // element has no box to clip; neither is a layout problem, nor is anything inside such an ancestor.
    const offscreen = (element: Element): boolean => {
      for (let node: Element | null = element; node && node !== document.body; node = node.parentElement) {
        const box = node.getBoundingClientRect();
        if (box.width === 0 || box.height === 0) return true;
        const style = getComputedStyle(node);
        const cut = style.overflow === 'hidden' || style.clip !== 'auto' || style.clipPath !== 'none';
        if (cut && box.width <= 1 && box.height <= 1) return true;
        if (style.position === 'absolute' && cut && (box.width <= 1 || box.height <= 1)) return true;
      }
      return false;
    };
    const root = document.documentElement;
    if (root.scrollWidth > root.clientWidth) found.push(`the page overflows horizontally by ${root.scrollWidth - root.clientWidth}px`);
    for (const element of document.querySelectorAll<HTMLElement>('.btn, label, [role="tab"], th')) {
      if (element.getClientRects().length === 0 || offscreen(element)) continue;
      if (element.scrollWidth > element.clientWidth + 1) found.push(`${name(element)} is wider than its box`);
    }
    for (const element of document.querySelectorAll<HTMLElement>('*')) {
      if (element.getClientRects().length === 0 || (element.textContent ?? '').trim() === '' || offscreen(element)) continue;
      const style = getComputedStyle(element);
      const hidden = style.overflowY === 'hidden' || style.overflow === 'hidden';
      if (hidden && style.getPropertyValue('-webkit-line-clamp') === 'none' && element.scrollHeight > element.clientHeight + 1) {
        // Decoration (a positioned pseudo-element) also lengthens `scrollHeight`; only the text itself clipped is a problem.
        const box = element.getBoundingClientRect();
        const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT);
        let clipped = false;
        for (let node = walker.nextNode(); node && !clipped; node = walker.nextNode()) {
          if ((node.textContent ?? '').trim() === '') continue;
          const range = document.createRange();
          range.selectNodeContents(node);
          const text = range.getBoundingClientRect();
          clipped = text.height > 0 && (text.bottom > box.bottom + 1 || text.right > box.right + 1);
        }
        if (clipped) found.push(`${name(element)} clips its text`);
      }
    }
    const ratio = (element: Element) => {
      const style = getComputedStyle(element);
      const line = parseFloat(style.lineHeight);
      return Number.isNaN(line) ? 1.2 : line / parseFloat(style.fontSize);
    };
    if (ratio(document.body) < 1.6 - 0.001) found.push(`the body line height is ${ratio(document.body).toFixed(2)}`);
    const heading = document.querySelector('h1, h2');
    if (heading && ratio(heading) < 1.4 - 0.001) found.push(`the heading line height is ${ratio(heading).toFixed(2)}`);
    return [...new Set(found)];
  });
}

/** A conjunct sample in a heading and in a `.btn` must fit its container: the text box does not exceed it. */
async function conjunctProblems(page: Page, sample: string): Promise<string[]> {
  return page.evaluate((text) => {
    const found: string[] = [];
    const host = document.querySelector('main') ?? document.body;
    for (const [tag, className] of [['h2', ''], ['button', 'btn']] as const) {
      const element = document.createElement(tag);
      element.className = className;
      element.textContent = text;
      host.appendChild(element);
      const range = document.createRange();
      range.selectNodeContents(element);
      const text_ = range.getBoundingClientRect();
      const box = element.getBoundingClientRect();
      if (text_.height > box.height + 1 || text_.width > box.width + 1) found.push(`${tag} clips the conjunct sample`);
      element.remove();
    }
    return found;
  }, sample);
}

/** The rule a layout problem broke, as a constant the published CI diagnostics may hold. */
function layoutRule(problem: string): string {
  if (problem.startsWith('the page overflows')) return 'page-overflow';
  if (problem.endsWith('is wider than its box')) return 'wider-than-box';
  if (problem.endsWith('clips its text')) return 'clipped-text';
  if (problem.endsWith('clips the conjunct sample')) return 'clipped-conjunct';
  return 'line-height';
}

/** The English font stack of `src/app/globals.css` (`--font`), pinned: the Latin stack must not change. */
const englishFont = "'Inter', 'Hind Siliguri', system-ui, -apple-system, 'Segoe UI', Roboto, sans-serif";

/** Conjunct samples written as escapes: ক্ষ ন্ত্র র্য হ্ম (the text itself is data, not copy). */
const conjuncts = '\u0995\u09CD\u09B7 \u09A8\u09CD\u09A4\u09CD\u09B0 \u09B0\u09CD\u09AF \u09B9\u09CD\u09AE';

const widths = [1280, 360] as const;

type Login = { username: string; password: string };

/** A context opted in to `locale`, signed in as `login` through the form (ids, so either language works). */
async function signedIn(browser: Browser, locale: Locale, login: Login | null): Promise<{ context: BrowserContext; page: Page }> {
  const context = await banglaContext(browser, { baseURL: frontendUrl }, locale);
  const page = await context.newPage();
  if (login !== null) {
    await page.goto('/sign-in');
    await page.locator('#sign-in-identifier').fill(login.username);
    await page.locator('#sign-in-password').fill(login.password);
    await page.locator('#sign-in-password').press('Enter');
    await page.waitForURL((url) => url.pathname !== '/sign-in');
  }
  return { context, page };
}

/** The one language switch of the header: a button that shows the other language in a `<span lang>`. */
const switchIn = (page: Page): Locator => page.locator('header button:has(span[lang])');

// ------------------------------------------------------------------ the sweep

/** Loads `target` with a stored cart first for the guest cart and checkout, without the waits the text collection needs. */
async function openForLayout(page: Page, route: BanglaRoute, target: string, w: World): Promise<void> {
  if (route.actor === 'guest' && (target === '/cart' || target === '/checkout')) {
    await page.goto('/');
    await writeStoredCart(page, {
      v: 2, lines: [{ productId: w.productId, quantity: 2, seenPrice: '27.00', name: w.productName, saleUnit: 'Strip' }],
    });
  }
  await page.goto(target);
  await loaded(page);
}

/**
 * The further pages the layout check opens for a row: the staff detail of the PLACED Order (the sweep shows the ready one,
 * with other actions) and the search page with no match (the row's path with its token left unfilled).
 */
function otherLayoutTargets(route: BanglaRoute, w: World): string[] {
  if (route.seed === 'staffOrder' && route.path.includes(':orderId')) return [route.path.replace(':orderId', w.orderId)];
  return route.path.includes(':productName') ? [route.path] : [];
}

/** A forced state and the looked-up guest Order are swept for text only. */
const hasLayout = (route: BanglaRoute): boolean => route.forcedState === undefined && route.path !== '/track/order';

const actorsInTable = [...new Set(banglaRoutes.map((route) => route.actor))];

for (const actor of actorsInTable) {
  const rows = banglaRoutes.filter((route) => route.actor === actor);
  test(`E2E-65-02 A-65-04 A-65-03 sweep as ${actor}: no English, raw key, NaN or unnamed control, and no overflow or clipped text at 360 and 1280 px`,
    { tag: ['@chrome-only', '@t65', '@t65-T5', '@t65-T7', '@a11y', '@regression'] }, async ({ browser }) => {
      // The longer of the two limits of the text sweep and the layout sweep this case joins.
      test.setTimeout(Math.max(60_000 + rows.length * 30_000, 90_000 + rows.filter(hasLayout).length * 40_000));
      const w = world!;
      const context = await banglaContext(browser, { baseURL: frontendUrl });
      const page = await context.newPage();
      const hydration = watchHydration(page);
      const consoleProblems: string[] = [];
      page.on('console', (message) => {
        if (rawMarkers.test(message.text())) consoleProblems.push(`${message.type()}: ${excerpt(message.text())}`);
      });
      try {
        await page.setViewportSize({ width: widths[0], height: 800 });
        if (actor !== 'guest') {
          const user = w.users[actor];
          await signInBanglaAndLand(page, user.username, user.password);
        }
        const problems: string[] = [];
        const layout: string[] = [];
        const counts = new Map<string, { fields: Record<string, string>; count: number }>();
        const checkLayout = async (route: BanglaRoute, width: number) => {
          const found = await layoutProblems(page);
          if (route.path === '/') found.push(...await conjunctProblems(page, conjuncts));
          for (const problem of found) {
            layout.push(`${route.file} @${width}: ${problem}`);
            recordDiagnostic('Bangla layout problem', { route: route.file, width, rule: layoutRule(problem) });
          }
        };

        await test.step(`text, names and layout at ${widths[0]} px`, async () => {
          for (const route of rows) {
            const label = route.file;
            /** Keeps the problem for the assertion and counts it, without any page text, for the CI diagnostics. */
            const report = (fields: { rule: string; kind?: string; message?: string }, problem: string) => {
              problems.push(`${label} ${problem}`);
              const id = JSON.stringify([label, fields]);
              const entry = counts.get(id) ?? { fields: { actor, route: label, ...fields }, count: 0 };
              counts.set(id, { ...entry, count: entry.count + 1 });
            };
            if (route.forcedState === 'apiFailure' && actor !== 'guest') {
              await page.route((url) => url.href.startsWith(apiUrl) && !url.pathname.startsWith('/api/auth/'),
                (call) => call.abort('failed'));
            }
            await visit(page, route, w);
            const seen = await collect(page);
            const unique = [...new Map(seen.map((item) => [`${item.kind}|${item.text}`, item])).values()];
            for (const { kind, text } of unique) {
              if (w.literals.includes(text)) continue;
              const where = `${kind} "${excerpt(text)}"`;
              if (rawKey(text)) report({ rule: 'raw-key', kind }, `${where} looks like a raw message key`);
              if (rawMarkers.test(text)) report({ rule: 'placeholder-value', kind }, `${where} shows a placeholder value`);
              const leak = leaked(text);
              if (leak) report({ rule: 'english', kind, message: leak.key }, `${where} ${leak.problem}`);
              if (kind !== 'placeholder') {
                const digits = digitProblem(text, [...w.literals, ...w.digitNames]);
                if (digits) report({ rule: 'digits', kind }, `${where} ${digits}`);
              }
            }
            const lang = await page.locator('html').getAttribute('lang');
            if (lang !== 'bn') report({ rule: 'lang' }, `declares lang=${lang}`);
            for (const control of snapshotControls(await page.locator('body').ariaSnapshot())) {
              const key = leakable.get(control.name);
              if (control.name === '') report({ rule: 'unnamed-control', kind: control.role }, `has a ${control.role} with no accessible name`);
              else if (key) report({ rule: 'english-control', kind: control.role, message: key }, `${control.role} "${excerpt(control.name)}" is named in English`);
            }
            await page.unrouteAll({ behavior: 'ignoreErrors' });
            if (hasLayout(route)) {
              await checkLayout(route, widths[0]);
              for (const target of otherLayoutTargets(route, w)) {
                await openForLayout(page, route, target, w);
                await checkLayout(route, widths[0]);
              }
            }
          }
        });

        await test.step(`layout at ${widths[1]} px`, async () => {
          await page.setViewportSize({ width: widths[1], height: 800 });
          for (const route of rows.filter(hasLayout)) {
            for (const target of [resolve(route, w), ...otherLayoutTargets(route, w)]) {
              await openForLayout(page, route, target, w);
              await checkLayout(route, widths[1]);
            }
          }
        });

        for (const { fields, count } of counts.values()) recordDiagnostic('Bangla sweep problem', { ...fields, count });
        expect.soft(problems, 'leaks, raw keys, digit-class and accessible-name problems by route').toEqual([]);
        expect.soft(consoleProblems, 'console messages with a raw-key marker').toEqual([]);
        expect(layout, 'layout problems by route and width').toEqual([]);
        hydration.expectNone();
      } finally {
        await context.close();
      }
    });
}

// ───────────────────────────────────────────── A-65-01 ─────────────────────────────────────────────

const layouts: { name: string; actor: RouteActor | null; path: string }[] = [
  { name: 'store', actor: null, path: '/' },
  { name: 'account', actor: 'customer', path: '/account' },
  { name: 'delivery', actor: 'deliveryPerson', path: '/delivery' },
  { name: 'staff', actor: 'moderator', path: '/staff' },
  { name: 'sign-in (AuthHeader)', actor: null, path: '/sign-in' },
];

/** Tabs from the page top until `target` has focus; fails after `limit` presses. */
async function tabTo(page: Page, target: Locator, limit = 60): Promise<void> {
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
  for (let press = 0; press < limit; press += 1) {
    await page.keyboard.press('Tab');
    if (await target.evaluate((element) => element === document.activeElement)) return;
  }
  throw new Error(`The switch was not reached with ${limit} Tab presses`);
}

test('A-65-01 the switch in the store, account, delivery, staff and sign-in layouts at 1280 and 360 px: Tab reaches it, focus ring, 44 px, no overlap',
  { tag: ['@t65', '@t65-T7', '@a11y'] }, async ({ browser }) => {
    test.setTimeout(240_000);
    for (const layout of layouts) {
      await test.step(`the ${layout.name} layout`, async () => {
        const login = layout.actor === null || layout.actor === 'guest' ? null : world!.users[layout.actor];
        const { context, page } = await signedIn(browser, 'bn', login);
        try {
          for (const width of widths) {
            await page.setViewportSize({ width, height: 800 });
            await page.goto(layout.path);
            await loaded(page);
            const label = `${layout.name} @${width}`;
            const button = switchIn(page);
            await expect(button, `${label}: one switch in the header`).toHaveCount(1);
            expect(await readHtmlLang(page), `${label}: lang`).toBe('bn');

            const visible = (await button.innerText()).trim();
            expect(visible, `${label}: the switch shows text`).not.toBe('');
            expect(await button.getAttribute('aria-label'), `${label}: no aria-label`).toBeNull();
            expect(await button.getAttribute('aria-pressed'), `${label}: no pressed state`).toBeNull();
            await expect(button, `${label}: label in name`).toHaveAccessibleName(visible);
            await expect(button.locator('span[lang]'), `${label}: the other language in its own span`).toHaveAttribute('lang', 'en');
            await expectTargets([button]);

            await tabTo(page, button);
            const ring = await button.evaluate((element) => {
              const style = getComputedStyle(element);
              return (style.outlineStyle !== 'none' && parseFloat(style.outlineWidth) > 0) || style.boxShadow !== 'none';
            });
            expect(ring, `${label}: a visible focus ring`).toBe(true);

            await page.keyboard.press('Enter');
            await expect(page.locator('html'), `${label}: Enter switches to English`).toHaveAttribute('lang', 'en');
            await expect(button.locator('span[lang]'), `${label}: the switch now offers Bangla`).toHaveAttribute('lang', 'bn');
            await page.keyboard.press('Tab');
            expect(await readHtmlLang(page), `${label}: Tab leaves the language alone`).toBe('en');

            if (layout.path === '/sign-in') {
              const back = page.locator('.auth-header a.btn.btn-ghost');
              const [switchBox, backBox] = [await button.boundingBox(), await back.boundingBox()];
              expect(switchBox !== null && backBox !== null, `${label}: both controls are measurable`).toBe(true);
              const apart = switchBox!.x + switchBox!.width <= backBox!.x + 1 || backBox!.x + backBox!.width <= switchBox!.x + 1
                || switchBox!.y + switchBox!.height <= backBox!.y + 1 || backBox!.y + backBox!.height <= switchBox!.y + 1;
              expect(apart, `${label}: the switch and the back link do not overlap`).toBe(true);
              expect(await horizontalOverflow(page), `${label}: no horizontal overflow`).toBeLessThanOrEqual(0);
            }
            await button.click();
            await expect(page.locator('html'), `${label}: back to Bangla`).toHaveAttribute('lang', 'bn');
          }
        } finally {
          await context.close();
        }
      });
    }
  });

// ───────────────────────────────────────────── A-65-02, P-65-02 ─────────────────────────────────────────────

/** The platform fonts CDP reports for the first element `target` matches (sorted family names). */
async function platformFonts(page: Page, target: Locator): Promise<string[]> {
  await target.first().evaluate((element) => element.setAttribute('data-font-probe', ''));
  const client = await page.context().newCDPSession(page);
  try {
    await client.send('DOM.enable');
    await client.send('CSS.enable');
    const { root } = await client.send('DOM.getDocument', { depth: 0 });
    const { nodeId } = await client.send('DOM.querySelector', { nodeId: root.nodeId, selector: '[data-font-probe]' });
    const { fonts } = await client.send('CSS.getPlatformFontsForNode', { nodeId });
    return fonts.map(({ familyName }) => familyName).sort();
  } finally {
    await client.detach();
    await target.first().evaluate((element) => element.removeAttribute('data-font-probe'));
  }
}

/** A font-family value as a list of bare names (quotes and spacing removed). */
const familiesOf = (value: string): string[] => value.split(',').map((name) => name.replace(/["']/g, '').trim()).filter((name) => name !== '');

type FontReport = {
  locale: Locale; latinName: string[]; mono: string[]; price: string[]; bengali: string[]; switchLabel: string[];
  customProperty: string; stack: string[]; fontFaces: number; fontRequests: number;
};

async function fontReport(browser: Browser, locale: Locale): Promise<FontReport> {
  const w = world!;
  const { context, page } = await signedIn(browser, locale, w.users.customer);
  try {
    let fontRequests = 0;
    page.on('request', (request) => { if (request.resourceType() === 'font') fontRequests += 1; });
    await page.goto(`/products/${w.productId}`);
    await loaded(page);
    const latinName = await platformFonts(page, page.locator('main h1'));
    const price = await platformFonts(page, page.locator('main').getByText('\u09F3').first());
    const switchLabel = await platformFonts(page, switchIn(page).locator('span[lang]'));
    const styles = await page.evaluate(() => {
      const faces = Array.from(document.styleSheets).flatMap((sheet) => {
        try { return Array.from(sheet.cssRules); } catch { return []; }
      }).filter((rule) => rule instanceof CSSFontFaceRule).length;
      return {
        custom: getComputedStyle(document.documentElement).getPropertyValue('--font').trim(),
        stack: getComputedStyle(document.body).fontFamily, faces,
      };
    });
    await page.goto(`/account/orders/${w.orderId}`);
    await loaded(page);
    const mono = await platformFonts(page, page.locator('main h1.mono'));
    let bengali = switchLabel;
    if (locale === 'bn') {
      await page.goto('/account/orders');
      await loaded(page);
      bengali = await platformFonts(page, page.locator('main h1'));
    }
    return {
      locale, latinName, mono, price, bengali, switchLabel, customProperty: styles.custom, stack: familiesOf(styles.stack),
      fontFaces: styles.faces, fontRequests,
    };
  } finally {
    await context.close();
  }
}

/**
 * Loads `path` in `locale`, then reloads it, and checks that only the site and the API are asked, for no font and no
 * separate messages file.
 */
async function expectOwnRequestsOnly(browser: Browser, locale: Locale, path: string, login: Login | null, seedCart: boolean):
  Promise<void> {
  const { context, page } = await signedIn(browser, locale, login);
  try {
    const hosts = new Set<string>();
    const messageRequests: string[] = [];
    let fonts = 0;
    page.on('request', (request) => {
      const url = new URL(request.url());
      hosts.add(url.host);
      if (request.resourceType() === 'font') fonts += 1;
      if (/\/(messages|bn|en)\.json$/.test(url.pathname)) messageRequests.push(url.pathname);
    });
    if (seedCart) {
      await page.goto('/');
      await writeStoredCart(page, {
        v: 2, lines: [{ productId: world!.productId, quantity: 1, seenPrice: '27.00', name: world!.productName, saleUnit: 'Strip' }],
      });
    }
    await page.goto(path);
    await loaded(page);
    await page.reload();
    await loaded(page);
    const allowed = new Set([new URL(frontendUrl).host, new URL(apiUrl).host]);
    expect([...hosts], `${locale} ${path}: the page's own requests are seen`).toContain(new URL(frontendUrl).host);
    expect([...hosts].filter((host) => !allowed.has(host)), `${locale} ${path}: only the site and API hosts`).toEqual([]);
    expect(fonts, `${locale} ${path}: no request of type font`).toBe(0);
    expect(messageRequests, `${locale} ${path}: no separate messages request`).toEqual([]);
  } finally {
    await context.close();
  }
}

test('A-65-02 P-65-02 the system Bengali font is used, Latin text keeps its fonts, and no page loads a font, a third-party host or a separate messages file',
  { tag: ['@chrome-only', '@t65', '@t65-T7', '@a11y'] }, async ({ browser }, testInfo) => {
    test.setTimeout(420_000);
    const w = world!;
    await test.step('fonts in English and in Bangla', async () => {
      const english = await fontReport(browser, 'en');
      const bangla = await fontReport(browser, 'bn');
      await testInfo.attach('platform-fonts.json', { body: JSON.stringify({ english, bangla }, null, 2), contentType: 'application/json' });

      // The Latin stack is first and unchanged.
      // The built CSS may write the family names with double quotes; the stack itself is what is pinned.
      expect(english.customProperty.replace(/\s+/g, ' ').replaceAll('"', "'"), 'the English --font equals the pinned literal')
        .toBe(englishFont);
      const latinStack = familiesOf(englishFont).filter((name) => name !== 'sans-serif');
      expect(bangla.stack.slice(0, latinStack.length), 'the Bangla stack starts with the Latin stack').toEqual(latinStack);
      expect(bangla.stack.length, 'the Bangla stack appends Bengali families').toBeGreaterThan(latinStack.length);
      expect(english.fontFaces + bangla.fontFaces, 'the built CSS has no @font-face').toBe(0);
      expect(english.fontRequests + bangla.fontRequests, 'no request of type font').toBe(0);

      // Latin: identical in both languages.
      expect(english.latinName.length, 'a Latin Product name has a platform font').toBeGreaterThan(0);
      expect(bangla.latinName, 'the Latin Product name keeps its fonts').toEqual(english.latinName);
      expect(bangla.mono, 'the mono Tracking Number keeps its fonts').toEqual(english.mono);

      // ৳: both results are recorded; the English one is non-empty; the Bangla one equals it or is a family on the Bangla stack.
      expect(english.price.length, 'the English price has a platform font').toBeGreaterThan(0);
      const listed = new Set(bangla.stack.map((name) => name.toLowerCase()));
      for (const family of bangla.price) {
        const same = english.price.includes(family);
        expect(same || listed.has(family.toLowerCase()), `the ৳ font ${family} equals the English one or is on the Bangla stack`).toBe(true);
      }

      // Bengali: a non-empty system font; its name is recorded.
      expect(bangla.bengali.length, 'the Bengali heading has a platform font').toBeGreaterThan(0);
      expect(english.switchLabel.length, 'the switch label has a platform font in English').toBeGreaterThan(0);
      expect(bangla.switchLabel.length, 'the switch label has a platform font in Bangla').toBeGreaterThan(0);
    });

    await test.step('the hosts and request types of four pages', async () => {
      const pages: { path: string; login: Login | null; cart: boolean }[] = [
        { path: '/', login: null, cart: false },
        { path: `/products/${w.productId}`, login: null, cart: false },
        { path: '/checkout', login: null, cart: true },
        { path: '/staff/orders', login: w.users.moderator, cart: false },
      ];
      for (const locale of ['en', 'bn'] as const) {
        for (const { path, login, cart } of pages) await expectOwnRequestsOnly(browser, locale, path, login, cart);
      }
    });
  });
