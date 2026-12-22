import type { APIRequestContext, Browser, BrowserContext, Locator, Page } from '@playwright/test';
import { banglaRoutes, type BanglaRoute, type RouteActor } from './banglaRoutes';
import { apiCustomer, apiStaff } from './apiSession';
import { ApiActor as CatalogActor, createCategory, expect, test as base, token } from './catalogSupport';
import { expectTargets, horizontalOverflow, writeStoredCart } from './cartSupport';
import { orderIdOf, placeAccountOrderThroughApi, seedDiscountedProduct, syntheticRecipient } from './checkoutSupport';
import { deliveryPerson, userIdOf } from './dispatchSupport';
import { recordDiagnostic } from './diagnostics';
import { banglaContext, banglaCopy, readHtmlLang, type Locale } from './localeSupport';
import { word } from './searchSupport';
import { apiUrl, frontendUrl } from './testApi';
import { waitUntilAwayFromDhakaMidnight } from './dhakaMidnight';

/**
 * Ticket 65 T7 accessibility and performance specs, in Chrome and Edge against the built Next server: A-65-01 the switch
 * and `lang` in the five layouts, A-65-02 the system Bengali font in use with Latin text and `৳` unchanged, A-65-03 no
 * overflow or clipping at 360 px and desktop, and P-65-01/02 page weight and third-party requests.
 *
 * A-65-02 takes no baseline file and no `dev` input: the English `--font` literal of `src/app/globals.css` is pinned as
 * a constant here and compared with the computed value; the same elements measured on a `dev` build and on the branch
 * (§10.2 of the plan) is a manual T7 step, as is P-65-03 (the `next build` route table before and after): neither is
 * automated. Platform fonts come from CDP `CSS.getPlatformFontsForNode`, so they exist only in Chromium, which both
 * projects are. Fonts and weights are recorded as test attachments for the evidence files.
 *
 * Written test-first on 2026-12-20. Before the feature the Bangla site is English: the switch does not exist, the
 * Bengali stack and line heights are not in `globals.css`, and every Bangla expectation fails.
 */
const a11y = (...extra: string[]) => ({ tag: ['@t65', '@t65-T7', '@a11y', ...extra] });
const performance = (...extra: string[]) => ({ tag: ['@t65', '@t65-T7', ...extra] });

// Not serial: the tests only read the seeded world, and one failure must not hide the others from a CI run.
const test = base;

/** The English font stack of `src/app/globals.css` (`--font`), pinned: the Latin stack must not change. */
const englishFont = "'Inter', 'Hind Siliguri', system-ui, -apple-system, 'Segoe UI', Roboto, sans-serif";

/** Conjunct samples written as escapes: ক্ষ ন্ত্র র্য হ্ম (the text itself is data, not copy). */
const conjuncts = '\u0995\u09CD\u09B7 \u09A8\u09CD\u09A4\u09CD\u09B0 \u09B0\u09CD\u09AF \u09B9\u09CD\u09AE';

const widths = [1280, 360] as const;

// ───────────────────────────────────────────── The world ─────────────────────────────────────────────

type Login = { username: string; password: string };
type World = {
  productId: string; productName: string; categoryId: string; orderId: string; userId: string; trackingNumber: string;
  users: Record<Exclude<RouteActor, 'guest'>, Login>;
};

let world: World | undefined;
let contexts: APIRequestContext[] = [];

test.beforeAll(async ({ playwright }) => {
  test.setTimeout(240_000);
  await waitUntilAwayFromDhakaMidnight();
  const fresh = async () => {
    const http = await playwright.request.newContext({ baseURL: apiUrl });
    contexts.push(http);
    return http;
  };
  const admin = await CatalogActor.open(await fresh(), 'admin');
  const category = await createCategory(admin, `A11y ${token()}`);
  const { product } = await seedDiscountedProduct(admin, category.id, `${word()} Napa 500`);
  const customer = await apiCustomer(await fresh());
  const recipient = syntheticRecipient();
  const placed = await placeAccountOrderThroughApi(await fresh(), customer.user, [{ productId: product.id, quantity: 2 }], recipient);
  const moderator = await apiStaff(await fresh(), 'MODERATOR');
  const adminUser = await apiStaff(await fresh(), 'ADMIN');
  const delivery = await deliveryPerson(await fresh());
  world = {
    productId: product.id, productName: product.name, categoryId: category.id,
    orderId: orderIdOf(placed.order.trackingNumber), trackingNumber: placed.order.trackingNumber,
    userId: userIdOf(customer.user.username),
    users: { customer: customer.user, deliveryPerson: delivery.user, moderator: moderator.user, admin: adminUser.user },
  };
});

