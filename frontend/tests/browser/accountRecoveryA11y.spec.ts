import { expect, test, type Locator, type Page } from '@playwright/test';
import {
  chipPattern, checkDialog, completionPath, expectDialogError, expectFieldError, fillCheckDialog, historyOutcomes,
  holdNext, looseCopy, newPassword, openRecoveryCard, openRecoveryHistory, otherCode, recordPage, recoverForm,
  recoveryCard, recoveryCopy, recoveryPath,
} from './accountRecoverySupport';
import { tabTo } from './catalogSupport';
import { accentColour, storedProfile } from './profileSupport';
import { registerThroughApi, signedInAdmin } from './support';

/**
 * Ticket 07 T7 accessibility and compatibility: the Account recovery card, its check dialog and `/recover-access` by
 * keyboard alone, with names, legends, focus rings, 44 px targets and errors announced per plan §4.8 (E2E-07-31); and
 * the card, the dialog and `/recover-access` at 375 px and 1280 px (E2E-07-32). The project has no axe helper. Written
 * test-first: fails on the missing Account recovery card.
 */
const t7 = { tag: ['@t07', '@t07-T7'] };

/** The focused control is at least 44×44 px and shows the amber focus ring. */
async function expectFocusedTarget(target: Locator, accent: string): Promise<void> {
  await expect(target).toBeFocused();
  const box = await target.boundingBox();
  expect(box, 'the control has a target box').not.toBeNull();
  expect(box!.width, 'target width').toBeGreaterThanOrEqual(44);
  expect(box!.height, 'target height').toBeGreaterThanOrEqual(44);
  expect(await target.evaluate((element, colour) => {
    const style = getComputedStyle(element);
    return style.outlineStyle !== 'none' && parseFloat(style.outlineWidth) > 0 && style.outlineColor === colour;
  }, accent), 'the amber focus ring').toBe(true);
}

/** Focus stays in the open dialog: Tab may visit the browser's own UI, but never the page behind the modal. */
async function expectFocusTrapped(page: Page): Promise<void> {
  for (let press = 0; press < 14; press++) {
    await page.keyboard.press(press < 10 ? 'Tab' : 'Shift+Tab');
    expect(await checkDialog(page).dialog.evaluate((dialog) => dialog.contains(document.activeElement)
      || (document.activeElement === document.body && !document.hasFocus())), 'focus stays in the dialog').toBe(true);
  }
}

/** No horizontal scroll on the page, and `scope` (when given) inside the viewport without its own sideways scroll. */
async function expectNoSideScroll(page: Page, scope?: Locator): Promise<void> {
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth),
    'no horizontal scroll').toBe(0);
  if (!scope) return;
  const fit = await scope.evaluate((element) => {
    const box = element.getBoundingClientRect();
    return { overflow: element.scrollWidth - element.clientWidth, left: box.left, right: box.right, width: window.innerWidth };
  });
  expect(fit.overflow, 'no sideways scroll inside').toBeLessThanOrEqual(0);
  expect(fit.left, 'starts inside the viewport').toBeGreaterThanOrEqual(0);
  expect(fit.right, 'ends inside the viewport').toBeLessThanOrEqual(fit.width);
}

