import { readFileSync, statSync } from 'node:fs';
import type { Browser, Locator, Page, Request } from '@playwright/test';
import { holdNext, recordPage, storedText } from './accountRecoverySupport';
import { ApiSession, apiSuperAdmin, changeRole, findUser, readUserRoles } from './apiSession';
import { expect, staffContext, tabTo, token } from './catalogSupport';
import { expectTargets, horizontalOverflow, test, watchStorageWrites } from './cartSupport';
import { orderIdOf, secretForms, stubClipboard, tablesContaining } from './checkoutSupport';
import {
  expectGuestResponse, formatMobile, guestOrderRoutes, guestOrdersApi, guestOrdersCopy, guestOrdersLink,
  guestOrdersPageSize, guestOrdersUi, guestSearchResponseWhere, isGuestSearchRequest, placeAccountOrder,
  placeGuestOrder, seedGuestOrdersProduct, staffDetailVersion,
} from './guestOrdersSupport';
import {
  commandAs, expectGuestAccess, expectRegenerationError, expectRegenerationResponse, guestLookupStatus,
  guestPasswordApi, guestPasswordUi, isRegenerateRequest, placeRegenerationOrder, regenerateBody, regenerateInPage,
  regenerateResponseWhere, regenerationAudit, syntheticNote, type GuestPasswordUi, type RegenerationMethod,
  type RegenerationOrder, type RegenerationOutcome,
} from './guestPasswordSupport';
import {
  accessCookie, browserStoreText, credentialVersion, expectAccessNotice, expectRefusedTrack, expectTracked,
  expectTrackedView, guestTrackingCopy, guestTrackingRoutes, isCurrentRequest, trackingApi, trackingResponseWhere,
  trackingUi, trackOrder,
} from './guestTrackingSupport';
import { notificationRowCounts } from './notificationStatus';
import { expectSame, holdsAny } from './orderHistorySupport';
import { accentColour, encodedForms, syntheticMobile, urlScanText } from './profileSupport';
import {
  acceptedSnapshot, expectStaffDetailResponse, isStaffDetailRequest, openStaffDetail, orderVersion,
  staffDetailResponseWhere, staffDetailUi, staffOrderRoutes, staffOrdersApi, storedOrderOf,
} from './staffOrdersSupport';
import { completeLogLines, hasStatusLog, taka } from './storefrontSupport';
import { registerThroughApi, signIn, signInStaff, signedInModerator } from './support';
import { apiLogPath, apiUrl, frontendUrl, grantRole } from './testApi';

/**
 * Staff guest Order search and guest password regeneration against the real API, PostgreSQL and the built Next server.
 * The guest list is global, so exact sets are asserted only under a fresh mobile or Tracking Number. No Tracking
 * Number, mobile, password, note or recipient is written to a title or message.
 */
const expiredStatus = 'Your session has expired. Please sign in again.';
const widths = [375, 1280] as const;

/** The computed outline colour of a focused control. */
function outlineColour(locator: Locator): Promise<string> {
  return locator.evaluate((element) => getComputedStyle(element).outlineColor);
}

async function expectNoOverflow(page: Page, what: string): Promise<void> {
  expect(await horizontalOverflow(page), `${what} has no horizontal overflow`).toBe(0);
}

/** Records the page's answered staff detail reads and command answers, in order, plus markers the test adds. */
function recordSequence(page: Page): string[] {
  const events: string[] = [];
  page.on('response', (response) => {
    if (response.status() === 401) return;
    const url = new URL(response.url());
    const method = response.request().method();
    if (isStaffDetailRequest(url, method)) events.push('detail');
    else if (isRegenerateRequest(url, method)) events.push('command');
  });
  return events;
}

/** The number of `detail` events after the last `marker` in `events`. */
function detailsAfter(events: string[], marker: string): number {
  return events.slice(events.lastIndexOf(marker) + 1).filter((event) => event === 'detail').length;
}

/** Closes the dialog with **Done** and returns the reloaded detail (checked), which only **Done** may trigger. */
async function closeWithDone(page: Page, order: RegenerationOrder, events: string[]) {
  const ui = guestPasswordUi(page);
  const reloaded = staffDetailResponseWhere(page);
  events.push('done');
  await ui.done.click();
  const detail = await expectStaffDetailResponse(await reloaded, storedOrderOf(order.trackingNumber), { id: order.orderId });
  await expect(ui.dialog, 'the dialog is closed after Done').toBeHidden();
  return detail;
}

/** Opens the dialog when it is closed and fills the three fields; presses nothing. */
async function fillDialog(page: Page, input: {
  methods: RegenerationMethod[]; outcome: RegenerationOutcome; note: string;
}): Promise<void> {
  const ui = guestPasswordUi(page);
  if (!await ui.dialog.isVisible()) {
    await ui.regenerate.click();
    await expect(ui.dialog).toBeVisible();
  }
  for (const name of input.methods) await ui.method(name).check();
  await ui.note.fill(input.note);
  await ui.outcome(input.outcome).check();
}

/** A Customer or DeliveryPerson in a fresh context: signed in, then sent away from both staff guest pages. */
async function expectTurnedAway(browser: Browser, user: { username: string; password: string }, orderId: string,
  what: string): Promise<void> {
  const context = await browser.newContext({ baseURL: frontendUrl });
  try {
    const page = await context.newPage();
    const staffCalls: string[] = [];
    page.on('request', (request) => {
      if (new URL(request.url()).pathname.startsWith('/api/staff/')) staffCalls.push(request.method());
    });
    await signIn(page, user.username, user.password);
    await expect(page, `${what}: signed in`).not.toHaveURL(/\/sign-in(?:\?|$)/);
    await page.goto(guestOrderRoutes.page);
    await expect(page, `${what}: sent to the account page`).toHaveURL('/account');
    await expect(guestOrdersUi(page).table, `${what}: no list`).toHaveCount(0);
    await expect(guestOrdersLink(page), `${what}: no Guest orders link`).toHaveCount(0);
    await page.goto(staffOrderRoutes.detailPage(orderId));
    await expect(page, `${what}: sent to the account page from the Order`).toHaveURL('/account');
    await expect(guestPasswordUi(page).sectionHeading, `${what}: no Guest password section`).toHaveCount(0);
    await expect(guestPasswordUi(page).regenerate, `${what}: no Regenerate password control`).toHaveCount(0);
    expect(staffCalls, `${what}: no staff request`).toEqual([]);
  } finally {
    await context.close();
  }
}

/** The modal dialog keeps focus: after each of `presses` Tab and Shift+Tab presses focus is inside the dialog. */
async function expectFocusTrapped(page: Page, dialog: Locator, presses = 8): Promise<void> {
  for (const key of ['Tab', 'Shift+Tab']) {
    for (let index = 0; index < presses; index += 1) {
      await page.keyboard.press(key);
      const where = await dialog.evaluate((element) => element.contains(document.activeElement));
      expect(where, `focus stays in the dialog after ${key}`).toBe(true);
    }
  }
}