test.afterAll(async () => {
  test.setTimeout(60_000);
  for (const http of contexts) await http.dispose();
  contexts = [];
});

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

async function settle(page: Page): Promise<void> {
  await page.waitForLoadState('load');
  await page.waitForLoadState('networkidle').catch(() => undefined);
}

/** The one language switch of the header: a button that shows the other language in a `<span lang>`. */
const switchIn = (page: Page): Locator => page.locator('header button:has(span[lang])');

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

for (const layout of layouts) {
  test(`A-65-01 the switch and lang in the ${layout.name} layout at 1280 and 360 px`, a11y(), async ({ browser }) => {
    test.setTimeout(240_000);
    const login = layout.actor === null || layout.actor === 'guest' ? null : world!.users[layout.actor];
    const { context, page } = await signedIn(browser, 'bn', login);
    try {
      for (const width of widths) {
        await page.setViewportSize({ width, height: 800 });
        await page.goto(layout.path);
        await settle(page);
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

// ───────────────────────────────────────────── A-65-02 ─────────────────────────────────────────────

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
    await settle(page);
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
    await settle(page);
    const mono = await platformFonts(page, page.locator('main h1.mono'));
    let bengali = switchLabel;
    if (locale === 'bn') {
      await page.goto('/account/orders');
      await settle(page);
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

test('A-65-02 the system Bengali font is used; Latin text, the mono Tracking Number and ৳ keep their fonts',
  a11y(), async ({ browser }, testInfo) => {
    test.setTimeout(300_000);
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

// ───────────────────────────────────────────── A-65-03 ─────────────────────────────────────────────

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

const actorsInTable = [...new Set(banglaRoutes.map((route) => route.actor))];
const sweepable = (route: BanglaRoute): boolean => route.forcedState === undefined && route.path !== '/track/order';

for (const actor of actorsInTable) {
  const rows = banglaRoutes.filter((route) => route.actor === actor && sweepable(route));
  test(`A-65-03 no overflow or clipped text at 360 and 1280 px as ${actor}: ${rows.length} routes`, a11y(), async ({ browser }) => {
    test.setTimeout(90_000 + rows.length * 40_000);
    const w = world!;
    const { context, page } = await signedIn(browser, 'bn', actor === 'guest' ? null : w.users[actor]);
    try {
      const problems: string[] = [];
      const report = (file: string, width: number, problem: string) => {
        problems.push(`${file} @${width}: ${problem}`);
        recordDiagnostic('Bangla layout problem', { route: file, width, rule: layoutRule(problem) });
      };
      for (const width of widths) {
        await page.setViewportSize({ width, height: 800 });
        for (const route of rows) {
          const target = route.path.replace(':productId', w.productId).replace(':categoryId', w.categoryId)
            .replace(':orderId', w.orderId).replace(':userId', w.userId);
          if (actor === 'guest' && (target === '/cart' || target === '/checkout')) {
            await page.goto('/');
            await writeStoredCart(page, {
              v: 2, lines: [{ productId: w.productId, quantity: 2, seenPrice: '27.00', name: w.productName, saleUnit: 'Strip' }],
            });
          }
          await page.goto(target);
          await settle(page);
          for (const problem of await layoutProblems(page)) report(route.file, width, problem);
          if (route.path === '/') for (const problem of await conjunctProblems(page, conjuncts)) report(route.file, width, problem);
        }
      }
      expect(problems, 'layout problems by route and width').toEqual([]);
    } finally {
      await context.close();
    }
  });
}

// ───────────────────────────────────────────── P-65-01, P-65-02 ─────────────────────────────────────────────

type Weight = { path: string; locale: Locale; pass: 'cold' | 'reload'; documentBytes: number; rscBytes: number; scriptBytes: number; requests: number };

/**
 * Loads `path` in `locale` on a cold context, then reloads it, recording the transfer sizes and every request's host and
 * type. Sizes are what the browser reports (compressed on the wire); they are evidence, not thresholds.
 */
async function capture(browser: Browser, locale: Locale, path: string, login: Login | null, seedCart: boolean):
  Promise<{ weights: Weight[]; hosts: Set<string>; fonts: number; messageRequests: string[] }> {
  const { context, page } = await signedIn(browser, locale, login);
  try {
    const hosts = new Set<string>();
    const messageRequests: string[] = [];
    let fonts = 0;
    let current: Weight | null = null;
    const pending: Promise<void>[] = [];
    page.on('requestfinished', (request) => {
      pending.push((async () => {
        const url = new URL(request.url());
        hosts.add(url.host);
        if (request.resourceType() === 'font') fonts += 1;
        if (/\/(messages|bn|en)\.json$/.test(url.pathname)) messageRequests.push(url.pathname);
        if (current === null) return;
        const bytes = (await request.sizes()).responseBodySize;
        current.requests += 1;
        if (request.resourceType() === 'document') current.documentBytes += bytes;
        else if (request.resourceType() === 'script') current.scriptBytes += bytes;
        else if (request.headers()['rsc'] !== undefined) current.rscBytes += bytes;
      })());
    });
    if (seedCart) {
      await page.goto('/');
      await writeStoredCart(page, {
        v: 2, lines: [{ productId: world!.productId, quantity: 1, seenPrice: '27.00', name: world!.productName, saleUnit: 'Strip' }],
      });
    }
    const weights: Weight[] = [];
    for (const pass of ['cold', 'reload'] as const) {
      current = { path, locale, pass, documentBytes: 0, rscBytes: 0, scriptBytes: 0, requests: 0 };
      if (pass === 'cold') await page.goto(path); else await page.reload();
      await settle(page);
      await Promise.all(pending);
      weights.push(current);
    }
    return { weights, hosts, fonts, messageRequests };
  } finally {
    await context.close();
  }
}

test('P-65-01 and P-65-02 page weight is recorded; no font, no third-party host and no separate messages request',
  performance(), async ({ browser }, testInfo) => {
    test.setTimeout(420_000);
    const w = world!;
    const pages: { path: string; login: Login | null; cart: boolean }[] = [
      { path: '/', login: null, cart: false },
      { path: `/products/${w.productId}`, login: null, cart: false },
      { path: '/checkout', login: null, cart: true },
      { path: '/staff/orders', login: w.users.moderator, cart: false },
    ];
    const allowed = new Set([new URL(frontendUrl).host, new URL(apiUrl).host]);
    const recorded: Weight[] = [];
    for (const locale of ['en', 'bn'] as const) {
      for (const { path, login, cart } of pages) {
        const result = await capture(browser, locale, path, login, cart);
        recorded.push(...result.weights);
        expect([...result.hosts].filter((host) => !allowed.has(host)), `${locale} ${path}: only the site and API hosts`).toEqual([]);
        expect(result.fonts, `${locale} ${path}: no request of type font`).toBe(0);
        expect(result.messageRequests, `${locale} ${path}: no separate messages request`).toEqual([]);
      }
    }
    await testInfo.attach('page-weight.json', { body: JSON.stringify(recorded, null, 2), contentType: 'application/json' });
    expect(recorded.length, 'every page, language and pass was measured').toBe(pages.length * 2 * 2);
    expect(banglaCopy('metadata', 'title').length, 'the Bangla catalog is loaded for the comparison').toBeGreaterThan(0);
  });

// P-65-03 (the `next build` route table before and after, to see which routes became dynamic because they read the
// cookie) compares two builds and is a manual T7 step recorded in `evidence/65.T7-performance.md`; it is not automated here.
