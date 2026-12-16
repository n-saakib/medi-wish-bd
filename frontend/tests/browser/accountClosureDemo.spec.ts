import { execFileSync } from 'node:child_process';
import { appendFileSync, mkdirSync, mkdtempSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import {
  closeInPage, closingFixture, closureCopy, closureFingerprint, closureRoutes, closureState, closureUi,
  expectAddressesClosing, expectCartClosing, expectCheckoutClosing, expectClosureView, expectFingerprint,
  expectProfileClosing, newStaleTabs, openStaleTabs, reopenClosure, submitStaleTabs,
} from './accountClosureSupport';
import { newPassword, recordCheck, recoverForm } from './accountRecoverySupport';
import { apiStaff } from './apiSession';
import { test, waitForHydration } from './cartSupport';
import { cancelInPage, expectCancelledDetail, openCustomerOrder } from './cancellationSupport';
import { expect } from './catalogSupport';
import { settledGoto, userContext } from './dispatchSupport';
import { guestTrackingRoutes, trackOrder } from './guestTrackingSupport';
import { holdsAny, orderHistoryRoutes } from './orderHistorySupport';
import { storedProfile } from './profileSupport';
import { refundRequestUi, refundRows, syntheticRefundReason } from './refundSupport';
import { completeLogLines } from './storefrontSupport';
import { signIn } from './support';
import { apiLogPath, frontendUrl } from './testApi';

// Only this evidence-producing demo skips; the T5-T7 specs run without an evidence folder.
test.skip(!process.env.MEDI_WISH_DEMO_DIR, 'Set MEDI_WISH_DEMO_DIR to record the Ticket 46 demonstration');

/** The checked-out revision, with a marker when the working tree has changes; `unknown` when git is unavailable. */
function revision(): string {
  try {
    const head = execFileSync('git', ['rev-parse', '--short', 'HEAD'], { encoding: 'utf8' }).trim();
    const dirty = execFileSync('git', ['status', '--porcelain'], { encoding: 'utf8' }).trim() !== '';
    return dirty ? `${head}+working-changes` : head;
  } catch {
    return 'unknown';
  }
}

/**
 * Ticket 46 T8 demonstration (E2E-46-30): a request with open work; the closing state on each account page; a cancel and
 * a refund request on existing Orders; a stale second-session tab refused; recovery that keeps the closure; a guest Order
 * tracked; the API log. Writes `steps.txt` per browser
 * project under `MEDI_WISH_DEMO_DIR` with the revision and one PASS line per step in fixed phrases: never a password,
 * Tracking Number, id, mobile, address, name or product.
 *
 * Written test-first on 2026-12-16. Before the feature it fails at step 1: `/account` has no **Close account** link.
 */
test('E2E-46-30 the account closure demo runs end to end', { tag: ['@t46', '@t46-T8'] },
  async ({ browser, page, actors, api, playwright }, testInfo) => {
    test.setTimeout(900_000);
    const root = process.env.MEDI_WISH_DEMO_DIR!;
    expect(path.isAbsolute(root), 'MEDI_WISH_DEMO_DIR must be an absolute path').toBe(true);
    const fromRepository = path.relative(path.resolve(import.meta.dirname, '../../..'), root);
    expect(fromRepository.startsWith('..') || path.isAbsolute(fromRepository),
      'MEDI_WISH_DEMO_DIR must be outside the repository').toBe(true);
    const project = path.join(root, testInfo.project.name);
    mkdirSync(project, { recursive: true });
    const directory = mkdtempSync(path.join(project, 'run-'));
    const rev = revision();
    const record = (step: number, observed: string) => appendFileSync(path.join(directory, 'steps.txt'),
      `${new Date().toISOString()} revision=${rev} step=${step} result=PASS observed=${observed}\n`, 'utf8');
    const logOffset = statSync(apiLogPath).size;

    const f = await closingFixture({ api, actors, playwright });
    const { k } = f;
    const admin = await apiStaff(api, 'ADMIN');
    const ui = closureUi(page);
    const visitor = await browser.newContext({ baseURL: frontendUrl });
    const guest = await browser.newContext({ baseURL: frontendUrl });
    const s2 = await userContext(browser, k);
    const secrets = [k.password, k.mobile, k.email, f.placed.trackingNumber, f.guest.trackingNumber, f.guest.password];
    try {
      // The second session's three tabs are opened while the account is still active.
      const tabs = await newStaleTabs(s2.context, s2.page);
      const typed = await openStaleTabs(tabs);
      secrets.push(typed.address.addressLine, typed.address.mobile);

      // 1: a request with open work, from the Close account link.
      const before = closureFingerprint(k.username);
      await signIn(page, k.username, k.password);
      await expect(page).toHaveURL(closureRoutes.account);
      await page.getByRole('main').getByRole('link', { name: closureCopy.closeAccount, exact: true }).click();
      await expect(ui.heading).toBeVisible();
      await expect(ui.openWork(f.openItems)).toBeVisible();
      await waitForHydration(ui.password);
      await expectClosureView(await closeInPage(page, k.password), { state: 'CLOSURE_REQUESTED', openItems: f.openItems });
      await expect(ui.requested(f.openItems)).toBeFocused();
      expect(closureState(k.username).closureRequestedAt, 'the request time is set').not.toBeNull();
      record(1, 'closure-requested-with-open-work');

      // 2: the closing state on each account page.
      await reopenClosure(page);
      await expect(ui.requested(f.openItems)).toBeVisible();
      await expectProfileClosing(page);
      await expectAddressesClosing(page);
      await expectCartClosing(page, [f.products.flagged.name, f.products.plain.name]);
      await expectCheckoutClosing(page);
      expectFingerprint(closureFingerprint(k.username), before, 'only the account state and time changed');
      record(2, 'closing-state-on-every-account-page');

      // 3: an existing Order is still cancelled and another is refund-requested from its detail; the open count follows.
      await openCustomerOrder(page, f.placed, 'SELF_SERVICE');
      await expectCancelledDetail(await cancelInPage(page), f.placed);
      await reopenClosure(page);
      await expect(ui.requested(f.openItems - 1)).toBeVisible();
      await settledGoto(page, orderHistoryRoutes.detailPage(f.settled.orderId));
      const refund = refundRequestUi(page);
      await expect(refund.requestButton).toBeVisible();
      await refund.open();
      expect((await refund.submit(syntheticRefundReason())).status(), 'the refund request').toBe(200);
      await expect(refund.chipRequested).toBeVisible();
      expect(refundRows(f.settled.trackingNumber).map((row) => row.state)).toEqual(['PENDING_REVIEW']);
      await reopenClosure(page);
      await expect(ui.requested(f.openItems)).toBeVisible();
      record(3, 'existing-orders-cancelled-and-refund-requested-and-count-follows');

      // 4: the second session's stale tabs are refused with the closing answer.
      expect(await submitStaleTabs(tabs), 'each stale command is refused').toEqual([409, 409, 409]);
      record(4, 'stale-tabs-refused');

      // 5: recovery keeps the closure and the request time.
      const requestedAt = closureState(k.username).closureRequestedAt;
      const issued = await recordCheck(admin.session, storedProfile(k.username).id, {
        method: 'VIDEO_CALL', outcome: 'VERIFIED', password: admin.user.password,
      });
      expect(issued.status(), 'the recovery check').toBe(200);
      const code = ((await issued.json()) as { recoveryCode: string }).recoveryCode;
      const password = newPassword();
      secrets.push(password);
      const form = recoverForm(await visitor.newPage());
      await form.main.page().goto('/recover-access');
      await form.username.fill(k.username);
      await form.code.fill(code);
      await form.password.fill(password);
      await form.submit.click();
      await expect(form.success).toBeVisible();
      await signIn(page, k.username, password);
      await reopenClosure(page);
      await expect(ui.requested(f.openItems)).toBeVisible();
      expect(closureState(k.username).closureRequestedAt, 'the request time is unchanged').toBe(requestedAt);
      record(5, 'recovery-keeps-the-closure');

      // 6: a guest Order with the Customer's mobile is still tracked.
      const gPage = await guest.newPage();
      await settledGoto(gPage, guestTrackingRoutes.formPage);
      const tracked = await trackOrder(gPage, f.guest.trackingNumber, f.guest.password);
      expect(tracked.current?.status(), 'the guest read').toBe(200);
      record(6, 'guest-order-tracked');

      // 7: the API log holds no password, mobile, email or Tracking Number.
      const slice = completeLogLines(readFileSync(apiLogPath).subarray(logOffset).toString('utf8'));
      expect(holdsAny(slice, secrets), 'the API log is clean').toBe(false);
      record(7, 'log-clean');
    } finally {
      await s2.context.close();
      await guest.close();
      await visitor.close();
    }
  });