/** Whether the focused element is inside `dialog`. */
function focusInside(dialog: Locator): Promise<boolean> {
  return dialog.evaluate((element) => element.contains(document.activeElement));
}

/** Whether `control` names an element through `aria-describedby` whose text holds `message`. */
function describedBy(control: Locator, message: string): Promise<boolean> {
  return control.evaluate((element, text) => (element.getAttribute('aria-describedby') ?? '').split(/\s+/)
    .filter(Boolean).some((id) => (document.getElementById(id)?.textContent ?? '').includes(text)), message);
}

/** Whether the dialog lies entirely inside the viewport, so it fits without a page-level scroll. */
async function dialogFits(page: Page, dialog: Locator): Promise<boolean> {
  const box = await dialog.boundingBox();
  const viewport = page.viewportSize();
  return box !== null && viewport !== null && box.x >= 0 && box.x + box.width <= viewport.width;
}

/** Opens the dialog from the section and waits for it. */
async function openDialog(ui: GuestPasswordUi): Promise<void> {
  await ui.regenerate.click();
  await expect(ui.dialog).toBeVisible();
}

test('E2E-44-01 staff find a guest Order by mobile or Tracking Number, never an account Order, and open its detail', {
  tag: ['@t44', '@smoke', '@security', '@cross-25-44', '@cross-34-44'],
}, async ({ page, actors, api, playwright }) => {
  test.setTimeout(300_000);
  const logOffset = statSync(apiLogPath).size;
  const recorded = recordPage(page);
  const admin = await actors('admin');
  const p = await seedGuestOrdersProduct(admin);
  const [mobile, other] = [syntheticMobile(), syntheticMobile()];
  const k = await registerThroughApi(api);
  const guest = await placeGuestOrder(playwright, p, mobile);
  const g1 = guest.trackingNumber;
  const g2 = (await placeGuestOrder(playwright, p, mobile)).trackingNumber;
  const a = await placeAccountOrder(api, k, p, mobile);
  const g3 = (await placeGuestOrder(playwright, p, other)).trackingNumber;
  const g1Id = orderIdOf(g1);
  const stored = storedOrderOf(g1);
  const credentials = [...secretForms(guest.password), '$argon2id'];
  const m = await signedInModerator(page);
  const session = await ApiSession.signIn(m);
  const ui = guestOrdersUi(page);
  const detail = staffDetailUi(page);
  const profileLinks = 'a[href^="/admin"], a[href^="/account"]';
  const titles: string[] = [];
  const stores: string[] = [];
  const keep = async () => { titles.push(await page.title()); stores.push(await storedText(page)); };
  let signOutId = '';
  try {
    const g2Id = orderIdOf(g2);
    await test.step('given: G2 is confirmed through the staff API', async () => {
      const version = await staffDetailVersion(session, g2Id);
      const confirmed = await staffOrdersApi(session).confirm(g2Id, version);
      const body = await expectStaffDetailResponse(confirmed, storedOrderOf(g2), { id: g2Id });
      expect(body.status, 'G2 is Confirmed').toBe('CONFIRMED');
    });

    await test.step('from /staff, Guest orders opens the unfiltered page: G3 first, no A, the two notes', async () => {
      await expect(guestOrdersLink(page), '/staff shows Guest orders').toBeVisible();
      const shown = await ui.load(() => guestOrdersLink(page).click());
      await expect(page).toHaveURL(guestOrderRoutes.page);
      await expect(ui.heading).toBeVisible();
      await expect(ui.notProof).toBeVisible();
      await expect(ui.noAccountOrders).toBeVisible();
      expect(shown.items[0].trackingNumber === g3, 'the API lists G3 first (newest)').toBe(true);
      await expect(ui.rows.first(), 'G3 is the first row').toContainText(g3);
      await expect(ui.rowLink(a), 'the account Order is never listed').toHaveCount(0);
      await keep();
    });

    await test.step('the mobile in +880 form lists exactly G2 then G1, equal to the API answer, with no credential', async () => {
      const shown = await ui.filterBy({ mobile: formatMobile(mobile) });
      const apiView = await expectGuestResponse(await guestOrdersApi(session).search({ mobile }), { page: 0, mobile });
      expect(shown.items.map((item) => item.trackingNumber), 'the UI page is the API page')
        .toEqual(apiView.items.map((item) => item.trackingNumber));
      expect(shown.items.map((item) => item.trackingNumber), 'newest first: G2, G1').toEqual([g2, g1]);
      await expect(ui.range).toHaveText(guestOrdersCopy.showing(1, 2, 2));
      await expect(ui.rowLink(a)).toHaveCount(0);
      for (const [trackingNumber, status] of [[g2, 'CONFIRMED'], [g1, 'PLACED']] as const) {
        const order = storedOrderOf(trackingNumber);
        await expect(ui.recipientCell(trackingNumber)).toContainText(order.recipientName);
        await expect(ui.mobileCell(trackingNumber)).toContainText(formatMobile(mobile));
        await expect(ui.statusCell(trackingNumber)).toHaveText(guestOrdersCopy.status[status]);
        await expect(ui.totalCell(trackingNumber)).toContainText(taka(order.originalTotal));
      }
      await expect(ui.main.locator(profileLinks), 'no link to a profile or history').toHaveCount(0);
      expect(holdsAny(await page.locator('body').innerText(), credentials), 'no password or verifier on the list').toBe(false);
      await keep();
    });

    await test.step('G1\'s Tracking Number in lower case alone lists exactly G1', async () => {
      const shown = await ui.filterBy({ trackingNumber: g1.toLowerCase() });
      expect(shown.items.map((item) => item.trackingNumber), 'only G1').toEqual([g1]);
      await expect(ui.rows).toHaveCount(1);
      await expect(ui.range).toHaveText(guestOrdersCopy.showing(1, 1, 1));
      await keep();
    });

    await test.step('the mobile with G3\'s Tracking Number shows the empty message', async () => {
      const shown = await ui.filterBy({ mobile, trackingNumber: g3 });
      expect(shown.items, 'no Order has both').toEqual([]);
      expect(shown.totalItems, 'totalItems').toBe(0);
      await expect(ui.empty).toBeVisible();
      await expect(ui.table.locator('tbody tr')).toHaveCount(0);
    });

    await test.step('Clear empties inputs and errors and shows the unfiltered page 1 with G3 first', async () => {
      const shown = await ui.clearFilters();
      expect(shown.page, 'page 0').toBe(0);
      await expect(ui.mobile).toHaveValue('');
      await expect(ui.tracking).toHaveValue('');
      await expect(ui.mobileError).toHaveCount(0);
      await expect(ui.trackingError).toHaveCount(0);
      await expect(ui.empty).toHaveCount(0);
      expect(shown.items[0].trackingNumber === g3, 'G3 is first again').toBe(true);
      await expect(ui.rows.first()).toContainText(g3);
    });

    await test.step('the Tracking Number opens /staff/orders/{id} with the stored lines, totals and delivery', async () => {
      await ui.filterBy({ mobile });
      const opened = staffDetailResponseWhere(page);
      await ui.rowLink(g1).click();
      await expect(page).toHaveURL(staffOrderRoutes.detailPage(g1Id));
      await expectStaffDetailResponse(await opened, stored, { id: g1Id });
      await expect(detail.trackingHeading(g1)).toBeVisible();
      await expect(detail.guestChip, 'the type is Guest').toBeVisible();
      for (const line of stored.lines) {
        const row = detail.line(line.name);
        await expect(row, 'the stored line').toBeVisible();
        for (const value of [line.saleUnit, String(line.quantity), taka(line.unitPrice), taka(line.lineTotal)]) {
          await expect(row).toContainText(value);
        }
      }
      await expect(detail.main, 'the stored Total').toContainText(taka(stored.originalTotal));
      await detail.open(detail.deliveryDetails);
      for (const value of [stored.recipientName, stored.mobile, stored.addressLine, stored.city]) {
        await expect(detail.deliveryDetails).toContainText(value);
      }
    });

    await test.step('the detail shows no password, verifier or profile link; a reload keeps the content', async () => {
      for (const disclosure of [detail.payment, detail.history]) await detail.open(disclosure);
      expect(holdsAny(await page.locator('body').innerText(), credentials), 'no password or verifier on the detail').toBe(false);
      await expect(detail.main.locator(profileLinks), 'no link to a profile or history').toHaveCount(0);
      const reread = staffDetailResponseWhere(page);
      await page.reload();
      await expectStaffDetailResponse(await reread, stored, { id: g1Id });
      await expect(detail.trackingHeading(g1)).toBeVisible();
      await detail.open(detail.deliveryDetails);
      await expect(detail.deliveryDetails).toContainText(stored.recipientName);
      await expect(detail.main).toContainText(taka(stored.originalTotal));
    });

    await test.step('filter by both, reload to an unfiltered page 1 and sign out', async () => {
      await ui.load(() => page.goto(guestOrderRoutes.page));
      await ui.filterBy({ mobile, trackingNumber: g1 });
      await keep();
      expect(new URL(page.url()).search, 'the page URL holds no query').toBe('');
      const reloadAnswer = guestSearchResponseWhere(page);
      const reloaded = await ui.reload();
      const reloadBody = JSON.parse((await reloadAnswer).request().postData() ?? '{}') as Record<string, unknown>;
      expect(reloaded.page, 'the reload shows page 0').toBe(0);
      expect('mobile' in reloadBody || 'trackingNumber' in reloadBody, 'the reload sends no filter').toBe(false);
      expect(reloadBody.page ?? 0, 'the reload asks for page 0').toBe(0);
      await expect(ui.mobile, 'empty inputs after a reload').toHaveValue('');
      await expect(ui.tracking).toHaveValue('');
      await keep();
      const signedOut = page.waitForResponse((answer) => new URL(answer.url()).pathname === '/api/auth/logout');
      await page.getByRole('button', { name: 'Sign out', exact: true }).click();
      signOutId = (await signedOut).headers()['x-request-id'] ?? '';
      expect(signOutId, 'the sign-out carried an X-Request-ID').not.toBe('');
      await keep();
    });
  } finally {
    await session.dispose();
  }

  await recorded.settled();
  const secrets = [mobile, formatMobile(mobile), `+88${mobile}`, `88${mobile}`, g1].flatMap(encodedForms);
  const searches = recorded.calls.filter((call) => call.path === guestOrderRoutes.search);

  await test.step('no mobile or Tracking Number in URLs, titles, storage or console', async () => {
    expect(searches.length, 'positive control: search calls were recorded').toBeGreaterThan(0);
    expect(titles.length, 'positive control: titles were read').toBeGreaterThan(0);
    const urls = [...recorded.urls.map(urlScanText),
      ...recorded.calls.map((call) => urlScanText(`${apiUrl}${call.path}${call.query}`))].join('\n');
    for (const [what, text] of Object.entries({
      URLs: urls, titles: titles.join('\n'), storage: stores.join('\n'), console: recorded.console.join('\n'),
    })) {
      expect(holdsAny(text, secrets), `no private value in ${what}`).toBe(false);
    }
  });

  await test.step('the API log after the offset holds the sign-out status line and neither value', async () => {
    let slice = '';
    await expect.poll(() => {
      const log = readFileSync(apiLogPath);
      slice = completeLogLines(log.subarray(logOffset).toString('utf8'));
      return hasStatusLog(log.toString('utf8'), signOutId, 204);
    }, { message: 'the API log has the sign-out\'s correlated status line', timeout: 10_000 }).toBe(true);
    expect(hasStatusLog(slice, signOutId, 204), 'positive control: the slice holds the sign-out status line').toBe(true);
    expect(holdsAny(slice, secrets), 'the log holds neither the mobile nor the Tracking Number').toBe(false);
  });
});