test('E2E-07-31 the card, the check dialog and /recover-access work by keyboard with names, focus and announced errors',
  t7, async ({ page, browser, request }) => {
    test.setTimeout(180_000);
    const target = await registerThroughApi(request);
    const targetId = storedProfile(target.username).id;
    const admin = await signedInAdmin(page);
    await openRecoveryCard(page, targetId);
    const accent = await accentColour(page);
    const ui = checkDialog(page);
    let code = '';

    await test.step('Start recovery check is reached with Tab; Escape and Cancel close the dialog back to it', async () => {
      await tabTo(page, ui.start);
      await expectFocusedTarget(ui.start, accent);
      await page.keyboard.press('Enter');
      await expect(ui.dialog).toBeVisible();
      await expect(ui.dialog.getByRole('group', { name: recoveryCopy.dialog.methodLegend, exact: true })).toBeVisible();
      await expect(ui.dialog.getByRole('group', { name: recoveryCopy.dialog.resultLegend, exact: true })).toBeVisible();
      await expect(ui.dialog.getByText(looseCopy(recoveryCopy.dialog.guidance))).toBeVisible();
      for (const control of await ui.dialog.locator('button, input').all()) {
        await expect(control, 'every dialog control has an accessible name').toHaveAccessibleName(/\S/);
      }
      for (const name of [...Object.values(recoveryCopy.methods), ...Object.values(recoveryCopy.outcomes)]) {
        const row = ui.radio(name).locator('xpath=ancestor-or-self::label[1]');
        const box = await (await row.count() > 0 ? row : ui.radio(name)).boundingBox();
        expect(box!.height, `the ${name} option is a 44 px target`).toBeGreaterThanOrEqual(44);
      }
      await expectFocusTrapped(page);
      await page.keyboard.press('Escape');
      await expect(ui.dialog).toBeHidden();
      await expect(ui.start).toBeFocused();

      await page.keyboard.press('Enter');
      await expect(ui.dialog).toBeVisible();
      await tabTo(page, ui.cancel);
      await expectFocusedTarget(ui.cancel, accent);
      await page.keyboard.press('Enter');
      await expect(ui.dialog).toBeHidden();
      await expect(ui.start).toBeFocused();
    });

    await test.step('the radios move with the arrow keys; a wrong password is a field error; Enter submits', async () => {
      await page.keyboard.press('Enter');
      const video = ui.radio(recoveryCopy.methods.VIDEO_CALL);
      const inPerson = ui.radio(recoveryCopy.methods.IN_PERSON);
      const confirmed = ui.radio(recoveryCopy.outcomes.VERIFIED);
      const notConfirmed = ui.radio(recoveryCopy.outcomes.NOT_VERIFIED);
      // No option starts checked (plan §4.8), so the keyboard starts on the option itself.
      await video.focus();
      await page.keyboard.press('Space');
      await expect(video).toBeChecked();
      await page.keyboard.press('ArrowDown');
      await expect(inPerson).toBeChecked();
      await page.keyboard.press('ArrowUp');
      await expect(video).toBeChecked();
      await confirmed.focus();
      await page.keyboard.press('Space');
      await page.keyboard.press('ArrowDown');
      await expect(notConfirmed).toBeChecked();
      await page.keyboard.press('ArrowUp');
      await expect(confirmed).toBeChecked();

      await tabTo(page, ui.password);
      await expectFocusedTarget(ui.password, accent);
      await page.keyboard.type(`${admin.password}-x`);
      await page.keyboard.press('Enter');
      const message = await expectFieldError(ui.password, recoveryCopy.dialog.passwordWrong);
      await expect(message).toHaveAttribute('role', 'alert');
      await expect(ui.password).toHaveValue('');
    });

    await test.step('a failed save is a dialog-level alert linked to no field', async () => {
      const release = await holdNext(page, (url, method) => method === 'POST' && url.pathname === recoveryPath(targetId));
      await ui.password.focus();
      await page.keyboard.type(admin.password);
      await page.keyboard.press('Enter');
      await expect(ui.saving).toBeDisabled();
      release(true);
      await expectDialogError(page, recoveryCopy.dialog.saveFailed);
    });

    await test.step('the issued view closes with Done and focus returns to Start recovery check', async () => {
      await ui.password.focus();
      await page.keyboard.type(admin.password);
      await page.keyboard.press('Enter');
      await expect(ui.code).toBeVisible();
      code = (await ui.code.textContent())!.trim();
      await tabTo(page, ui.done);
      await expectFocusedTarget(ui.done, accent);
      await page.keyboard.press('Enter');
      await expect(ui.dialog).toBeHidden();
      await expect(ui.start).toBeFocused();
      await expect(recoveryCard(page).getByText(chipPattern)).toBeVisible();
      const history = await openRecoveryHistory(page);
      await expect(historyOutcomes(history, 'VERIFIED').first(), 'the outcome is text').toBeVisible();
    });

    await test.step('/recover-access is completed by keyboard alone; its errors are field errors', async () => {
      const context = await browser.newContext();
      try {
        const customerPage = await context.newPage();
        const recorded = recordPage(customerPage);
        const form = recoverForm(customerPage);
        await customerPage.goto('/recover-access');
        await expect(form.heading).toBeVisible();
        const ring = await accentColour(customerPage);
        await tabTo(customerPage, form.username);
        await expectFocusedTarget(form.username, ring);
        await customerPage.keyboard.type(target.username);
        await tabTo(customerPage, form.code);
        await expectFocusedTarget(form.code, ring);
        await customerPage.keyboard.type('1234');
        await tabTo(customerPage, form.password);
        await expectFocusedTarget(form.password, ring);
        const replacement = newPassword();
        await customerPage.keyboard.type(replacement);
        await customerPage.keyboard.press('Enter');
        await expectFieldError(form.code);
        expect(recorded.calls.some((call) => call.path === completionPath), 'a client check sends no request').toBe(false);

        const wrong = otherCode(code);
        await form.code.focus();
        await customerPage.keyboard.press('ControlOrMeta+a');
        await customerPage.keyboard.type(wrong);
        await tabTo(customerPage, form.password);
        await customerPage.keyboard.press('ControlOrMeta+a');
        await customerPage.keyboard.type(replacement);
        await customerPage.keyboard.press('Enter');
        await expectFieldError(form.code, recoveryCopy.page.codeInvalid);
        await expect(form.code).toBeFocused();
        await expect(form.code).toHaveValue('');

        await customerPage.keyboard.type(code);
        await tabTo(customerPage, form.password);
        await customerPage.keyboard.press('ControlOrMeta+a');
        await customerPage.keyboard.type(replacement);
        await tabTo(customerPage, form.submit);
        await expectFocusedTarget(form.submit, ring);
        await customerPage.keyboard.press('Enter');
        await expect(form.success).toBeVisible();
        await tabTo(customerPage, form.signIn);
        await expectFocusedTarget(form.signIn, ring);
        await customerPage.keyboard.press('Enter');
        await expect(customerPage).toHaveURL('/sign-in');
      } finally {
        await context.close();
      }
    });
  });

