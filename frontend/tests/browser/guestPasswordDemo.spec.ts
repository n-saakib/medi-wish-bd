import { execFileSync } from 'node:child_process';
import { appendFileSync, mkdirSync, mkdtempSync } from 'node:fs';
import path from 'node:path';
import { loseFirstResponse } from './accountRecoverySupport';
import { ApiSession, apiCustomer } from './apiSession';
import { expect } from './catalogSupport';
import { test } from './cartSupport';
import { stubClipboard } from './checkoutSupport';
import { guestOrdersLink, guestOrdersUi, seedGuestOrdersProduct } from './guestOrdersSupport';
import {
  commandAs, expectRegenerationError, expectRegenerationResponse, guestPasswordUi, isRegenerateRequest,
  placeRegenerationOrder, regenerateBody, regenerateInPage, regenerationAudit, syntheticNote,
} from './guestPasswordSupport';
import {
  credentialVersion, expectRefusedTrack, expectTracked, guestTrackingRoutes, trackOrder,
} from './guestTrackingSupport';
import { syntheticMobile } from './profileSupport';
import { staffOrderRoutes, storedOrderOf } from './staffOrdersSupport';
import { signIn, signedInModerator } from './support';

// Only this evidence-producing demo skips; the T5–T7 specs run without an evidence folder.
test.skip(!process.env.MEDI_WISH_DEMO_DIR, 'Set MEDI_WISH_DEMO_DIR to record the Ticket 45 demonstration');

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
 * Ticket 45 T8 demonstration (E2E-45-30): the plan's demo steps in the browser and API with synthetic values. Writes
 * `steps.txt` per browser project under `MEDI_WISH_DEMO_DIR` with the revision and one PASS line per step in fixed
 * phrases: never a Tracking Number, Order id, password, mobile or note.
 */
