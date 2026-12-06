import { execFileSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { appendFileSync, mkdirSync, mkdtempSync } from 'node:fs';
import path from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import {
  checkDialog, chipPattern, completeRecovery, expectRecoveryError, fillCheckDialog, looseCopy, newPassword,
  openRecoveryCard, otherCode, recordCheck, recoverForm, recoveryCard, recoveryCopy, recoveryErrorMessages,
  recoveryOverview,
} from './accountRecoverySupport';
import { apiStaff } from './apiSession';
import { signInByApi, storedProfile } from './profileSupport';
import { register, signIn, signedInAdmin, syntheticCustomer } from './support';

// Only this evidence-producing demo skips; the T5–T7 specs run without an evidence folder.
test.skip(!process.env.MEDI_WISH_DEMO_DIR, 'Set MEDI_WISH_DEMO_DIR to record the Ticket 07 demonstration');
test.describe.configure({ mode: 'serial' });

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

test('E2E-07-40 the plan §1 demo script runs end to end in two browsers', { tag: ['@t07', '@t07-T8'] },
  async ({ page, browser, request }, testInfo) => {
    test.setTimeout(300_000);
    const root = process.env.MEDI_WISH_DEMO_DIR!;
    expect(path.isAbsolute(root), 'MEDI_WISH_DEMO_DIR must be an absolute path').toBe(true);
    const project = path.join(root, testInfo.project.name);
    mkdirSync(project, { recursive: true });
    const directory = mkdtempSync(path.join(project, 'run-'));
    const rev = revision();
    // Evidence lines hold the revision, the step and an observed result in fixed words: never a code, password or contact.
    const record = (step: number, observed: string) => appendFileSync(path.join(directory, 'steps.txt'),
      `${new Date().toISOString()} revision=${rev} step=${step} result=PASS observed=${observed}\n`, 'utf8');

    const demo = syntheticCustomer(`recover_demo.${randomBytes(3).toString('hex')}`);
    const customerContext = await browser.newContext();
    const visitorContext = await browser.newContext();
    try {
      const secondBrowser = await customerContext.newPage();
      await register(secondBrowser, demo);
      const targetId = storedProfile(demo.username).id;
      const contactsBefore = storedProfile(demo.username);
      const admin = await signedInAdmin(page);
      const ui = checkDialog(page);
      const signedIn = secondBrowser.getByRole('heading', { level: 1, name: 'Your account', exact: true });

      // 1: the card shows no checks yet.
      await openRecoveryCard(page, targetId);
      await expect(recoveryCard(page)).toContainText(looseCopy(recoveryCopy.card.empty));
      record(1, 'card shows no recovery checks yet');

      // 2: "Couldn't confirm" changes nothing: the old password still signs in, the second browser stays signed in.
      await ui.start.click();
      await fillCheckDialog(page, { method: 'VIDEO_CALL', outcome: 'NOT_VERIFIED', password: admin.password });
      await ui.save.click();
      await expect(ui.dialog.getByText(looseCopy(recoveryCopy.dialog.notVerified))).toBeVisible();
      await expect(ui.code).toHaveCount(0);
      await ui.done.click();
      expect((await signInByApi(request, demo.username, demo.password)).status(), 'the old password still signs in').toBe(200);
      await secondBrowser.reload();
      await expect(secondBrowser).toHaveURL('/account');
      await expect(signedIn, 'the second browser restores its session').toBeVisible();
      record(2, 'not-confirmed check recorded; old password works; second browser still signed in');

      // 3: "Identity confirmed" shows the username and the code once; after Done and a reload only the chip shows.
      await ui.start.click();
      await fillCheckDialog(page, { method: 'VIDEO_CALL', outcome: 'VERIFIED', password: admin.password });
      await ui.save.click();
      await expect(ui.code).toBeVisible();
      await expect(ui.dialog, 'the dialog names the username').toContainText(demo.username);
      const code = (await ui.code.textContent())!.trim();
      await ui.done.click();
      await page.reload();
      await expect(recoveryCard(page).getByText(chipPattern)).toBeVisible();
      expect((await page.content()).includes(code), 'the code is gone after a reload').toBe(false);
      record(3, 'code shown once; after reload only the expiry chip shows');

      // 4: a fresh browser follows Forgot? to /recover-access; a wrong code is refused, the right one changes the password.
      const replacement = newPassword();
      const visitor: Page = await visitorContext.newPage();
      const form = recoverForm(visitor);
      await visitor.goto('/sign-in');
      await visitor.getByRole('link', { name: recoveryCopy.forgot, exact: true }).click();
      await expect(visitor).toHaveURL('/recover-access');
      await form.username.fill(demo.username);
      await form.code.fill(otherCode(code));
      await form.password.fill(replacement);
      await form.submit.click();
      await expect(form.codeInvalid).toBeVisible();
      await form.code.fill(code);
      await form.password.fill(replacement);
      await form.submit.click();
      await expect(form.success).toBeVisible();
      record(4, 'wrong code refused; right code changed the password');

      // 5: the second browser is signed out; the old password and the same code fail; contacts unchanged; new password works.
      await secondBrowser.goto('/account');
      await expect(secondBrowser).toHaveURL('/sign-in');
      await expectRecoveryError(await signInByApi(request, demo.username, demo.password), 401, 'AUTHENTICATION_FAILED');
      await expectRecoveryError(await completeRecovery(request, { username: demo.username, recoveryCode: code,
        newPassword: newPassword() }), 400, 'RECOVERY_CODE_INVALID', recoveryErrorMessages.RECOVERY_CODE_INVALID);
      const contactsAfter = storedProfile(demo.username);
      expect(contactsAfter.mobile === contactsBefore.mobile && contactsAfter.email === contactsBefore.email,
        'contacts unchanged').toBe(true);
      await signIn(visitor, demo.username, replacement);
      await expect(visitor).toHaveURL('/account');
      record(5, 'second browser signed out; old password and used code fail; contacts unchanged; new password signs in');

      // 6: a Moderator is refused on both Admin routes.
      const moderator = await apiStaff(request, 'MODERATOR');
      try {
        await expectRecoveryError(await recoveryOverview(moderator.session, targetId), 403, 'ACCESS_DENIED');
        await expectRecoveryError(await recordCheck(moderator.session, targetId,
          { method: 'IN_PERSON', outcome: 'VERIFIED', password: moderator.user.password }), 403, 'ACCESS_DENIED');
      } finally {
        await moderator.session.dispose();
      }
      record(6, 'moderator refused with 403 on both admin routes');
    } finally {
      await visitorContext.close();
      await customerContext.close();
    }
  });