test('E2E-44-21 the guest search works by keyboard at phone and wide width and the pager keeps focus', {
  tag: ['@t44', '@a11y', '@compat'],
}, async ({ page, actors, playwright }) => {
  test.setTimeout(420_000);
  const orderCount = guestOrdersPageSize + 1;
  const admin = await actors('admin');
  const p = await seedGuestOrdersProduct(admin);
  const mobile = syntheticMobile();
  const placed: string[] = [];
  for (let index = 0; index < orderCount; index += 1) {
    placed.push((await placeGuestOrder(playwright, p, mobile)).trackingNumber);
  }
  const newest = placed[placed.length - 1];
  const oldest = placed[0];
  const ui = guestOrdersUi(page);

  await page.setViewportSize({ width: 375, height: 812 });
  await signedInModerator(page);
  const accent = await accentColour(page);

  await test.step('375 px keyboard: Tab to Guest orders and press Enter; the table is labelled', async () => {
    await tabTo(page, guestOrdersLink(page));
    expect(await outlineColour(guestOrdersLink(page)), 'amber focus ring on Guest orders').toBe(accent);
    await ui.load(() => page.keyboard.press('Enter'));
    await expect(page).toHaveURL(guestOrderRoutes.page);
    await expect(ui.heading).toBeVisible();
    await expect(ui.caption, 'the table has a caption').toHaveCount(1);
    await expect(ui.caption).not.toHaveText('');
    await expect(ui.columnHeaders).toHaveText([...guestOrdersCopy.columns]);
    await expect(ui.mobile, 'the mobile input has its label').toBeVisible();
    await expect(ui.tracking, 'the Tracking Number input has its label').toBeVisible();
  });

  await test.step('375 px keyboard: type a mobile, press Enter in the field or Filter; the count is announced', async () => {
    await ui.heading.evaluate((element) => {
      element.setAttribute('tabindex', '-1');
      element.focus();
    });
    await tabTo(page, ui.mobile);
    expect(await outlineColour(ui.mobile), 'amber focus ring on the mobile input').toBe(accent);
    await page.keyboard.type(mobile);
    await tabTo(page, ui.tracking);
    expect(await outlineColour(ui.tracking), 'amber focus ring on the Tracking Number input').toBe(accent);
    await tabTo(page, ui.filter);
    expect(await outlineColour(ui.filter), 'amber focus ring on Filter').toBe(accent);
    const first = await ui.load(() => page.keyboard.press('Enter'));
    expect(first.totalItems, 'the whole filtered set').toBe(orderCount);
    expect(first.items.length, 'a full first page').toBe(guestOrdersPageSize);
    await expect(ui.liveCount.first(), 'the count is in an aria-live region').toContainText(`of ${orderCount}`);
    await expect(ui.rowLink(newest)).toHaveAccessibleName(newest);
    await expect(ui.statusCell(newest), 'status is text, not colour alone').toHaveText(guestOrdersCopy.status.PLACED);
  });

  await test.step('375 px keyboard: Next to the second page and Previous back; focus stays on the pager', async () => {
    await tabTo(page, ui.next);
    expect(await outlineColour(ui.next), 'amber focus ring on Next').toBe(accent);
    const second = await ui.load(() => page.keyboard.press('Enter'));
    expect(second.items.map((item) => item.trackingNumber), 'the oldest Order is alone on page two').toEqual([oldest]);
    await expect.poll(ui.pagerFocused, 'focus stays on the pager').toBe(true);
    await tabTo(page, ui.previous);
    await ui.load(() => page.keyboard.press('Enter'));
    await expect(ui.rowLink(newest)).toBeVisible();
    await expect.poll(ui.pagerFocused, 'focus stays on the pager').toBe(true);
  });

  await test.step('375 px keyboard: Clear resets the inputs; a row link takes the keyboard to the Order', async () => {
    await tabTo(page, ui.clear);
    expect(await outlineColour(ui.clear), 'amber focus ring on Clear').toBe(accent);
    await ui.load(() => page.keyboard.press('Enter'));
    await expect(ui.mobile).toHaveValue('');
    await ui.filterBy({ mobile });
    await tabTo(page, ui.rowLink(newest));
    expect(await outlineColour(ui.rowLink(newest)), 'amber focus ring on the row link').toBe(accent);
    await page.keyboard.press('Enter');
    await expect(page).toHaveURL(/\/staff\/orders\/[0-9a-f-]{36}$/);
  });

  for (const width of widths) {
    await test.step(`${width} px: targets and overflow for the list, a filtered list, the empty state, an error and a failed load`, async () => {
      await page.setViewportSize({ width, height: 900 });
      await page.goto('/staff');
      await expectTargets([guestOrdersLink(page)]);
      await ui.load(() => guestOrdersLink(page).click());
      await expectTargets([ui.mobile, ui.tracking, ui.filter, ui.clear]);
      await expectNoOverflow(page, `the unfiltered list at ${width} px`);
      await expect(ui.notProof).toBeVisible();
      await expect(ui.noAccountOrders).toBeVisible();

      await ui.filterBy({ mobile });
      await expect(ui.rowLink(newest)).toBeVisible();
      await expectTargets([ui.rowLink(newest), ui.next]);
      await expectNoOverflow(page, `a full filtered page at ${width} px`);
      const wrapper = ui.table.locator('xpath=..');
      const overflowX = await wrapper.evaluate((element) => getComputedStyle(element).overflowX);
      expect(['auto', 'scroll'], 'a wide table scrolls inside its wrapper, not the page').toContain(overflowX);

      await ui.filterBy({ mobile: syntheticMobile() });
      await expect(ui.empty).toBeVisible();
      await expectNoOverflow(page, `the empty state at ${width} px`);

      await ui.mobile.fill('0171');
      await ui.filter.click();
      await expect(ui.mobileError).toBeVisible();
      await expect(ui.mobile).toHaveAttribute('aria-describedby', /\S/);
      await expectTargets([ui.mobile, ui.filter]);
      await expectNoOverflow(page, `the inline error at ${width} px`);

      const release = await holdNext(page, isGuestSearchRequest);
      const requested = page.waitForRequest((request) => isGuestSearchRequest(new URL(request.url()), request.method()));
      await page.goto(guestOrderRoutes.page);
      await requested;
      release(true);
      await expect(ui.alert, 'the failure is announced by role="alert"').toBeVisible();
      await expectTargets([ui.tryAgain]);
      await expectNoOverflow(page, `the failure state at ${width} px`);
      await page.unrouteAll({ behavior: 'ignoreErrors' });
    });
  }
});

