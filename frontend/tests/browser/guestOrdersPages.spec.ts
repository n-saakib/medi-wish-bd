import { ApiSession } from './apiSession';
import { expect } from './catalogSupport';
import { test } from './cartSupport';
import { orderIdOf, secretForms } from './checkoutSupport';
import {
  expectGuestResponse, formatMobile, guestOrderRoutes, guestOrdersApi, guestOrdersCopy, guestOrdersLink,
  guestOrdersPageSize, guestOrdersUi, placeAccountOrder, placeGuestOrder, seedGuestOrdersProduct, staffDetailVersion,
} from './guestOrdersSupport';
import { holdsAny } from './orderHistorySupport';
import { syntheticMobile } from './profileSupport';
import {
  expectStaffDetailResponse, staffDetailResponseWhere, staffDetailUi, staffOrderRoutes, staffOrdersApi, storedOrderOf,
} from './staffOrdersSupport';
import { taka } from './storefrontSupport';
import { registerThroughApi, signedInModerator } from './support';

/**
 * Ticket 44 T5 page specs (E2E-44-01, 03, 04): the guest Order list in the browser against the real jar, PostgreSQL and
 * the built Next server. The guest list is global (every earlier test's guest Orders), so each test gives its Orders a
 * fresh unique mobile, asserts exact sets only under that mobile filter, and compares every UI table with the API answer
 * for the same filter. No Tracking Number, mobile, recipient or password is written to a title or message.
 *
 * Written test-first on 2026-12-08. Before the feature each test fails at its first positive control: `/staff` has no
 * **Guest orders** link and `/api/staff/guest-orders/search` does not answer.
 */
const t5 = (...extra: string[]) => ({ tag: ['@t44', '@t44-T5', ...extra] });