test('E2E-45-30 the guest password regeneration demo runs end to end', { tag: ['@t45', '@t45-T8', '@cross-44-45'] },
  async ({ page, actors, api, playwright, browser }, testInfo) => {
    test.setTimeout(600_000);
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

    const admin = await actors('admin');
    const product = await seedGuestOrdersProduct(admin);
    const mobile = syntheticMobile();
    const customer = await apiCustomer(api);
    const list = guestOrdersUi(page);
    const ui = guestPasswordUi(page);
    const clipboard = await stubClipboard(page);
    const guestContext = await browser.newContext();
    let mSession: ApiSession | null = null;
    try {
      // 1: a guest Order with its placement password.
      const order = await placeRegenerationOrder(playwright, product, mobile);
      record(1, 'guest order placed with its once-only placement password');

      // 2: M finds it through Guest orders and opens it.
      const m = await signedInModerator(page);
      mSession = await ApiSession.signIn(m);
      await expect(guestOrdersLink(page)).toBeVisible();
      await list.load(() => guestOrdersLink(page).click());
      await list.filterBy({ mobile });
      await expect(list.rowLink(order.trackingNumber)).toBeVisible();
      await list.rowLink(order.trackingNumber).click();
      await expect(page).toHaveURL(staffOrderRoutes.detailPage(order.orderId));
      await expect(ui.sectionHeading).toBeVisible();
      await expect(ui.sectionText).toBeVisible();
      record(2, 'moderator finds the guest order in the list and its detail shows the guest password section');

      // 3: a Not verified check is recorded; nothing changes and the old password still works.
      const notVerified = await regenerateInPage(page, { methods: ['CALLBACK'], outcome: 'NOT_VERIFIED', note: syntheticNote });
      await expectRegenerationResponse(notVerified.response, { outcome: 'NOT_VERIFIED', replayed: false, version: 1 });
      await expect(ui.notVerified).toBeVisible();
      expect(await ui.anyPassword(ui.dialog).count(), 'no password is shown for a not verified check').toBe(0);
      await ui.done.click();
      await expect(ui.dialog).toBeHidden();
      expect(credentialVersion(order.trackingNumber), 'the credential version is unchanged').toBe(1);
      const guest = await guestContext.newPage();
      await guest.goto(guestTrackingRoutes.formPage);
      await expectTracked(await trackOrder(guest, order.trackingNumber, order.password), storedOrderOf(order.trackingNumber),
        order.placedAt);
      record(3, 'not verified check recorded without a password change and the old password still opens the order');

      // 4: a Verified regeneration shows the new password once; Copy writes it; Done clears it.
      const verified = await regenerateInPage(page, { methods: ['PRODUCTS', 'ADDRESS'], outcome: 'VERIFIED', note: syntheticNote });
      const answered = await expectRegenerationResponse(verified.response, { outcome: 'VERIFIED', replayed: false, version: 2 });
      const fresh = answered.password!;
      expect(fresh === order.password, 'the password is a new one').toBe(false);
      await expect(ui.shownOnce).toBeVisible();
      await ui.copy.click();
      await expect(ui.copied).toBeVisible();
      expect(clipboard.writes.length === 1 && clipboard.writes[0] === fresh, 'Copy wrote exactly the password').toBe(true);
      await ui.done.click();
      await expect(ui.dialog).toBeHidden();
      expect((await page.locator('body').innerText()).includes(fresh), 'the page no longer shows the password').toBe(false);
      record(4, 'verified regeneration shows the new password once, copy works and done clears it');

      // 5: the guest tracks with the new password; the old one fails.
      await guest.goto(guestTrackingRoutes.formPage);
      await expectRefusedTrack(await trackOrder(guest, order.trackingNumber, order.password), 401);
      await expectTracked(await trackOrder(guest, order.trackingNumber, fresh), storedOrderOf(order.trackingNumber), order.placedAt);
      record(5, 'new password opens the order for the guest and the old password is refused');

      // 6: a retry of the same command is a replay without a password.
      const replay = await expectRegenerationResponse(
        await commandAs(mSession, order.orderId, regenerateBody(1, { commandId: verified.sent.commandId })),
        { outcome: 'VERIFIED', replayed: true, version: 2, commandId: verified.sent.commandId });
      expect(replay.password === null, 'a replay carries no password').toBe(true);
      record(6, 'retry of the same command is a replay with no password and no second change');

      // 7: a lost answer shows the retry message, then the replay message in the dialog.
      await loseFirstResponse(page, isRegenerateRequest);
      await ui.regenerate.click();
      await expect(ui.dialog).toBeVisible();
      await ui.method('OTHER').check();
      await ui.note.fill(syntheticNote);
      await ui.outcome('VERIFIED').check();
      await ui.record.click();
      await expect(ui.uncertain).toBeVisible();
      await expect(ui.dialog, 'the dialog stays open after an unconfirmed answer').toBeVisible();
      await ui.record.click();
      await expect(ui.replayed).toBeVisible();
      expect(await ui.anyPassword(ui.dialog).count(), 'a replay shows no password').toBe(0);
      await ui.done.click();
      await expect(ui.dialog).toBeHidden();
      await page.unrouteAll({ behavior: 'ignoreErrors' });
      record(7, 'lost answer keeps the dialog open and the retry shows the replay message without a password');

      // 8: the audit holds no secret, and a Customer is refused in the browser and the API.
      const audit = regenerationAudit(order.orderId, [order.password, fresh]);
      expect(audit.holdsSecret, 'no audit row holds a password').toBe(false);
      expect(audit.notVerified, 'one not verified row').toBe(1);
      expect(audit.verified, 'two verified rows').toBe(2);
      await expectRegenerationError(await commandAs(customer.session, order.orderId, regenerateBody(3)), 403, 'ACCESS_DENIED');
      const customerPage = await (await browser.newContext()).newPage();
      try {
        await signIn(customerPage, customer.user.username, customer.user.password);
        await expect(customerPage).toHaveURL('/account');
        await customerPage.goto(staffOrderRoutes.detailPage(order.orderId));
        await expect(customerPage, 'a Customer is sent to the account page').toHaveURL('/account');
        await expect(guestPasswordUi(customerPage).sectionHeading, 'a Customer sees no Guest password section').toHaveCount(0);
      } finally {
        await customerPage.context().close();
      }
      record(8, 'audit holds no secret and a customer is turned away in the browser and refused with forbidden');
    } finally {
      await guestContext.close();
      await mSession?.dispose();
      await customer.session.dispose();
    }
  });