test('E2E-45-01 a Moderator verifies the caller, regenerates the guest password once, and the old password and open access stop working', {
  tag: ['@t45', '@smoke', '@security', '@recovery', '@cross-25-45', '@cross-30-45', '@cross-34-45'],
}, async ({ browser, actors, playwright }) => {
  test.setTimeout(300_000);
  const admin = await actors('admin');
  const product = await seedGuestOrdersProduct(admin);
  const mobile = syntheticMobile();
  const g = await placeRegenerationOrder(playwright, product, mobile);
  const sibling = await placeRegenerationOrder(playwright, product, mobile);
  const stored = storedOrderOf(g.trackingNumber);
  const siblingStored = storedOrderOf(sibling.trackingNumber);
  const orderBefore = { version: orderVersion(g.trackingNumber), notifications: notificationRowCounts(g.trackingNumber) };
  const accepted = acceptedSnapshot([g.trackingNumber, sibling.trackingNumber]);
  const guestContext = await browser.newContext({ baseURL: frontendUrl });
  const otherContext = await browser.newContext({ baseURL: frontendUrl });
  const staff = await staffContext(browser, 'moderator');
  try {
    const guest = await guestContext.newPage();
    const other = await otherContext.newPage();
    let cookie = '';

    await test.step('a guest opens the Order with its password; another guest opens the sibling Order', async () => {
      await guest.goto(guestTrackingRoutes.formPage);
      await expectTracked(await trackOrder(guest, g.trackingNumber, g.password), stored, g.placedAt);
      cookie = (await accessCookie(guestContext))?.value ?? '';
      expect(cookie.length > 0, 'the guest holds an access cookie').toBe(true);
      const read = await trackingApi(guestContext.request).current();
      expect(read.status(), 'the session reads the Order before the regeneration').toBe(200);
      await other.goto(guestTrackingRoutes.formPage);
      await expectTracked(await trackOrder(other, sibling.trackingNumber, sibling.password), siblingStored, sibling.placedAt);
    });

    let newPassword = '';
    await test.step('the Moderator regenerates the guest Order and sees the password once', async () => {
      const page = staff.page;
      const ui = guestPasswordUi(page);
      const events = recordSequence(page);

      const opened = await openStaffDetail(page, g.orderId, storedOrderOf(g.trackingNumber));
      expect(opened.guestAccess?.credentialVersion, 'the detail carries version 1').toBe(1);
      await expect(ui.sectionHeading, 'the Guest password section is shown').toBeVisible();
      await expect(ui.regenerate).toBeVisible();
      await expect(ui.dialog, 'no dialog before the press').toHaveCount(0);

      const note = `${syntheticNote} role check`;
      const { response, sent, password } = await regenerateInPage(page, {
        methods: ['PRODUCTS', 'ADDRESS'], outcome: 'VERIFIED', note,
      });
      const answered = await expectRegenerationResponse(response,
        { outcome: 'VERIFIED', replayed: false, version: 2, commandId: sent.commandId });
      expect(password !== null && password === answered.password, 'the panel shows the answered password').toBe(true);
      expect(password === g.password, 'the new password differs from the placement password').toBe(false);
      newPassword = password!;
      expect([...sent.methods].sort(), 'the command carries the two ticked methods').toEqual(['ADDRESS', 'PRODUCTS']);
      expect(sent.credentialVersion, 'the command carries the loaded version').toBe(1);
      expect(sent.outcome, 'the command carries the chosen outcome').toBe('VERIFIED');
      expect(sent.note === note, 'the command carries the typed note').toBe(true);

      // The once-only panel: the statement, the selectable password element, Copy and Done.
      await expect(ui.shownOnce).toBeVisible();
      await expect(ui.password).toHaveCount(1);
      await expect(ui.password).toHaveAttribute('translate', 'no');
      await expect(ui.copy).toBeVisible();
      await expect(ui.done).toBeVisible();

      // The detail is not reloaded on the 200, so the reload cannot unmount the shown password.
      await page.waitForTimeout(1_000);
      expect(detailsAfter(events, 'command'), 'no detail read between the command answer and Done').toBe(0);
      await expect(ui.password, 'the password is still shown').toHaveCount(1);

      const reloaded = await closeWithDone(page, g, events);
      expectGuestAccess(reloaded, 'GUEST', 2);
      await expect.poll(() => detailsAfter(events, 'done'), 'the reload follows Done').toBe(1);
      await page.waitForTimeout(500);
      expect(detailsAfter(events, 'done'), 'exactly one detail read after Done').toBe(1);
      await expect(ui.anyPassword(ui.main), 'no password text remains on the page').toHaveCount(0);
      const text = await ui.main.innerText();
      expect(text.includes(newPassword), 'the page text holds no password after Done').toBe(false);
    });

    await test.step('one audit row and the new version are stored; nothing else of either Order moved', async () => {
      expect(credentialVersion(g.trackingNumber), 'the stored version is 2').toBe(2);
      expect(orderVersion(g.trackingNumber), 'the Order version is unchanged').toBe(orderBefore.version);
      // Deliveries come only from outbox events; the worker may still deliver the placement event meanwhile.
      expect(notificationRowCounts(g.trackingNumber).outbox === orderBefore.notifications.outbox,
        'the Order has no new outbox event (no SMS or email)').toBe(true);
      const audit = regenerationAudit(g.orderId, [newPassword, g.password]);
      expect(audit.rows, 'one audit row').toBe(1);
      expect(audit.entries[0].outcome, 'the audit outcome').toBe('VERIFIED');
      expect(audit.entries[0].methods, 'the audit methods are sorted').toBe('ADDRESS,PRODUCTS');
      expect([audit.entries[0].expectedVersion, audit.entries[0].credentialVersion], 'the audit versions').toEqual([1, 2]);
      expect(audit.entries[0].actor === staff.user.username, 'the audit names the signed-in actor').toBe(true);
      expect(audit.entries[0].hasRequestId, 'the audit keeps the request id').toBe(true);
      expect(audit.notesStored, 'the note is stored').toBe(true);
      expect(audit.holdsSecret, 'no audit row holds a password or a hash').toBe(false);

      expectSame(acceptedSnapshot([g.trackingNumber, sibling.trackingNumber]), accepted,
        'both Orders\' lines, totals, contacts and status are unchanged');
      expect(credentialVersion(sibling.trackingNumber), 'the sibling keeps version 1').toBe(1);
      expect(regenerationAudit(sibling.orderId).rows, 'the sibling has no audit row').toBe(0);
    });

    await test.step('the guest\'s next read is refused with the access notice; the other guest still reads its Order', async () => {
      const reread = trackingResponseWhere(guest, isCurrentRequest);
      await guest.reload();
      expect((await reread).status(), 'the read with the stale version').toBe(401);
      await expectAccessNotice(guest);
      await expect(trackingUi(guest).lines, 'no Order data').toHaveCount(0);
      const stale = await trackingApi(guestContext.request).current();
      expect(stale.status(), 'GET current with the old cookie').toBe(401);
      expect((await accessCookie(guestContext))?.value === cookie, 'a 401 read does not clear the cookie').toBe(true);

      const read = trackingResponseWhere(other, isCurrentRequest);
      await other.reload();
      expect((await read).status(), 'the other guest still reads the sibling').toBe(200);
      await expectTrackedView(other, siblingStored);
    });

    await test.step('the old password is refused; the new one opens a new session', async () => {
      await guest.goto(guestTrackingRoutes.formPage);
      await expectRefusedTrack(await trackOrder(guest, g.trackingNumber, g.password), 401);
      await expect(trackingUi(guest).alertWith(guestTrackingCopy.mismatch)).toBeVisible();
      await expectTracked(await trackOrder(guest, g.trackingNumber, newPassword), stored, g.placedAt);
      const fresh = await trackingApi(guestContext.request).current();
      expect(fresh.status(), 'the new session reads the Order').toBe(200);
      expect(await guestLookupStatus(playwright, sibling.trackingNumber, sibling.password),
        'the sibling\'s own password still opens the sibling').toBe(204);
    });
  } finally {
    await staff.context.close();
    await otherContext.close();
    await guestContext.close();
  }
});

