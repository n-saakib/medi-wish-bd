import type { Locator, Page, Request } from '@playwright/test';
import { expect, tabTo } from './catalogSupport';
import { expectTargets, horizontalOverflow, test } from './cartSupport';
import { stubClipboard } from './checkoutSupport';
import { seedGuestOrdersProduct } from './guestOrdersSupport';
import {
  guestPasswordUi, isRegenerateRequest, placeRegenerationOrder, regenerateInPage,
  regenerateResponseWhere, syntheticNote, type GuestPasswordUi,
} from './guestPasswordSupport';
import { accentColour, syntheticMobile } from './profileSupport';
import { openStaffDetail, staffDetailResponseWhere, storedOrderOf } from './staffOrdersSupport';
import { signedInModerator } from './support';

/**
 * Ticket 45 T7 accessibility and layout (E2E-45-21): the **Guest password** section and its dialog by keyboard only at
 * 375 px (**Regenerate password**, first field focused on open, the focus trap, Escape returning focus, the three inline
 * errors linked by `aria-describedby` with focus on the first invalid field, a keyboard submit, focus on the secret
 * panel's heading, **Copy** and **Done**), the labels and legends, the amber focus ring, and the 44 px targets, the
 * dialog's fit and no page-level horizontal overflow at 375 px and 1280 px for the section, the form, an inline error and
 * the secret panel. One guest Order; each regeneration moves its credential version, which the page reloads after Done.
 * No password, note, mobile or Tracking Number is written to a title or message; the password is only compared.
 *
 * Written test-first on 2026-12-08. Before the feature the test fails at its first positive control: the staff detail has
 * no **Regenerate password** button to Tab to.
 */
const widths = [375, 1280] as const;
const regenerateRequests = (page: Page): string[] => {
  const sent: string[] = [];
  page.on('request', (request: Request) => {
    if (isRegenerateRequest(new URL(request.url()), request.method())) sent.push(request.url());
  });
  return sent;
};

/** The computed outline colour of a focused control. */
function outlineColour(locator: Locator): Promise<string> {
  return locator.evaluate((element) => getComputedStyle(element).outlineColor);
}

async function expectNoOverflow(page: Page, what: string): Promise<void> {
  expect(await horizontalOverflow(page), `${what} has no horizontal overflow`).toBe(0);
}

/**
 * The modal dialog keeps focus: after each of `presses` Tab and Shift+Tab presses focus is inside the dialog (its
 * `trapFocus` wraps between the first and last control), never on the body or the page behind it.
 */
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

test.describe('E2E-45-21 keyboard, focus, labels and layouts', () => {
  test('E2E-45-21 the Guest password section works by keyboard with labels and focus; 44 px targets and no overflow at 375 and 1280 px',
    { tag: ['@t45', '@t45-T7', '@a11y', '@compat'] }, async ({ page, actors, playwright }) => {
      test.setTimeout(420_000);
      const admin = await actors('admin');
      const product = await seedGuestOrdersProduct(admin);
      const order = await placeRegenerationOrder(playwright, product, syntheticMobile());
      const ui = guestPasswordUi(page);
      const sent = regenerateRequests(page);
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
});
