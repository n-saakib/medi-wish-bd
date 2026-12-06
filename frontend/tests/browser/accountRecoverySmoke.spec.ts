import { expect, test } from '@playwright/test';
import {
  checkDialog, completionPath, expectFieldError, expectRecoveryError, fillCheckDialog, newPassword, openRecoveryCard,
  recordCheck, recordPage, recoverForm,
} from './accountRecoverySupport';
import { apiCustomer } from './apiSession';
import { storedProfile } from './profileSupport';
import { registerThroughApi, signIn, signedInAdmin } from './support';

/**
 * Ticket 07 T7 smoke (E2E-07-30): the shortest recovery journey on the real browser and API, plus one refusal. Runs on
 * Chrome and Edge as the compatibility gate. Written test-first: fails on the missing Account recovery card.
 */
test('E2E-07-30 smoke: an Admin confirms identity, the Customer recovers access, and a Customer token is refused',
  { tag: ['@t07', '@t07-T7', '@smoke'] }, async ({ page, browser, request }) => {
    const target = await registerThroughApi(request);
    const targetId = storedProfile(target.username).id;
    const admin = await signedInAdmin(page);
    const ui = checkDialog(page);

    await openRecoveryCard(page, targetId);
    await ui.start.click();
    await fillCheckDialog(page, { method: 'VIDEO_CALL', outcome: 'VERIFIED', password: admin.password });
    await ui.save.click();
    await expect(ui.code).toBeVisible();
    const code = (await ui.code.textContent())!.trim();
    await ui.done.click();
    await expect(ui.dialog).toBeHidden();

    const replacement = newPassword();
    const context = await browser.newContext();
    try {
      const customerPage = await context.newPage();
      const recorded = recordPage(customerPage);
      const form = recoverForm(customerPage);
      await customerPage.goto('/recover-access');
      await form.username.fill(target.username);
      await form.code.fill('ABCD-EFGH-JKU1');
      await form.password.fill(replacement);
      await form.submit.click();
      await expectFieldError(form.code);
      expect(recorded.calls.some((call) => call.path === completionPath), 'no request for a malformed code').toBe(false);

      await form.code.fill(code);
      await form.password.fill(replacement);
      await form.submit.click();
      await expect(form.success).toBeVisible();
      await signIn(customerPage, target.username, replacement);
      await expect(customerPage).toHaveURL('/account');
    } finally {
      await context.close();
    }

    const customer = await apiCustomer(request);
    try {
      await expectRecoveryError(await recordCheck(customer.session, targetId,
        { method: 'IN_PERSON', outcome: 'VERIFIED', password: customer.user.password }), 403, 'ACCESS_DENIED');
    } finally {
      await customer.session.dispose();
    }
  });