test('E2E-45-10 Done, Escape, reload and Back lose the new password; it is in no URL, storage, console, later answer, table or log', {
  tag: ['@t45', '@regression', '@security'],
}, async ({ page, actors, playwright }) => {
  test.setTimeout(480_000);
  const logOffset = statSync(apiLogPath).size;
  const admin = await actors('admin');
  const product = await seedGuestOrdersProduct(admin);
  const g = await placeRegenerationOrder(playwright, product, syntheticMobile());
  const marker = token();
  const note = `${syntheticNote} ${marker}`;
  const m = await signedInModerator(page);
  const recorded = recordPage(page);
  const writes = await watchStorageWrites(page);
  const clipboard = await stubClipboard(page);
  const ui = guestPasswordUi(page);
  const seen: string[] = [];
  const samples: string[] = [];
  const titles: string[] = [];
  const sample = async () => {
    samples.push(await browserStoreText(page));
    titles.push(await page.title());
  };

  await openStaffDetail(page, g.orderId, storedOrderOf(g.trackingNumber));
  await sample();

  for (const exit of ['Done', 'Escape', 'reload', 'Back'] as const) {
    await test.step(`the panel is shown once and gone after ${exit}`, async () => {
      const done = await regenerateInPage(page, { methods: ['PRODUCTS'], outcome: 'VERIFIED', note });
      const password = done.password!;
      expect(password !== null && password.length > 0, 'a fresh password is shown').toBe(true);
      seen.push(password);
      await expect(ui.password).toHaveCount(1);
      await expect(ui.password).toHaveAttribute('translate', 'no');
      const userSelect = await ui.password.first().evaluate((element) => getComputedStyle(element).userSelect);
      expect(userSelect === 'none', 'the password is selectable').toBe(false);
      await sample();
      const forms = seen.flatMap((value) => [...secretForms(value), ...encodedForms(value)]);
      expect(holdsAny(`${samples.at(-1)}\n${titles.at(-1)}`, forms), 'no store, URL or title holds a password while shown')
        .toBe(false);

      if (exit === 'Done') {
        const before = clipboard.writes.length;
        await ui.copy.click();
        await expect(ui.copied, 'Copy reports success').toBeVisible();
        const written = clipboard.writes.slice(before);
        expect(written.length === 1 && written[0] === password, 'Copy wrote exactly the password once').toBe(true);
      }

      if (exit === 'Done' || exit === 'Escape') {
        const reloaded = staffDetailResponseWhere(page);
        if (exit === 'Done') await ui.done.click();
        else await page.keyboard.press('Escape');
        await reloaded;
        await expect(ui.dialog, `the dialog is closed after ${exit}`).toBeHidden();
      } else if (exit === 'reload') {
        const reloaded = staffDetailResponseWhere(page);
        await page.reload();
        await reloaded;
        await expect(ui.sectionHeading).toBeVisible();
      } else {
        await page.goBack();
        await expect(page, 'Back leaves the Order page').toHaveURL('/staff');
        expect((await page.locator('body').innerText()).includes(password), 'the page behind holds no password').toBe(false);
        // Forward loads the page anew (session restore, then the detail read), like the reload exit above.
        const reloaded = staffDetailResponseWhere(page);
        await page.goForward();
        await reloaded;
        await expect(ui.sectionHeading).toBeVisible();
      }
      await expect(ui.dialog, 'no dialog remains').toHaveCount(0);
      await expect(ui.anyPassword(ui.main), `no password text on the page after ${exit}`).toHaveCount(0);
      expect((await page.locator('body').innerText()).includes(password), `the body holds no password after ${exit}`)
        .toBe(false);
      await sample();
    });
  }

  await test.step('no URL, title, console line, storage write, history state or later answer holds a password', async () => {
    await recorded.settled();
    const forms = seen.flatMap((value) => [...secretForms(value), ...encodedForms(value)]);
    const scanned = [
      ...recorded.urls.map(urlScanText),
      ...recorded.calls.map((call) => urlScanText(`${apiUrl}${call.path}${call.query}`)),
      ...titles, ...recorded.console, ...writes.map((write) => `${write.key}=${write.value}`), ...samples,
    ];
    expect(scanned.some((text) => holdsAny(text, forms)), 'no URL, title, console line, write or store holds a password')
      .toBe(false);
    const commands = recorded.calls.filter((call) => call.method === 'POST' && call.path.endsWith('/guest-password')
      && call.status === 200);
    expect(commands.length, 'four commands answered').toBe(4);
    expect(commands.every((call) => holdsAny(call.text, forms)), 'only the command answers carry a password').toBe(true);
    const others = recorded.calls.filter((call) => !call.path.endsWith('/guest-password'));
    expect(others.some((call) => holdsAny(call.text, [...forms, marker])), 'no other API answer holds a password or the note')
      .toBe(false);
    const details = others.filter((call) => call.method === 'GET' && call.status === 200
      && /^\/api\/staff\/orders\/[^/]+$/.test(call.path));
    expect(details.length > 0, 'the detail was read').toBe(true);
    for (const call of details) expectGuestAccess(JSON.parse(call.text), 'GUEST');
    const keys = Object.keys((JSON.parse(details.at(-1)!.text) as { guestAccess: object }).guestAccess);
    expect(keys, 'guestAccess has exactly credentialVersion').toEqual(['credentialVersion']);
  });

  await test.step('the audit holds four VERIFIED rows and no password; no table holds the last password and only the audit table holds the note', async () => {
    const audit = regenerationAudit(g.orderId, seen);
    expect(audit.rows, 'four audit rows').toBe(4);
    expect(audit.holdsSecret, 'no audit row holds a password or a hash').toBe(false);
    expect(tablesContaining([g.trackingNumber]), 'positive control: the Tracking Number is in orders').toContain('orders');
    expect(tablesContaining(secretForms(seen.at(-1)!)), 'no table holds the last password').toEqual([]);
    expect(tablesContaining([marker]), 'the note is stored in the audit table only').toEqual(['guest_password_regenerations']);
    expect(credentialVersion(g.trackingNumber), 'four regenerations').toBe(5);
  });

  await test.step('a later request is logged and the log slice holds no password or note', async () => {
    const session = await ApiSession.signIn(m);
    try {
      const response = await staffOrdersApi(session).detail(g.orderId);
      const lastRequestId = response.headers()['x-request-id'] ?? '';
      expect(response.status(), 'the closing read').toBe(200);
      let slice = '';
      await expect.poll(() => {
        slice = completeLogLines(readFileSync(apiLogPath).subarray(logOffset).toString('utf8'));
        return hasStatusLog(slice, lastRequestId, 200);
      }, { message: 'the closing read is logged', timeout: 15_000 }).toBe(true);
      const values = [g.password, ...seen].flatMap((value) => secretForms(value)).concat([marker, '$argon2id']);
      expect(holdsAny(slice, values), 'the API log holds no password, note or verifier').toBe(false);
    } finally {
      await session.dispose();
    }
  });
});

