import type { Locator, Page } from '@playwright/test';
import {
  closureCopy, closureRoutes, closureStateById, closureUi, historyFixture, reopenClosure,
} from './accountClosureSupport';
import { expect, tabTo } from './catalogSupport';
import { expectTargets, horizontalOverflow, test, waitForHydration } from './cartSupport';
import { settledGoto, userContext } from './dispatchSupport';
import { accentColour } from './profileSupport';
import { copyText } from './searchSupport';
import { staffDetailUi, staffOrderRoutes } from './staffOrdersSupport';
import { signIn } from './support';

/**
 * Ticket 47 T7 accessibility and layout (E2E-47-21): the closure by keyboard only (Tab from the Password field to
 * **Close my account**, Enter submits); the labelled field; the `closure.deletion` bullet part of the list and read
 * before the button; the closed outcome on `/` in the focused status region and conveyed by its text; the sign-in
 * refusal after closure announced as an alert; 44 px targets; the amber focus ring; no horizontal overflow at 375 px for
 * the form, the closed outcome on `/` and the staff detail of a retained Order, and for the form at 1280 px. The closed
 * outcome is found by `role="status"` (the page object of Ticket 46's closing warning), so the role is not asserted a
 * second time; its focus and text are.
 *
 * Written test-first on 2026-12-19. Before the feature it fails at its first positive control: the `closure.deletion`
 * bullet does not exist (the page still shows the read-only bullet).
 */
function outlineColour(locator: Locator): Promise<string> {
  return locator.evaluate((element) => getComputedStyle(element).outlineColor);
}

async function expectNoOverflow(page: Page, what: string): Promise<void> {
  expect(await horizontalOverflow(page), `${what} has no horizontal overflow`).toBe(0);
}

/** Whether `first` comes before `second` in document order (so a reader meets it first). */
async function precedes(first: Locator, second: Locator): Promise<boolean> {
  const handle = await second.elementHandle();
  if (handle === null) throw new Error('the second element is not in the page');
  return first.evaluate((a, b) => (a.compareDocumentPosition(b as Node) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0, handle);
}

test('E2E-47-21 closing the account works by keyboard, is announced and fits 375 px and 1280 px',
  { tag: ['@t47', '@t47-T7', '@a11y', '@compat'] }, async ({ browser, page, actors, api, playwright }) => {
    test.setTimeout(240_000);
    const h = await historyFixture({ api, actors, playwright }, { kinds: ['settled'] });
    const { k } = h;
    const ui = closureUi(page);
    const closed = page.getByRole('status').filter({ hasText: copyText(closureCopy.accountClosed) });
    await page.setViewportSize({ width: 375, height: 812 });

    await test.step('the form: labelled field, the deletion bullet in the list before the button, 44 px targets, no overflow at 375 px and 1280 px', async () => {
      await signIn(page, k.username, k.password);
      await expect(page).toHaveURL(closureRoutes.account);
      await reopenClosure(page);
      await expect(ui.password).toBeVisible();
      await expect(ui.password, 'the field is labelled').toHaveAccessibleName(closureCopy.password);
      const bullet = ui.bullets.filter({ hasText: copyText(closureCopy.deletion(h.openItems)) });
      await expect(bullet, 'the deletion bullet is one item of the list').toHaveCount(1);
      expect(await precedes(bullet, ui.submit), 'the deletion bullet is read before the button').toBe(true);
      expect(await precedes(bullet, ui.password), 'the deletion bullet is read before the field').toBe(true);
      await expectTargets([ui.password, ui.submit]);
      await expectNoOverflow(page, 'the closure form');
      await page.setViewportSize({ width: 1280, height: 900 });
      await expectNoOverflow(page, 'the closure form at 1280 px');
      await page.setViewportSize({ width: 375, height: 812 });
    });

    await test.step('keyboard only: type the password, Tab to Close my account (amber focus ring), Enter', async () => {
      await waitForHydration(ui.password);
      await tabTo(page, ui.password, 40);
      expect(await outlineColour(ui.password), 'amber focus ring on the field').toBe(await accentColour(page));
      await page.keyboard.type(k.password);
      await page.keyboard.press('Tab');
      await expect(ui.submit).toBeFocused();
      expect(await outlineColour(ui.submit), 'amber focus ring on Close my account').toBe(await accentColour(page));
      await page.keyboard.press('Enter');
    });

    await test.step('the closed outcome is on the home page in the focused status region, in text, and fits 375 px', async () => {
      await expect.poll(() => new URL(page.url()).pathname, { message: 'K lands on the home page' }).toBe('/');
      await expect(closed).toBeVisible();
      await expect(closed, 'the closed outcome is focused').toBeFocused();
      await expect(closed, 'its meaning is in text').toContainText(copyText(closureCopy.accountClosed));
      expect(closureStateById(h.userId).accountState, 'the stored account is CLOSED').toBe('CLOSED');
      await expectNoOverflow(page, 'the closed outcome on the home page');
    });

    await test.step('the sign-in refusal after closure is announced as an alert and the form fits', async () => {
      await signIn(page, k.username, k.password);
      const refusal = page.getByRole('alert').filter({ hasText: copyText(closureCopy.authenticationFailed) });
      await expect(refusal, 'the refusal is announced').toBeVisible();
      await expectNoOverflow(page, 'the sign-in page with its refusal');
    });

    await test.step('M opens the retained Order in the staff detail, which fits 375 px', async () => {
      const staff = await userContext(browser, h.mod.user, null);
      try {
        await staff.page.setViewportSize({ width: 375, height: 812 });
        await expect(staff.page, 'M signed in').not.toHaveURL(/\/sign-in/);
        await settledGoto(staff.page, staffOrderRoutes.detailPage(h.settled!.orderId));
        await expect(staffDetailUi(staff.page).trackingHeading(h.settled!.trackingNumber)).toBeVisible();
        await expectNoOverflow(staff.page, 'the staff detail of a retained Order');
      } finally {
        await staff.context.close();
      }
    });
  });
