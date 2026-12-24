import { readFileSync, statSync } from 'node:fs';
import type { APIResponse, Locator, Page, Request, Route } from '@playwright/test';
import {
  activeProduct, chooseWithArrowKeys, createCategory, expect, getProduct, medicineDraft, openProduct,
  productEditor, productList, staffContext, tabTo, test, token, type ApiActor,
} from './catalogSupport';
import {
  allDiscounts, assertAwayFromDhakaMidnight, dhakaToday, dhakaTomorrow, discountApi, discountDialog, discountDraft,
  discountManager, expectDiscountError, expectLabelledTargets, publicPrice, type DiscountStatus,
} from './discountSupport';
import { register, signedInAdmin, syntheticCustomer } from './support';
import { apiLogPath, apiUrl } from './testApi';

/** `/staff/discounts` in the real browser against the real test API. List barriers forward unchanged real responses. */
test.beforeEach(() => assertAwayFromDhakaMidnight());

const moderatorNote = 'Moderators can’t change prices or discounts. Ask an Admin.';
const listRoute = `${apiUrl}/api/staff/discounts?*`;

async function afterBrowserPaint(page: Page): Promise<void> {
  await page.evaluate(() => new Promise<void>((resolve) => {
    requestAnimationFrame(() => requestAnimationFrame(() => resolve()));
  }));
}

type InterceptedResponse = { route: Route; request: Request; response: APIResponse; body: unknown };

/** Real responses only: validate a single identical auth retry separately from business commands. */
async function interceptApiOperations(page: Page, pattern: string, method: string, expectedStatuses: readonly number[],
  delivery: 'lose-first' | 'hold' | 'pass' = 'pass') {
  const endpoint = new URL(pattern);
  const belongs = (request: Request) => {
    const url = new URL(request.url());
    return request.method() === method && url.origin === endpoint.origin && url.pathname === endpoint.pathname;
  };
  const attempts: Request[] = [];
  const results: { request: Request; status: number }[] = [];
  const terminals: InterceptedResponse[] = [];
  let firstRequest: Request | undefined;
  let firstBody: unknown;
  let retried = false;
  let fault: unknown;
  let resolveFirst!: (terminal: InterceptedResponse) => void;
  let rejectFirst!: (reason: unknown) => void;
  const first = new Promise<InterceptedResponse>((resolve, reject) => { resolveFirst = resolve; rejectFirst = reject; });
  // Route failures remain observable through first/check, including after first has already resolved.
  void first.catch(() => undefined);
  const observe = (request: Request) => { if (belongs(request)) attempts.push(request); };
  const handler = async (route: Route) => {
    const request = route.request();
    if (!belongs(request) || request.url() !== pattern) return route.continue();
    try {
      expect(terminals.length, 'no extra business command').toBeLessThan(expectedStatuses.length);
      const body: unknown = request.postDataJSON();
      if (firstRequest) {
        expect(request.url()).toBe(firstRequest.url());
        expect(body, 'auth retry preserves the full command').toEqual(firstBody);
        expect(/^Bearer \S+$/.test(await request.headerValue('authorization') ?? ''), 'authenticated retry').toBe(true);
      } else {
        firstRequest = request;
        firstBody = body;
      }
      const response = await route.fetch();
      results.push({ request, status: response.status() });
      if (response.status() === 401) {
        expect(retried, 'at most one auth 401 prefix').toBe(false);
        expect(/^Bearer \S+$/.test(await request.headerValue('authorization') ?? ''), 'authenticated attempt').toBe(true);
        retried = true;
        await route.fulfill({ response });
        return;
      }
      const index = terminals.length;
      expect(response.status(), 'terminal business response').toBe(expectedStatuses[index]);
      const terminal = { route, request, response, body };
      terminals.push(terminal);
      firstRequest = undefined;
      firstBody = undefined;
      retried = false;
      resolveFirst(terminal);
      if (delivery === 'lose-first' && index === 0) await route.abort('failed');
      else if (delivery !== 'hold') await route.fulfill({ response });
    } catch (reason) {
      fault = reason;
      rejectFirst(reason);
      await route.abort('failed').catch(() => undefined);
    }
  };
  page.on('request', observe);
  await page.route(pattern, handler);
  return { attempts, terminals, first,
    check(count: number) {
      if (fault !== undefined) throw fault;
      expect(terminals).toHaveLength(count);
      expect(attempts, 'every raw attempt has an accounted real response').toHaveLength(results.length);
    },
    async stop() { page.off('request', observe); await page.unroute(pattern, handler); },
  };
}