test('E2E-45-11 a Moderator demoted with the page open is signed out by the next search or regeneration; other roles are turned away', {
  tag: ['@chrome-only', '@t44', '@t45', '@security', '@cross-08-44', '@cross-08-45'],
}, async ({ page, browser, actors, api, playwright }) => {
  test.setTimeout(420_000);
  const admin = await actors('admin');
  const product = await seedGuestOrdersProduct(admin);
  const g = await placeRegenerationOrder(playwright, product, syntheticMobile());
  const customer = await registerThroughApi(api);
  const delivery = await registerThroughApi(api);
  grantRole(delivery.username, 'DELIVERY_PERSON');

  await test.step('a signed-out visitor goes to sign-in and no staff request is made', async () => {
    const staffCalls: string[] = [];
    page.on('request', (request) => {
      if (new URL(request.url()).pathname.startsWith('/api/staff/')) staffCalls.push(request.method());
    });
    await page.goto(staffOrderRoutes.detailPage(g.orderId));
    await expect(page).toHaveURL(/\/sign-in(?:\?|$)/);
    await expect(guestPasswordUi(page).sectionHeading).toHaveCount(0);
    expect(staffCalls, 'no staff request while signed out').toEqual([]);
  });

  await test.step('a Customer and a DeliveryPerson see no guest list, Guest password section or staff page', async () => {
    await expectTurnedAway(browser, customer, g.orderId, 'the Customer');
    await expectTurnedAway(browser, delivery, g.orderId, 'the DeliveryPerson');
  });

  const m = await signedInModerator(page);
  const owner = await apiSuperAdmin(api);
  const mId = (await findUser(owner.session, m.username)).id;
  const list = guestOrdersUi(page);
  let demoted = false;
  try {
    await test.step('M is demoted with the search open in one tab and the dialog in another; each next action signs out', async () => {
      await list.load(() => guestOrdersLink(page).click());
      const detailTab = await page.context().newPage();
      const ui = guestPasswordUi(detailTab);
      await openStaffDetail(detailTab, g.orderId, storedOrderOf(g.trackingNumber));
      await fillDialog(detailTab, { methods: ['PRODUCTS'], outcome: 'VERIFIED', note: syntheticNote });
      const searches: number[] = [];
      page.on('response', (response) => {
        if (isGuestSearchRequest(new URL(response.url()), response.request().method())) searches.push(response.status());
      });
      const commands: number[] = [];
      detailTab.on('response', (response) => {
        if (isRegenerateRequest(new URL(response.url()), response.request().method())) commands.push(response.status());
      });
      const watcher = await ApiSession.signIn(m);
      try {
        await changeRole(owner.session, mId, 'CUSTOMER', (await readUserRoles(owner.session, mId)).rolesVersion);
        demoted = true;

        await list.mobile.fill(syntheticMobile());
        await list.filter.click();
        await expect(page).toHaveURL(/\/sign-in(?:\?|$)/);
        await expect(page.getByRole('status').filter({ hasText: expiredStatus })).toBeVisible();
        await expect(list.table, 'no list after the sign-out').toHaveCount(0);
        expect(searches.length, 'the search reached the server').toBeGreaterThan(0);
        expect(searches.every((status) => status === 401), 'every search answer is 401, not 403').toBe(true);

        await ui.record.click();
        await expect(detailTab).toHaveURL(/\/sign-in(?:\?|$)/);
        await expect(detailTab.getByRole('status').filter({ hasText: expiredStatus })).toBeVisible();
        expect(commands.length, 'the command reached the server').toBeGreaterThan(0);
        expect(commands.every((status) => status === 401), 'every command answer is 401, not 403').toBe(true);
        await expect(ui.password, 'no password after the sign-out').toHaveCount(0);

        const old = await guestPasswordApi(watcher).send(g.orderId, JSON.stringify(regenerateBody(1)), 'application/json',
          watcher.accessToken);
        await expectRegenerationError(old, 401, 'AUTHENTICATION_REQUIRED', [g.password]);
      } finally {
        await watcher.dispose();
        await detailTab.close();
      }
      const demotedSession = await ApiSession.signIn(m);
      try {
        await expectRegenerationError(await commandAs(demotedSession, g.orderId, regenerateBody(1)), 403, 'ACCESS_DENIED',
          [g.password]);
      } finally {
        await demotedSession.dispose();
      }
      expect(credentialVersion(g.trackingNumber), 'the version is unchanged').toBe(1);
      expect(regenerationAudit(g.orderId).rows, 'no audit row').toBe(0);
      expect(await guestLookupStatus(playwright, g.trackingNumber, g.password), 'the password still opens the Order').toBe(204);
    });
  } finally {
    if (demoted) {
      await changeRole(owner.session, mId, 'MODERATOR', (await readUserRoles(owner.session, mId)).rolesVersion);
    }
    await owner.session.dispose();
  }

  await test.step('M, a Moderator again, signs in with the password and regenerates once', async () => {
    await signInStaff(page, m);
    await openStaffDetail(page, g.orderId, storedOrderOf(g.trackingNumber));
    const done = await regenerateInPage(page, { methods: ['PRODUCTS'], outcome: 'VERIFIED', note: syntheticNote });
    await expectRegenerationResponse(done.response, { outcome: 'VERIFIED', replayed: false, version: 2 });
    expect(regenerationAudit(g.orderId).rows, 'one audit row').toBe(1);
  });
});