test('E2E-07-32 the card, the dialog and /recover-access fit 375 px and 1280 px without horizontal scroll',
  t7, async ({ page, browser, request }) => {
    test.setTimeout(180_000);
    const target = await registerThroughApi(request);
    const targetId = storedProfile(target.username).id;
    const admin = await signedInAdmin(page);
    const ui = checkDialog(page);
    for (const width of [375, 1280]) {
      await test.step(`${width} px`, async () => {
        await page.setViewportSize({ width, height: 800 });
        await openRecoveryCard(page, targetId);
        await expect(ui.start).toBeVisible();
        await expectNoSideScroll(page);

        await ui.start.click();
        await expect(ui.dialog).toBeVisible();
        await expectNoSideScroll(page, ui.dialog);
        await fillCheckDialog(page, { method: 'IN_PERSON', outcome: 'VERIFIED', password: admin.password });
        await ui.save.click();
        const shown = ui.code;
        await expect(shown).toBeVisible();
        await expectNoSideScroll(page, ui.dialog);
        const layout = await shown.evaluate((element) => {
          const range = document.createRange();
          range.selectNodeContents(element);
          const lines = new Set([...range.getClientRects()].map((rect) => Math.round(rect.top)));
          const box = element.getBoundingClientRect();
          return { lines: lines.size, clipped: element.scrollWidth > element.clientWidth, left: box.left, right: box.right,
            viewport: window.innerWidth };
        });
        expect(layout.lines, 'the code shows on one line').toBe(1);
        expect(layout.clipped, 'the code is not clipped').toBe(false);
        expect(layout.left >= 0 && layout.right <= layout.viewport, 'the code is whole inside the viewport').toBe(true);
        await ui.done.click();
        await expect(ui.dialog).toBeHidden();
        await expectNoSideScroll(page);

        const context = await browser.newContext({ viewport: { width, height: 800 } });
        try {
          const customerPage = await context.newPage();
          await customerPage.goto('/recover-access');
          await expect(recoverForm(customerPage).submit).toBeVisible();
          await expectNoSideScroll(customerPage);
        } finally {
          await context.close();
        }
      });
    }
  });