/** Observe new attempts continuously; a 401 may refresh and retry this exact GET once. */
async function requestDiscountPage(page: Page, status: DiscountStatus | undefined,
                                   action: () => Promise<void>): Promise<APIResponse> {
  const matches = (request: Request) => {
    const url = new URL(request.url());
    return request.method() === 'GET' && url.pathname === '/api/staff/discounts'
      && (status === undefined || url.searchParams.get('status') === status);
  };
  const attempts: Request[] = [];
  const captured = new Map<Request, APIResponse>();
  const forward = async (route: Route) => {
    if (!matches(route.request())) return route.fallback();
    const response = await route.fetch({ maxRedirects: 0 });
    await response.body();
    captured.set(route.request(), response);
    await route.fulfill({ response });
  };
  await page.route(listRoute, forward);
  const observe = (request: Request) => { if (matches(request)) attempts.push(request); };
  page.on('request', observe);
  const requested = page.waitForRequest(matches);
  try {
    await action();
    const first = await requested;
    let response = await first.response();
    expect(response, 'the action initiated a completed list read').not.toBeNull();
    if (response!.status() === 401) {
      expect(/^Bearer \S+$/.test(await first.headerValue('authorization') ?? ''), 'authenticated first attempt').toBe(true);
      // A fast retry may already be in the collector before the first response is inspected.
      const retry = attempts.find((request) => request !== first && request.url() === first.url())
        ?? await page.waitForRequest((request) => matches(request) && request.url() === first.url());
      expect(/^Bearer \S+$/.test(await retry.headerValue('authorization') ?? ''), 'authenticated single retry').toBe(true);
      response = await retry.response();
      expect(response, 'the authenticated retry completed').not.toBeNull();
    }
    expect(response!.status()).toBe(200);
    const complete = captured.get(response!.request());
    expect(complete, 'the exact list response body was fully forwarded').toBeDefined();
    return complete!;
  } finally {
    page.off('request', observe);
    await page.unroute(listRoute, forward);
  }
}

/** A selected tab alone does not prove its response replaced the previous tab's rows. */
async function loadDiscountPage(page: Page, status: DiscountStatus | undefined, action: () => Promise<void>) {
  await expectRenderedDiscountPage(page, await requestDiscountPage(page, status, action));
}