test('E2E-45-21 the verification dialog and secret panel work by keyboard at phone and wide width', {
  tag: ['@t45', '@a11y', '@compat'],
}, async ({ page, actors, playwright }) => {
  test.setTimeout(420_000);
  const admin = await actors('admin');
  const product = await seedGuestOrdersProduct(admin);
  const order = await placeRegenerationOrder(playwright, product, syntheticMobile());
  const ui = guestPasswordUi(page);
  const sent: string[] = [];
  page.on('request', (request: Request) => {
    if (isRegenerateRequest(new URL(request.url()), request.method())) sent.push(request.url());
  });
  const clipboard = await stubClipboard(page);

  await page.setViewportSize({ width: 375, height: 812 });
  await signedInModerator(page);
  const accent = await accentColour(page);
  await openStaffDetail(page, order.orderId, storedOrderOf(order.trackingNumber));

  await test.step('375 px keyboard: Tab to Regenerate password; the section is labelled', async () => {
    await expect(ui.sectionHeading).toBeVisible();
    await expect(ui.sectionText).toBeVisible();
    await tabTo(page, ui.regenerate);
    expect(await outlineColour(ui.regenerate), 'amber focus ring on Regenerate password').toBe(accent);
    await page.keyboard.press('Enter');
    await expect(ui.dialog).toBeVisible();
    await expect(ui.anyDialogHeading, 'the dialog is titled').toBeVisible();
    expect(await ui.dialog.evaluate((node) => node.matches(':modal') || node.getAttribute('aria-modal') === 'true'),
      'the dialog is a modal').toBe(true);
  });

  await test.step('375 px keyboard: the first field takes focus, the groups are labelled and the trap holds', async () => {
    await expect.poll(() => focusInside(ui.dialog), 'focus moves into the dialog').toBe(true);
    await expect(ui.method('PRODUCTS'), 'the first field is focused on open').toBeFocused();
    expect(await outlineColour(ui.method('PRODUCTS')), 'amber focus ring on the first method').toBe(accent);
    await expect(ui.methods, 'the methods are a labelled group').toBeVisible();
    await expect(ui.outcomes, 'the outcomes are a labelled group').toBeVisible();
    for (const name of ['PRODUCTS', 'ADDRESS', 'CALLBACK', 'OTHER'] as const) {
      await expect(ui.method(name), 'a method checkbox has its visible label').toBeVisible();
    }
    for (const name of ['VERIFIED', 'NOT_VERIFIED'] as const) {
      await expect(ui.outcome(name), 'an outcome radio has its visible label').toBeVisible();
      await expect(ui.outcome(name), 'no outcome is preselected').not.toBeChecked();
    }
    await expect(ui.note, 'the note has its label').toBeVisible();
    await expect(ui.noteHint, 'the note hint is shown').toBeVisible();
    await expectFocusTrapped(page, ui.dialog);
  });

  await test.step('375 px keyboard: Escape closes, returns focus to Regenerate password and sends nothing', async () => {
    await page.keyboard.press('Escape');
    await expect(ui.dialog).toBeHidden();
    await expect(ui.regenerate, 'focus returns to Regenerate password').toBeFocused();
    await page.keyboard.press('Enter');
    await expect(ui.dialog).toBeVisible();
    await tabTo(page, ui.cancel, 12);
    expect(await outlineColour(ui.cancel), 'amber focus ring on Cancel').toBe(accent);
    await page.keyboard.press('Enter');
    await expect(ui.dialog).toBeHidden();
    await expect(ui.regenerate, 'focus returns after Cancel').toBeFocused();
    expect(sent, 'Escape and Cancel send nothing').toEqual([]);
  });

  await test.step('375 px keyboard: an empty submit shows three linked errors, focus on the first invalid field, no request', async () => {
    await page.keyboard.press('Enter');
    await expect(ui.dialog).toBeVisible();
    await tabTo(page, ui.record, 12);
    expect(await outlineColour(ui.record), 'amber focus ring on Record verification').toBe(accent);
    await page.keyboard.press('Enter');
    for (const message of [ui.validation.methods, ui.validation.note, ui.validation.outcome]) {
      await expect(ui.invalid(message), 'an inline error is shown').toBeVisible();
    }
    expect(await describedBy(ui.methods, ui.validation.methods), 'the methods group is described by its error').toBe(true);
    expect(await describedBy(ui.note, ui.validation.note), 'the note is described by its error').toBe(true);
    expect(await describedBy(ui.outcomes, ui.validation.outcome), 'the outcomes group is described by its error').toBe(true);
    await expect(ui.method('PRODUCTS'), 'focus goes to the first invalid field').toBeFocused();
    expect(sent, 'no request was sent').toEqual([]);
  });

  await test.step('375 px keyboard: fix each field with the keys and submit; focus moves to the secret panel heading', async () => {
    await page.keyboard.press('Space');
    await expect(ui.method('PRODUCTS')).toBeChecked();
    await tabTo(page, ui.note, 12);
    await page.keyboard.type(syntheticNote);
    await tabTo(page, ui.outcome('VERIFIED'), 12);
    await page.keyboard.press('Space');
    await expect(ui.outcome('VERIFIED')).toBeChecked();
    await tabTo(page, ui.record, 12);
    const answered = regenerateResponseWhere(page);
    await page.keyboard.press('Enter');
    expect((await answered).status(), 'the keyboard submit').toBe(200);
    const password = ((JSON.parse(await (await answered).text()) as { password: string | null }).password) ?? '';
    expect(password.length > 0, 'the answer carries a password').toBe(true);
    await expect(ui.password, 'the panel shows the password').toBeVisible();
    await expect(ui.shownOnce).toBeVisible();
    expect(await ui.shownOnce.evaluate((element) => element.closest('[role="status"], [role="alert"], [aria-live]') !== null),
      'the Shown once statement is announced by a live region').toBe(true);
    await expect.poll(() => ui.dialog.evaluate((element) => element.contains(document.activeElement)
      && /^H[1-6]$/.test(document.activeElement?.tagName ?? '')), 'focus moves to the secret panel\'s heading').toBe(true);
    await expectFocusTrapped(page, ui.dialog);

    await tabTo(page, ui.copy, 10);
    expect(await outlineColour(ui.copy), 'amber focus ring on Copy').toBe(accent);
    await page.keyboard.press('Enter');
    await expect(ui.copied, 'the copy result is announced in a status region').toBeVisible();
    expect(clipboard.writes.length === 1 && clipboard.writes[0] === password, 'Copy wrote exactly the password').toBe(true);

    await tabTo(page, ui.done, 10);
    expect(await outlineColour(ui.done), 'amber focus ring on Done').toBe(accent);
    // Done reloads the detail; the next step navigates only after that read is answered.
    const reloaded = staffDetailResponseWhere(page);
    await page.keyboard.press('Enter');
    await expect(ui.dialog).toBeHidden();
    await reloaded;
    expect((await page.locator('body').innerText()).includes(password), 'the page no longer shows the password').toBe(false);
    expect(sent.length, 'one command was sent').toBe(1);
  });

  for (const width of widths) {
    await test.step(`${width} px: targets, fit and overflow for the section, the form, an inline error and the secret panel`, async () => {
      await page.setViewportSize({ width, height: 900 });
      await openStaffDetail(page, order.orderId, storedOrderOf(order.trackingNumber));
      await expect(ui.sectionHeading).toBeVisible();
      await expectTargets([ui.regenerate]);
      await expectNoOverflow(page, `the section at ${width} px`);

      await openDialog(ui);
      await expectTargets([ui.cancel, ui.record]);
      // The four method and two outcome labels are the click targets; the note's text label is not a control.
      const labels = ui.dialog.locator('label:has(input)');
      const labelCount = await labels.count();
      expect(labelCount, 'the four methods and two outcomes have labels').toBe(6);
      for (let index = 0; index < labelCount; index += 1) await expectTargets([labels.nth(index)]);
      await expect(ui.note).toBeVisible();
      expect(await dialogFits(page, ui.dialog), `the form fits the viewport at ${width} px`).toBe(true);
      if (width === 1280) {
        const box = await ui.dialog.boundingBox();
        expect(box !== null && box.y >= 0 && box.y + box.height <= 900, 'at 1280 px the form is one view').toBe(true);
      }
      await expectNoOverflow(page, `the form at ${width} px`);

      await ui.record.click();
      await expect(ui.invalid(ui.validation.methods)).toBeVisible();
      expect(await dialogFits(page, ui.dialog), `the errors fit the viewport at ${width} px`).toBe(true);
      await expectNoOverflow(page, `the inline errors at ${width} px`);

      const { password } = await regenerateInPage(page, { methods: ['PRODUCTS'], outcome: 'VERIFIED', note: syntheticNote });
      expect(password !== null, 'the answer carries a password').toBe(true);
      await expect(ui.shownOnce).toBeVisible();
      await expectTargets([ui.copy, ui.done]);
      expect(await dialogFits(page, ui.dialog), `the secret panel fits the viewport at ${width} px`).toBe(true);
      await expectNoOverflow(page, `the secret panel at ${width} px`);
      // Done reloads the detail; the next width navigates only after that read is answered.
      const reloaded = staffDetailResponseWhere(page);
      await ui.done.click();
      await expect(ui.dialog).toBeHidden();
      await reloaded;
      await expect(ui.regenerate, 'the section is back after Done').toBeVisible();
    });
  }
});
