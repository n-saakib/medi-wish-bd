import type { Locator, Page } from '@playwright/test';
import { holdNext } from './accountRecoverySupport';
import { expect, tabTo } from './catalogSupport';
import { expectTargets, horizontalOverflow, test } from './cartSupport';
import {
  guestOrderRoutes, guestOrdersCopy, guestOrdersLink, guestOrdersPageSize, guestOrdersUi, isGuestSearchRequest,
  placeGuestOrder, seedGuestOrdersProduct,
} from './guestOrdersSupport';
import { accentColour, syntheticMobile } from './profileSupport';
import { signedInModerator } from './support';

/**
 * Ticket 44 T7 accessibility and layout (E2E-44-21): the page by keyboard only at 375 px (the **Guest orders** link, both
 * filters, **Filter**, **Clear**, the pager and a row link), names, focus and the amber focus ring, the `aria-live`
 * results count, inline errors linked by `aria-describedby`, and the 44 px targets and no horizontal overflow at 375 px
 * and 1280 px for the list, a filtered list, the empty state, an inline error and a failed load. 21 Orders under one
 * mobile give a second page.
 *
 * Written test-first on 2026-12-08. Before the feature the test fails at its first positive control: `/staff` has no
 * **Guest orders** link to Tab to.
 */
const widths = [375, 1280] as const;
const orderCount = guestOrdersPageSize + 1;

/** The computed outline colour of a focused control. */
function outlineColour(locator: Locator): Promise<string> {
  return locator.evaluate((element) => getComputedStyle(element).outlineColor);
}

async function expectNoOverflow(page: Page, what: string): Promise<void> {
  expect(await horizontalOverflow(page), `${what} has no horizontal overflow`).toBe(0);
}

test.describe('E2E-44-21 keyboard, focus, labels and layouts', () => {
  test('E2E-44-21 the page works by keyboard with labels and focus; 44 px targets and no overflow at 375 and 1280 px',
    { tag: ['@t44', '@t44-T7', '@a11y', '@compat'] }, async ({ page, actors, playwright }) => {
      test.setTimeout(420_000);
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
        expect(await ui.pagerFocused(), 'focus stays on the pager').toBe(true);
        await tabTo(page, ui.previous);
        await ui.load(() => page.keyboard.press('Enter'));
        await expect(ui.rowLink(newest)).toBeVisible();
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
});
