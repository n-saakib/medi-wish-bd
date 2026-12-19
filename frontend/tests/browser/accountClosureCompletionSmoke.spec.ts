import {
  closeAccountLink, closeInPage, closureCopy, closureRoutes, closureStateById, closureUi, expectClosedAnswer, userIdOf,
} from './accountClosureSupport';
import { test, waitForHydration } from './cartSupport';
import { expect } from './catalogSupport';
import { copyText } from './searchSupport';
import { registerThroughApi, signIn } from './support';

/**
 * Ticket 47 T7 smoke (E2E-47-20), part of the post-merge Sanity set with N-47-01 and `npm run probe` (e2e plan section
 * 11): a fresh Customer with no Orders signs in, follows **Close account**, enters the password and closes. The account
 * is closed at once, the browser lands on `/` with the closed notice and a new sign-in with the same password fails with
 * the generic refusal (the failure path). The duration is attached, not asserted. Needs no sweep.
 *
 * Written test-first on 2026-12-19. Before the feature it fails at the closing answer: E1 answers
 * `CLOSURE_REQUESTED`, not `CLOSED`.
 */
test('E2E-47-20 a Customer with nothing open closes the account, lands on the home page and cannot sign in again',
  { tag: ['@t47', '@t47-T7', '@smoke', '@cross-46-47'] }, async ({ page, api }, testInfo) => {
    test.setTimeout(240_000);
    const started = Date.now();
    const k = await registerThroughApi(api);
    const userId = userIdOf(k.username);
    const ui = closureUi(page);
    try {
      await test.step('K signs in, follows Close account, enters the password and closes: CLOSED, openItems 0', async () => {
        await signIn(page, k.username, k.password);
        await expect(page).toHaveURL(closureRoutes.account);
        await closeAccountLink(page).click();
        await expect(page).toHaveURL(closureRoutes.page);
        await expect(ui.heading).toBeVisible();
        await waitForHydration(ui.password);
        await expectClosedAnswer(await closeInPage(page, k.password));
      });

      await test.step('the browser lands on the home page with the closed notice, signed out', async () => {
        await expect.poll(() => new URL(page.url()).pathname, { message: 'K lands on the home page' }).toBe('/');
        await expect(page.getByRole('status').filter({ hasText: copyText(closureCopy.accountClosed) })).toBeVisible();
        expect(closureStateById(userId).accountState, 'the stored account is CLOSED').toBe('CLOSED');
      });

      await test.step('signing in again with the same password fails with the generic refusal', async () => {
        await signIn(page, k.username, k.password);
        await expect(page.getByRole('alert').filter({ hasText: copyText(closureCopy.authenticationFailed) })).toBeVisible();
        await expect(page, 'a refused sign-in stays on the sign-in page').toHaveURL(/\/sign-in/);
      });
    } finally {
      await testInfo.attach('duration', { body: `${Date.now() - started} ms`, contentType: 'text/plain' });
    }
  });