async function expectRenderedDiscountPage(page: Page, response: APIResponse) {
  const body = await response.json() as { items: { targetName: string; kind: string; value: string }[]; page: number };
  expect(body.page).toBe(Number(new URL(response.url()).searchParams.get('page') ?? 0));
  await expect(discountManager(page).rows).toHaveCount(body.items.length);
  const renderedStatus = new URL(response.url()).searchParams.get('status');
  const label = renderedStatus === 'ACTIVE' ? 'Active' : renderedStatus === 'SCHEDULED' ? 'Scheduled' : 'Ended';
  for (let index = 0; index < body.items.length; index += 1) {
    const row = discountManager(page).rows.nth(index);
    await expect(row).toContainText(body.items[index].targetName);
    const item = body.items[index];
    const value = item.kind === 'PERCENTAGE' ? `${item.value}%`
      : `৳${Number(item.value).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
    await expect(row.getByText(value, { exact: true })).toBeVisible();
    await expect(row.getByText(label, { exact: true })).toBeVisible();
  }
}

/** Find synthetic data in the shared run's real paged catalog without assuming it is on page one. */
async function showDiscount(page: Page, name: string, status: DiscountStatus = 'ACTIVE'): Promise<Locator> {
  const manager = discountManager(page);
  const tab = status === 'ACTIVE' ? manager.active : status === 'SCHEDULED' ? manager.scheduled : manager.ended;
  if (await tab.getAttribute('aria-pressed') !== 'true') {
    await loadDiscountPage(page, status, () => tab.click());
  }
  await expect(tab).toHaveAttribute('aria-pressed', 'true');
  await expect(manager.pager).toBeVisible();
  while (await manager.previous.isEnabled()) {
    const before = await manager.pager.innerText();
    await loadDiscountPage(page, status, () => manager.previous.click());
    await expect(manager.pager).not.toHaveText(before);
  }
  for (let index = 0; index < 200; index += 1) {
    if (await manager.row(name).count()) {
      await expect(manager.row(name)).toBeVisible();
      await expect(manager.row(name).getByText(status === 'ACTIVE' ? 'Active' : status === 'SCHEDULED' ? 'Scheduled' : 'Ended',
        { exact: true })).toBeVisible();
      return manager.row(name);
    }
    if (!await manager.next.isEnabled()) break;
    const before = await manager.pager.innerText();
    await loadDiscountPage(page, status, () => manager.next.click());
    await expect(manager.pager).not.toHaveText(before);
  }
  throw new Error('Synthetic discount was absent from the real paged list.');
}

async function fixture(admin: ApiActor, sellingPrice: string) {
  const category = await createCategory(admin, `Discount care ${token()}`);
  const product = await activeProduct(admin, medicineDraft(category.id), sellingPrice, sellingPrice);
  return { category, product };
}

/** Opens **New discount** and picks a 'Percentage' discount on `name` starting today; the caller fills the rest. */
async function openNew(page: Page, name: string, scope: 'CATEGORY' | 'PRODUCT' = 'CATEGORY') {
  const manager = discountManager(page);
  // The accepted initial loading state has no count; wait before starting a mutation journey.
  await expect(manager.active).toHaveAccessibleName(/^Active \d+$/);
  await manager.newDiscount.click();
  const dialog = discountDialog(page);
  await expect(dialog.dialog).toBeVisible();
  if (scope === 'PRODUCT') {
    await dialog.product.check();
    await dialog.search.fill(name);
  } else await dialog.category.check();
  await expect(dialog.target.locator('option').filter({ hasText: name })).toHaveCount(1);
  await dialog.target.selectOption({ label: name });
  await dialog.type.selectOption({ label: 'Percentage' });
  await dialog.starts.fill(dhakaToday());
  return dialog;
}

async function expectCounts(page: Page, admin: ApiActor) {
  const expected = (await discountApi(admin).list('ACTIVE')).counts;
  await expect(discountManager(page).active).toHaveAccessibleName(`Active ${expected.active}`);
  await expect(discountManager(page).scheduled).toHaveAccessibleName(`Scheduled ${expected.scheduled}`);
  await expect(discountManager(page).ended).toHaveAccessibleName('Ended');
}

/** Successful close must leave a live keyboard destination, including when End removes its opener. */
async function expectUsablePageFocus(page: Page) {
  const focused = page.locator(':focus');
  await expect(focused).toBeVisible();
  await expect(focused).toBeEnabled();
  expect(await focused.evaluate((element) => element.matches('button, a[href], input, select, textarea'))).toBe(true);
  await expect(focused).toHaveAccessibleName(/\S/);
  await page.keyboard.press('Tab');
  const next = page.locator(':focus');
  await expect(next).toBeVisible();
  await expect(next).toBeEnabled();
  expect(await next.evaluate((element) => element.matches('button, a[href], input, select, textarea'))).toBe(true);
}

async function expectLinkedError(field: Locator, message: string) {
  await expect(field).toBeFocused();
  const ids = (await field.getAttribute('aria-describedby'))?.trim().split(/\s+/) ?? [];
  expect(ids.length, 'field error is linked with aria-describedby').toBeGreaterThan(0);
  const linked = await field.evaluate((element, referenced) => referenced.map((id) => {
    const node = element.ownerDocument.getElementById(id);
    return node && node.getClientRects().length > 0 ? node.textContent : null;
  }), ids);
  expect(linked).toContain(message);
}

async function expectFocusRing(page: Page) {
  expect(await page.evaluate(() => {
    const style = getComputedStyle(document.activeElement as HTMLElement);
    return { color: style.outlineColor, style: style.outlineStyle, wide: Number.parseFloat(style.outlineWidth) >= 2 };
  })).toEqual({ color: 'rgb(227, 155, 46)', style: 'solid', wide: true });
}

/** The Discount cell of `name`'s row in the Products list, opened and searched afresh. */
async function discountCell(page: Page, name: string): Promise<Locator> {
  await page.goto('/staff/products');
  await productList(page).search.fill(name);
  await productList(page).apply.click();
  await expect(productList(page).row(name)).toBeVisible();
  await expect(page.getByRole('columnheader', { name: 'Discount', exact: true })).toBeVisible();
  const columns = await page.getByRole('columnheader').allTextContents();
  const discountColumn = columns.findIndex((column) => column.trim() === 'Discount');
  expect(discountColumn, 'Products has a Discount column').toBeGreaterThanOrEqual(0);
  return productList(page).row(name).getByRole('cell').nth(discountColumn);
}

test('E2E-16-09 only an Admin opens Discounts; a Moderator is refused, visitors and Customers are redirected',
  { tag: ['@t16', '@chrome-only'] }, async ({ page, browser }) => {
    const discountRequests = (target: Page) => {
      const seen: string[] = [];
      target.on('request', (request) => {
        if (new URL(request.url()).pathname.startsWith('/api/staff/discounts')) seen.push(request.method());
      });
      return seen;
    };

    await test.step('signed-out visitors and Customers are redirected before any discount request', async () => {
      const paths = discountRequests(page);
      await page.goto('/staff/discounts');
      await expect(page).toHaveURL(/\/sign-in(?:\?|$)/);
      await register(page, syntheticCustomer());
      await page.goto('/staff/discounts');
      await expect(page).toHaveURL('/account');
      expect(paths).toEqual([]);
    });

    const admin = await staffContext(browser, 'admin');
    try {
      await test.step('an Admin opens Discounts from the staff home', async () => {
        const paths = discountRequests(admin.page);
        const link = admin.page.getByRole('link', { name: 'Discounts', exact: true });
        await expect(link).toHaveAttribute('href', '/staff/discounts');
        await link.click();
        await expect(admin.page.getByRole('heading', { name: 'Discounts', exact: true })).toBeVisible();
        await expect(admin.page.getByRole('link', { name: 'Categories', exact: true }))
          .toHaveAttribute('href', '/staff/categories');
        // The positive control of the empty request list above.
        await expect.poll(() => paths).toContain('GET');
      });
    } finally { await admin.context.close(); }

    const moderator = await staffContext(browser, 'moderator');
    try {
      await test.step('a Moderator has no link and is refused', async () => {
        await expect(moderator.page.getByRole('link', { name: 'Discounts', exact: true })).toHaveCount(0);
        await moderator.page.goto('/staff/discounts');
        await expect(moderator.page.getByRole('main').getByRole('alert'))
          .toHaveText('You don’t have permission to do that.');
        await expect(moderator.page.getByRole('table')).toHaveCount(0);
        await expect(discountManager(moderator.page).newDiscount).toHaveCount(0);
      });
    } finally { await moderator.context.close(); }
  });

test('E2E-16-10 keyboard creates a Category discount; counts, price, history and reload persist; a Moderator sees it read-only',
  { tag: ['@t16', '@smoke'] }, async ({ page, browser, actors, api }) => {
    // Only what this test adds to the packaged API's log is scanned at the end.
    const logStart = statSync(apiLogPath).size;
    const operator = await signedInAdmin(page);
    const admin = await actors('admin');
    const marker = `DiscountPrivacy${token()}`;
    const category = await createCategory(admin, `${marker} Category`);
    const product = await activeProduct(admin, medicineDraft(category.id, { name: `${marker} Product` }), '9876.53',
      '9987.64');
    const before = (await discountApi(admin).list('ACTIVE')).counts.active;
    const dialog = discountDialog(page);
    const activeDiscount = `Active discount: ${category.name} category −10% → ৳8,888.88`;

    await test.step('create by keyboard, after one empty save', async () => {
      await page.goto('/staff/discounts');
      await expect(discountManager(page).active).toHaveAccessibleName(`Active ${before}`);
      await expect(page.getByText('When product and category discounts overlap, customers get the single biggest saving. Discounts never stack.')).toBeVisible();
      await expect(page.getByText('Changing a discount never reprices orders already placed.')).toBeVisible();
      await tabTo(page, discountManager(page).newDiscount);
      await expectFocusRing(page);
      await page.keyboard.press('Enter');
      await expect(dialog.dialog).toBeVisible();
      await expectLabelledTargets(page);
      const categoryOption = dialog.target.getByRole('option', { name: category.name, exact: true, includeHidden: true });
      await expect(categoryOption).toHaveCount(1);
      await expect(categoryOption).toHaveAttribute('value', category.id);
      await expect(dialog.target).toBeEnabled();

      const mutations: string[] = [];
      page.on('request', (request) => {
        if (request.method() === 'POST' && new URL(request.url()).pathname === '/api/staff/discounts') {
          mutations.push('POST');
        }
      });
      await tabTo(page, dialog.save);
      await page.keyboard.press('Enter');
      await expectLinkedError(dialog.target, 'Choose a category or product.');
      expect(mutations).toEqual([]);

      await chooseWithArrowKeys(page, dialog.target, category.name);
      await tabTo(page, dialog.value);
      await page.keyboard.type('10');
      await expect(dialog.starts).toHaveValue(dhakaToday());
      await expect(dialog.starts).toHaveAttribute('min', dhakaToday());
      await expect(dialog.ends).toHaveAttribute('min', dhakaToday());
      await tabTo(page, dialog.save);
      await expectFocusRing(page);
      await loadDiscountPage(page, undefined, () => page.keyboard.press('Enter'));
      await expect(dialog.dialog).not.toBeVisible();
      await expectUsablePageFocus(page);
      // The positive control of the empty list above.
      expect(mutations.length).toBeGreaterThan(0);
    });

    await test.step('the row, the counts and a reload', async () => {
      const row = await showDiscount(page, category.name);
      for (const text of ['Percentage', '10%', 'No end']) await expect(row).toContainText(text);
      await expect(row).toContainText(/category · 1 products?/);
      await expect(row.getByText('Active', { exact: true })).toBeVisible();
      await expect(discountManager(page).active).toHaveAccessibleName(`Active ${before + 1}`);
      await expectCounts(page, admin);
      await expectLabelledTargets(page);
      await page.reload();
      await showDiscount(page, category.name);
      await expectCounts(page, admin);
    });

    await test.step('the dialog traps focus and returns it to its opener', async () => {
      const opener = discountManager(page).row(category.name).getByRole('button', { name: 'Edit', exact: true });
      await opener.focus();
      await page.keyboard.press('Enter');
      await expect(dialog.dialog).toBeVisible();
      await expect(dialog.dialog).toHaveAccessibleName(/discount/i);
      expect(await dialog.dialog.evaluate((node) => node.matches(':modal') || node.getAttribute('aria-modal') === 'true'))
        .toBe(true);
      expect(await dialog.dialog.evaluate((node) => node.contains(document.activeElement))).toBe(true);
      for (let index = 0; index < 12; index += 1) {
        await page.keyboard.press('Tab');
        expect(await dialog.dialog.evaluate((node) => node.contains(document.activeElement))).toBe(true);
      }
      for (let index = 0; index < 12; index += 1) {
        await page.keyboard.press('Shift+Tab');
        expect(await dialog.dialog.evaluate((node) => node.contains(document.activeElement))).toBe(true);
      }
      await page.keyboard.press('Escape');
      await expect(dialog.dialog).not.toBeVisible();
      await expect(opener).toBeFocused();
      await discountManager(page).newDiscount.focus();
      await page.keyboard.press('Enter');
      await expect(dialog.dialog).toBeVisible();
      await page.keyboard.press('Escape');
      await expect(dialog.dialog).not.toBeVisible();
      await expect(discountManager(page).newDiscount).toBeFocused();
    });

    await test.step('the Product shows the price and the history', async () => {
      await page.goto('/staff/products');
      const list = productList(page);
      await list.search.fill(product.name);
      await list.apply.click();
      await expect(list.row(product.name)).toContainText('Category −10%');
      await openProduct(page, product);
      await expect(productEditor(page).pricing).toContainText(activeDiscount);
      await expect(productEditor(page).history).toContainText('Category discount −10% started');
      await page.reload();
      await expect(productEditor(page).pricing).toContainText('৳8,888.88');
    });

    const moderator = await staffContext(browser, 'moderator');
    try {
      await test.step('a Moderator sees the same discount and history, read-only', async () => {
        const target = moderator.page;
        await target.goto('/staff/products');
        await productList(target).search.fill(product.name);
        await productList(target).apply.click();
        await expect(productList(target).row(product.name)).toContainText('Category −10%');
        await openProduct(target, product);
        const editor = productEditor(target);
        await expect(editor.pricing).toContainText(activeDiscount);
        await expect(editor.pricing.getByText(moderatorNote)).toBeVisible();
        await expect(editor.sellingPrice).toBeDisabled();
        await expect(editor.mrp).toBeDisabled();
        await expect(editor.savePricing).toHaveCount(0);
        await expect(editor.history).toContainText('Category discount −10% started');
        await expect(target.getByRole('link', { name: 'Discounts', exact: true })).toHaveCount(0);
        await target.reload();
        await expect(editor.pricing).toContainText('৳8,888.88');
      });
    } finally { await moderator.context.close(); }

    await test.step('the API log records the responses and keeps names, values and credentials out', async () => {
      const created = (await allDiscounts(admin, 'ACTIVE')).find((item) => item.targetId === category.id)!;
      const changed = await discountApi(admin).update(created, { kind: 'FLAT', value: '4321.87' });
      expect((await publicPrice(api, product.id)).price).toBe('5554.66');
      await discountApi(admin).end(changed);
      await expectDiscountError(await admin.post('/api/staff/discounts',
        discountDraft('PRODUCT', product.id, { kind: 'FLAT', value: '9876.54' })), 409, 'DISCOUNT_EXCEEDS_PRICE');
      const bearer = (await admin.authorization()).Authorization.slice('Bearer '.length);
      const log = readFileSync(apiLogPath).subarray(logStart).toString('utf8');
      expect(log).toContain('HTTP response status=201');
      for (const secret of [marker, '9876.53', '9987.64', '8888.88', '4321.87', '5554.66', '9876.54',
        operator.password, admin.user.password, bearer]) {
        expect(log.includes(secret), 'private fixture value in API log').toBe(false);
      }
    });
  });

test('E2E-16-11 a scheduled Product discount starts today, overlaps a Category discount with one winner, and falls back after edit and End now',
  { tag: ['@t16'] }, async ({ page, actors }) => {
    const operator = await signedInAdmin(page);
    const admin = await actors('admin');
    const { category, product } = await fixture(admin, '1500.00');
    const dialog = discountDialog(page);
    const editRow = async (name: string) => {
      await (await showDiscount(page, name)).getByRole('button', { name: 'Edit', exact: true }).click();
    };
    const assertWinner = async (chip: string, detail: string) => {
      await expect(await discountCell(page, product.name)).toHaveText(chip);
      await openProduct(page, product);
      await expect(productEditor(page).pricing).toContainText(detail);
      await page.reload();
      await expect(productEditor(page).pricing).toContainText(detail);
    };
    const productWins = `Active discount: ${product.name} product −৳1,234.50 → ৳265.50`;

    await test.step('a scope switch forgets the picked Product; a flat discount is scheduled for tomorrow', async () => {
      await page.goto('/staff/discounts');
      await openNew(page, product.name, 'PRODUCT');
      await expect(dialog.target).toHaveValue(product.id);
      await dialog.category.check();
      await expect(dialog.target.locator('option').filter({ hasText: category.name })).toHaveCount(1);
      await expect(dialog.target).toHaveValue('');
      // Back on one Product, the search text is kept but the earlier pick is not.
      await dialog.product.check();
      await expect(dialog.target.locator('option').filter({ hasText: product.name })).toHaveCount(1);
      await expect(dialog.target).toHaveValue('');
      await dialog.target.selectOption({ label: product.name });
      await dialog.type.selectOption({ label: 'Flat amount (৳)' });
      await dialog.value.fill('1234.50');
      await dialog.starts.fill(dhakaTomorrow());
      await dialog.ends.fill(dhakaTomorrow());
      await dialog.save.click();
      await expect(dialog.dialog).not.toBeVisible();
      const row = await showDiscount(page, product.name, 'SCHEDULED');
      await expect(row.getByText('Scheduled', { exact: true })).toBeVisible();
      await expect(row).toContainText('Flat amount');
      await expect(row).toContainText('৳1,234.50');
      await expectCounts(page, admin);
    });

    await test.step('it is moved to start today', async () => {
      await discountManager(page).row(product.name).getByRole('button', { name: 'Edit', exact: true }).click();
      await expect(dialog.starts).toBeEnabled();
      await expect(dialog.target).toHaveCount(0);
      await dialog.starts.fill(dhakaToday());
      await expect(dialog.ends).toHaveAttribute('min', dhakaToday());
      await dialog.ends.fill(dhakaToday());
      await dialog.save.click();
      await expect(dialog.dialog).not.toBeVisible();
      await showDiscount(page, product.name);
      await expectCounts(page, admin);
      const date = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' })
        .format(new Date(`${dhakaToday()}T12:00:00Z`));
      await expect(discountManager(page).row(product.name)).toContainText(date);
    });

    await test.step('once started, its target and start date are fixed', async () => {
      await editRow(product.name);
      await expect(dialog.dialog).toContainText(product.name);
      await expect(dialog.target).toHaveCount(0);
      await expect(dialog.category).toHaveCount(0);
      await expect(dialog.product).toHaveCount(0);
      await expect(dialog.starts).toBeDisabled();
      await expect(dialog.endNow).toBeVisible();
      await expect(dialog.dialog.getByText(/preview|already have a bigger|loses to/i)).toHaveCount(0);
      await dialog.cancel.click();
      await assertWinner('Product −৳1,234.50', productWins);
    });

    const created = await discountApi(admin).create(
      discountDraft('CATEGORY', category.id, { value: '87' }));

    await test.step('the bigger Category discount wins alone, until an edit makes it smaller', async () => {
      await assertWinner('Category −87%', `Active discount: ${category.name} category −87% → ৳195.00`);
      await page.goto('/staff/discounts');
      await editRow(category.name);
      await dialog.value.fill('10');
      await loadDiscountPage(page, undefined, () => dialog.save.click());
      await expect(dialog.dialog).not.toBeVisible();
      await expectUsablePageFocus(page);
      await expect(await showDiscount(page, category.name)).toContainText('10%');
      await assertWinner('Product −৳1,234.50', productWins);
    });

    await test.step('End now on the Product discount falls back to the Category discount', async () => {
      await page.goto('/staff/discounts');
      await editRow(product.name);
      await dialog.endNow.click();
      await loadDiscountPage(page, undefined, () => dialog.confirm.click());
      await expect(dialog.dialog).not.toBeVisible();
      await showDiscount(page, product.name, 'ENDED');
      await assertWinner('Category −10%', `Active discount: ${category.name} category −10% → ৳1,350.00`);
    });

    await test.step('End now asks first, sends once and leaves the selling price', async () => {
      await page.goto('/staff/discounts');
      const before = (await discountApi(admin).list('ACTIVE')).counts.active;
      await editRow(category.name);
      const rawEndRequests: Request[] = [];
      const observeEnd = (request: Request) => {
        if (new URL(request.url()).pathname === `/api/staff/discounts/${created.id}/end`) rawEndRequests.push(request);
      };
      page.on('request', observeEnd);
      const endRequests = await interceptApiOperations(page, `${apiUrl}/api/staff/discounts/${created.id}/end`, 'POST',
        [200]);
      await dialog.endNow.click();
      await expect(dialog.dialog.getByText('End this discount now? Prices go back to the next best discount or the selling price.')).toBeVisible();
      expect(rawEndRequests).toHaveLength(0);
      await dialog.cancel.click();
      await expect(dialog.confirm).toHaveCount(0);
      expect(rawEndRequests).toHaveLength(0);
      expect((await getProduct(admin, product.id)).effectivePrice).toBe('1350.00');
      await dialog.endNow.click();
      await loadDiscountPage(page, undefined, () => dialog.confirm.click());
      await expect(dialog.dialog).not.toBeVisible();
      await expectUsablePageFocus(page);
      await endRequests.first;
      endRequests.check(1);
      expect(rawEndRequests).toHaveLength(endRequests.attempts.length);
      expect(rawEndRequests.every((request) => request.method() === 'POST')).toBe(true);
      page.off('request', observeEnd);
      await endRequests.stop();
      const row = await showDiscount(page, category.name, 'ENDED');
      await expect(row.getByText('Ended', { exact: true })).toBeVisible();
      await expect(row.getByRole('button', { name: 'Edit', exact: true })).toHaveCount(0);
      await expect(discountManager(page).active).toHaveAccessibleName(`Active ${before - 1}`);
      await expectCounts(page, admin);
      await page.reload();
      await showDiscount(page, category.name, 'ENDED');
      await expect(await discountCell(page, product.name)).toHaveText('—');
      await expect(productList(page).row(product.name)).not.toContainText('Category −');
      await openProduct(page, product);
      await expect(productEditor(page).pricing).not.toContainText('Active discount:');
      await expect(productEditor(page).history).toContainText(`Category discount −10% ended by ${operator.username}`);
      expect(await getProduct(admin, product.id)).toMatchObject({ sellingPrice: '1500.00', effectivePrice: '1500.00' });
    });
  });

test('E2E-16-12 lost update and End responses replay the same body without another version',
  { tag: ['@t16', '@chrome-only'] }, async ({ page, actors }) => {
    await signedInAdmin(page);
    const admin = await actors('admin');
    const category = await createCategory(admin);
    const created = await discountApi(admin).create(discountDraft('CATEGORY', category.id));
    await page.goto('/staff/discounts');
    await (await showDiscount(page, category.name)).getByRole('button', { name: 'Edit', exact: true }).click();
    const dialog = discountDialog(page);
    await dialog.value.fill('20');
    const updates = await interceptApiOperations(page, `${apiUrl}/api/staff/discounts/${created.id}`, 'PUT', [200, 200],
      'lose-first');
    await dialog.save.click();
    await expect(dialog.dialog.getByRole('alert')).toBeVisible();
    await expect(dialog.value).toHaveValue('20');
    await loadDiscountPage(page, undefined, () => dialog.save.click());
    await expect(dialog.dialog).not.toBeVisible();
    updates.check(2);
    expect(updates.terminals[1].body).toEqual(updates.terminals[0].body);
    await updates.stop();
    expect((await allDiscounts(admin, 'ACTIVE')).find((item) => item.id === created.id))
      .toMatchObject({ value: '20', version: 1 });

    await (await showDiscount(page, category.name)).getByRole('button', { name: 'Edit', exact: true }).click();
    await dialog.endNow.click();
    const endings = await interceptApiOperations(page, `${apiUrl}/api/staff/discounts/${created.id}/end`, 'POST',
      [200, 200], 'lose-first');
    await dialog.confirm.click();
    await expect(dialog.dialog.getByRole('alert')).toBeVisible();
    // A retry can retain the confirmation or return to End now; either must require explicit confirmation.
    if (!await dialog.confirm.isVisible()) await dialog.endNow.click();
    await dialog.confirm.click();
    await expect(dialog.dialog).not.toBeVisible();
    endings.check(2);
    expect(endings.terminals[1].body).toEqual(endings.terminals[0].body);
    await endings.stop();
    expect((await allDiscounts(admin, 'ENDED')).find((item) => item.id === created.id))
      .toMatchObject({ value: '20', version: 2, status: 'ENDED' });
  });

test('E2E-16-12 a pending Save and a pending End each send one request',
  { tag: ['@t16', '@chrome-only'] }, async ({ page, actors }) => {
    await signedInAdmin(page);
    const admin = await actors('admin');
    const category = await createCategory(admin);
    await page.goto('/staff/discounts');
    const dialog = await openNew(page, category.name);
    await dialog.value.fill('10');

    await test.step('Save', async () => {
      const pending = await interceptApiOperations(page, `${apiUrl}/api/staff/discounts`, 'POST', [201], 'hold');
      await dialog.save.focus();
      await page.keyboard.press('Enter');
      const { route: delayed, response } = await pending.first;
      pending.check(1);
      const attemptsBeforeRepeat = pending.attempts.length;
      await expect(dialog.save).toBeDisabled();
      await page.keyboard.press('Enter');
      await afterBrowserPaint(page);
      expect(pending.attempts).toHaveLength(attemptsBeforeRepeat);
      await loadDiscountPage(page, undefined, () => delayed.fulfill({ response }));
      await expect(dialog.dialog).not.toBeVisible();
      expect(pending.attempts).toHaveLength(attemptsBeforeRepeat);
      pending.check(1);
      await pending.stop();
    });

    await test.step('End', async () => {
      const created = (await allDiscounts(admin, 'ACTIVE')).find((item) => item.targetId === category.id)!;
      await (await showDiscount(page, category.name)).getByRole('button', { name: 'Edit', exact: true }).click();
      await dialog.endNow.click();
      const pending = await interceptApiOperations(page, `${apiUrl}/api/staff/discounts/${created.id}/end`, 'POST',
        [200], 'hold');
      await dialog.confirm.focus();
      await page.keyboard.press('Enter');
      const { route: delayed, response } = await pending.first;
      pending.check(1);
      const attemptsBeforeRepeat = pending.attempts.length;
      await expect(dialog.confirm).toBeDisabled();
      await page.keyboard.press('Enter');
      await page.keyboard.press('Enter');
      await afterBrowserPaint(page);
      expect(pending.attempts).toHaveLength(attemptsBeforeRepeat);
      expect(pending.terminals[0].body).toMatchObject({ version: created.version });
      await delayed.fulfill({ response });
      await expect(dialog.dialog).not.toBeVisible();
      expect(pending.attempts).toHaveLength(attemptsBeforeRepeat);
      pending.check(1);
      await pending.stop();
      expect((await allDiscounts(admin, 'ENDED')).find((item) => item.id === created.id))
        .toMatchObject({ status: 'ENDED', version: created.version + 1, value: '10' });
    });
  });

test('E2E-16-10 list and dialog fit 375 px, a short keyboard-open viewport and 1280 px',
  { tag: ['@t16'] }, async ({ page, actors }) => {
    await page.setViewportSize({ width: 375, height: 800 });
    await signedInAdmin(page);
    const admin = await actors('admin');
    const category = await createCategory(admin, `Long ${token()} ${'x'.repeat(60)}`);
    await discountApi(admin).create(discountDraft('CATEGORY', category.id));
    const noPageScroll = async () => expect(await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBe(0);

    for (const width of [375, 1280]) {
      await test.step(`${width} px`, async () => {
        await page.setViewportSize({ width, height: 800 });
        await page.goto('/staff/discounts');
        await showDiscount(page, category.name);
        await expectLabelledTargets(page);
        await noPageScroll();
        if (width === 375) {
          const container = page.locator('.catalog-table-scroll');
          expect(await container.evaluate((node) => node.scrollWidth > node.clientWidth)).toBe(true);
          const edit = discountManager(page).row(category.name).getByRole('button', { name: 'Edit', exact: true });
          // Scroll the padded cell so Chromium rounding cannot clip the interactive target.
          await discountManager(page).row(category.name).locator('td').last().scrollIntoViewIfNeeded();
          await expect(edit).toBeInViewport({ ratio: 1 });
        }
        await discountManager(page).row(category.name).getByRole('button', { name: 'Edit', exact: true }).click();
        await expect(discountDialog(page).dialog).toBeVisible();
        await expectLabelledTargets(page);
        await noPageScroll();
        if (width === 375) {
          // A short viewport represents the space left while a mobile keyboard is open.
          await page.setViewportSize({ width: 375, height: 400 });
          const dialog = discountDialog(page);
          await tabTo(page, dialog.value);
          await expect(dialog.value).toBeInViewport({ ratio: 1 });
          await page.keyboard.press('ControlOrMeta+A');
          await page.keyboard.type('20');
          await tabTo(page, dialog.ends);
          await expect(dialog.ends).toBeInViewport({ ratio: 1 });
          await tabTo(page, dialog.save);
          await expect(dialog.save).toBeInViewport({ ratio: 1 });
          await expectFocusRing(page);
          await noPageScroll();
          await loadDiscountPage(page, undefined, () => page.keyboard.press('Enter'));
          await expect(dialog.dialog).not.toBeVisible();
          await expectUsablePageFocus(page);
          const row = await showDiscount(page, category.name);
          await expect(row).toContainText('20%');
          const edit = row.getByRole('button', { name: 'Edit', exact: true });
          await edit.focus();
          await page.keyboard.press('Enter');
          await expect(dialog.dialog).toBeVisible();
          await page.keyboard.press('Escape');
          await expect(dialog.dialog).not.toBeVisible();
          await expect(edit).toBeFocused();
        } else {
          await discountDialog(page).cancel.click();
        }
      });
    }
  });