test.describe('E2E-44-01 filter guest Orders by mobile, Tracking Number and both', () => {
  test('E2E-44-01 a Moderator lists guest Orders and filters by mobile, Tracking Number and both; Clear returns to the list',
    t5('@cross-25-44', '@cross-34-44'), async ({ page, actors, api, playwright }) => {
      test.setTimeout(300_000);
      const admin = await actors('admin');
      const p = await seedGuestOrdersProduct(admin);
      const [mobile, other] = [syntheticMobile(), syntheticMobile()];
      const k = await registerThroughApi(api);
      const g1 = (await placeGuestOrder(playwright, p, mobile)).trackingNumber;
      const g2 = (await placeGuestOrder(playwright, p, mobile)).trackingNumber;
      const a = await placeAccountOrder(api, k, p, mobile);
      const g3 = (await placeGuestOrder(playwright, p, other)).trackingNumber;
      const m = await signedInModerator(page);
      const session = await ApiSession.signIn(m);
      const ui = guestOrdersUi(page);
      try {
        const g2Id = orderIdOf(g2);
        await test.step('given: G2 is confirmed through the Ticket 34 API', async () => {
          const version = await staffDetailVersion(session, g2Id);
          const confirmed = await staffOrdersApi(session).confirm(g2Id, version);
          const body = await expectStaffDetailResponse(confirmed, storedOrderOf(g2), { id: g2Id });
          expect(body.status, 'G2 is Confirmed').toBe('CONFIRMED');
        });

        await test.step('step 1: from /staff, Guest orders opens the unfiltered page: G3 first, no A, the two notes', async () => {
          await expect(guestOrdersLink(page), '/staff shows Guest orders').toBeVisible();
          const shown = await ui.load(() => guestOrdersLink(page).click());
          await expect(page).toHaveURL(guestOrderRoutes.page);
          await expect(ui.heading).toBeVisible();
          await expect(ui.notProof).toBeVisible();
          await expect(ui.noAccountOrders).toBeVisible();
          expect(shown.items[0].trackingNumber === g3, 'the API lists G3 first (newest)').toBe(true);
          await expect(ui.rows.first(), 'G3 is the first row').toContainText(g3);
          await expect(ui.rowLink(a), 'the account Order is never listed').toHaveCount(0);
        });

        await test.step('step 2: the mobile in +880 form lists exactly G2 then G1, equal to the API answer', async () => {
          const shown = await ui.filterBy({ mobile: formatMobile(mobile) });
          const apiView = await expectGuestResponse(await guestOrdersApi(session).search({ mobile }), { page: 0, mobile });
          expect(shown.items.map((item) => item.trackingNumber), 'the UI page is the API page')
            .toEqual(apiView.items.map((item) => item.trackingNumber));
          expect(shown.items.map((item) => item.trackingNumber), 'newest first: G2, G1').toEqual([g2, g1]);
          await expect(ui.range).toHaveText(guestOrdersCopy.showing(1, 2, 2));
          await expect(ui.rowLink(a)).toHaveCount(0);
          for (const [trackingNumber, status] of [[g2, 'CONFIRMED'], [g1, 'PLACED']] as const) {
            const stored = storedOrderOf(trackingNumber);
            await expect(ui.recipientCell(trackingNumber)).toContainText(stored.recipientName);
            await expect(ui.mobileCell(trackingNumber)).toContainText(formatMobile(mobile));
            await expect(ui.statusCell(trackingNumber)).toHaveText(guestOrdersCopy.status[status]);
            await expect(ui.totalCell(trackingNumber)).toContainText(taka(stored.originalTotal));
          }
        });

        await test.step('step 3: G1\'s Tracking Number in lower case alone lists exactly G1', async () => {
          const shown = await ui.filterBy({ trackingNumber: g1.toLowerCase() });
          expect(shown.items.map((item) => item.trackingNumber), 'only G1').toEqual([g1]);
          await expect(ui.rows).toHaveCount(1);
          await expect(ui.range).toHaveText(guestOrdersCopy.showing(1, 1, 1));
        });

        await test.step('step 4: the mobile with G3\'s Tracking Number shows the empty message', async () => {
          const shown = await ui.filterBy({ mobile, trackingNumber: g3 });
          expect(shown.items, 'no Order has both').toEqual([]);
          expect(shown.totalItems, 'totalItems').toBe(0);
          await expect(ui.empty).toBeVisible();
          await expect(ui.table.locator('tbody tr')).toHaveCount(0);
        });

        await test.step('step 5: Clear empties inputs and errors and shows the unfiltered page 1 with G3 first', async () => {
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
      } finally {
        await session.dispose();
      }
    });
});

test.describe('E2E-44-03 pagination (browser)', () => {
  test('E2E-44-03 22 guest Orders page 20 then 2 with Next and Previous; the pager uses the last applied filter',
    t5('@cross-25-44'), async ({ page, actors, playwright }) => {
      test.setTimeout(420_000);
      const admin = await actors('admin');
      const p = await seedGuestOrdersProduct(admin);
      const mobile = syntheticMobile();
      const placed: string[] = [];
      for (let index = 0; index < 22; index += 1) placed.push((await placeGuestOrder(playwright, p, mobile)).trackingNumber);
      const newestFirst = [...placed].reverse();
      await signedInModerator(page);
      const ui = guestOrdersUi(page);

      await test.step('the filtered page 1 shows 20 rows, Showing 1–20 of 22 and a disabled Previous', async () => {
        await ui.load(() => guestOrdersLink(page).click());
        const first = await ui.filterBy({ mobile });
        expect(first.items.map((item) => item.trackingNumber), 'the 20 newest').toEqual(newestFirst.slice(0, guestOrdersPageSize));
        await expect(ui.range).toHaveText(guestOrdersCopy.showing(1, guestOrdersPageSize, 22));
        await expect(ui.previous, 'Previous is disabled on page 1').toBeDisabled();
        await expect(ui.next).toBeEnabled();
      });

      await test.step('Next shows Showing 21–22 of 22 and keeps focus on the pager; Previous returns', async () => {
        const second = await ui.nextPage();
        expect(second.page, 'page 1').toBe(1);
        expect(second.items.map((item) => item.trackingNumber), 'the last two').toEqual(newestFirst.slice(guestOrdersPageSize));
        await expect(ui.range).toHaveText(guestOrdersCopy.showing(21, 22, 22));
        await expect(ui.next, 'Next is disabled on the last page').toBeDisabled();
        await expect.poll(ui.pagerFocused, 'focus stays on the pager').toBe(true);
        const back = await ui.previousPage();
        expect(back.items.map((item) => item.trackingNumber), 'Previous shows page 1 again')
          .toEqual(newestFirst.slice(0, guestOrdersPageSize));
        await expect.poll(ui.pagerFocused, 'focus stays on the pager').toBe(true);
      });

      await test.step('the pager uses the last applied filter, not the unsubmitted input', async () => {
        await ui.nextPage();
        await ui.mobile.fill(syntheticMobile());
        const back = await ui.previousPage();
        expect(back.items.length, 'Previous shows a full page').toBe(guestOrdersPageSize);
        expect(back.items.every((item) => item.mobile === mobile), 'Previous still filters by the applied mobile').toBe(true);
        expect(back.totalItems, 'the same total').toBe(22);
      });

      await test.step('Filter and Clear reset to page 0', async () => {
        await ui.nextPage();
        const refiltered = await ui.filterBy({ mobile });
        expect(refiltered.page, 'Filter resets to page 0').toBe(0);
        await expect(ui.range).toHaveText(guestOrdersCopy.showing(1, guestOrdersPageSize, 22));
        await ui.nextPage();
        const cleared = await ui.clearFilters();
        expect(cleared.page, 'Clear resets to page 0').toBe(0);
        await expect(ui.mobile).toHaveValue('');
        await expect(ui.previous, 'Previous is disabled on the unfiltered page 1').toBeDisabled();
      });
    });
});

test.describe('E2E-44-04 detail link shows order-level contents and contact', () => {
  test('E2E-44-04 a Tracking Number opens the staff detail with the guest Order\'s lines, totals and contact, no credential',
    t5('@cross-34-44'), async ({ page, actors, playwright }) => {
      test.setTimeout(240_000);
      const admin = await actors('admin');
      const p = await seedGuestOrdersProduct(admin);
      const mobile = syntheticMobile();
      const guest = await placeGuestOrder(playwright, p, mobile);
      const g1 = guest.trackingNumber;
      const g1Id = orderIdOf(g1);
      const stored = storedOrderOf(g1);
      await signedInModerator(page);
      const ui = guestOrdersUi(page);
      const detail = staffDetailUi(page);
      const credentials = [...secretForms(guest.password), '$argon2id'];

      await test.step('the filtered list has no profile or address-book link', async () => {
        await ui.load(() => guestOrdersLink(page).click());
        await ui.filterBy({ mobile });
        await expect(ui.rowLink(g1)).toBeVisible();
        await expect(ui.main.locator('a[href^="/admin"], a[href^="/account"]'), 'no link to a profile or history')
          .toHaveCount(0);
        expect(holdsAny(await page.locator('body').innerText(), credentials), 'no password or verifier on the list').toBe(false);
      });

      await test.step('the Tracking Number opens /staff/orders/{id} with the stored lines, totals and delivery', async () => {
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

      await test.step('no password or verifier is shown, and no profile or address-book link; a reload keeps the content', async () => {
        for (const disclosure of [detail.payment, detail.history]) await detail.open(disclosure);
        expect(holdsAny(await page.locator('body').innerText(), credentials), 'no password or verifier on the detail').toBe(false);
        await expect(detail.main.locator('a[href^="/admin"], a[href^="/account"]'), 'no link to a profile or history')
          .toHaveCount(0);
        const reread = staffDetailResponseWhere(page);
        await page.reload();
        await expectStaffDetailResponse(await reread, stored, { id: g1Id });
        await expect(detail.trackingHeading(g1)).toBeVisible();
        await detail.open(detail.deliveryDetails);
        await expect(detail.deliveryDetails).toContainText(stored.recipientName);
        await expect(detail.main).toContainText(taka(stored.originalTotal));
      });
    });
});
