import { isDeepStrictEqual } from 'node:util';
import { expect, test, type APIRequestContext, type BrowserContext, type Locator, type Page } from '@playwright/test';
import {
  anyTimeCopy, chipPattern, checkDialog, checkPosts, codePattern, completeRecovery, completionPath, completionPosts,
  expectDialogError,
  expectFieldError, expectRecoveryError, fillCheckDialog, formatDateTime, historyKeys, historyOutcomes, holdNext,
  isRecoveryRoute, liveCode, looseCopy, newPassword, openRecoveryCard, openRecoveryHistory, otherCode, overviewKeys,
  passwordAttemptRow, passwordFingerprint, recordCheck, recordPage, recoverForm, recoveryAuditRows, recoveryCard,
  recoveryCheckRows, recoveryCheckRowsById, recoveryCopy, recoveryErrorMessages, recoveryOverview, recoveryTarget,
  shownCode, submitCheck, type CheckResult, type RecordedCall,
} from './accountRecoverySupport';
import { deleteUser } from './adminProfileSupport';
import { AddressApi, storedAddresses, syntheticAddress } from './addressSupport';
import {
  ApiSession, apiCustomer, apiStaff, apiSuperAdmin, changeRole, expectActive, expectRevoked, readUserRoles,
} from './apiSession';
import {
  copy as profileCopy, encodedForms, expectError, ProfileApi, setAccountState, signInByApi, storedProfile,
  syntheticFullName, syntheticMobile, urlScanText,
} from './profileSupport';
import { registerThroughApi, signIn, signedInAdmin } from './support';
import { apiUrl, frontendUrl, grantRole, makeSuperAdmin, removeRole, sessionStates, tableFingerprints } from './testApi';

/**
 * Ticket 07 in the browser: integration, cross-story journeys and the page states of the Admin Account recovery card,
 * its check dialog and `/recover-access` (e2e plan, T5: E2E-07-01 to 04 and 06 to 09; 05 is retired). Contract names
 * and labels come from implementation plan §0 and §4.8 through `accountRecoverySupport.ts`. Synthetic data only; no
 * assertion message prints a code, password or contact.
 */
const t5 = ['@t07', '@t07-T5'];

/** Existing copy from earlier stories that these journeys meet. */
const expiredMessage = 'Your session has expired. Please sign in again.';
const signInFailed = 'Those details don’t match an account.';
const notFoundMessage = 'This user could not be found.';
const closureChip = 'Closure requested';

/** Routes the feature must never call: no reset, MFA, emailed-code or mobile-change flow (AC4, Ticket 62). */
const forbiddenRoutes = ['/api/auth/password-reset/', '/api/auth/mfa/', '/api/user/me/email-verification',
  '/api/user/me/mobile-change'];

/** A control that would mean an OTP, emailed code or authenticator step, which this ticket must not have. */
const oneTimeControl = /(otp|one[- ]time|authenticator|send (a |the )?code|e-?mail(ed)? code|verification code)/i;

/** The forms a code may take in text: as shown, without dashes, and lower case. */
function codeForms(code: string): string[] {
  const bare = code.replace(/-/g, '');
  return [code, bare, code.toLowerCase(), bare.toLowerCase()];
}

/** A registered Customer (optionally given a staff role) and their User id. */
async function plainUser(request: APIRequestContext, role?: 'ADMIN' | 'MODERATOR' | 'DELIVERY_PERSON') {
  const user = await registerThroughApi(request);
  if (role) grantRole(user.username, role);
  return { user, id: storedProfile(user.username).id };
}

/** A confirmed check recorded through the API; returns its result with the live code. */
async function issueThroughApi(admin: ApiSession, userId: string): Promise<CheckResult> {
  const response = await recordCheck(admin, userId, { method: 'VIDEO_CALL', outcome: 'VERIFIED', password: admin.user.password });
  expect(response.status(), 'the API check status').toBe(200);
  const result = await response.json() as CheckResult;
  expect(codePattern.test(result.recoveryCode ?? ''), 'the API check issued a code').toBe(true);
  return result;
}

/** Issues a confirmed check in the browser and returns the shown code. */
async function issueInBrowser(page: Page, password: string): Promise<string> {
  await submitCheck(page, { method: 'VIDEO_CALL', outcome: 'VERIFIED', password });
  return shownCode(page);
}

/** The result of a recorded check `POST` that answered 200. */
function checkResult(call: RecordedCall): CheckResult {
  expect(call.status, 'the check POST status').toBe(200);
  return JSON.parse(call.text) as CheckResult;
}

/** No code-like text anywhere in `scope`. */
async function expectNoCodeShown(scope: Locator): Promise<void> {
  await expect(scope.getByText(/[0-9A-Z]{4}-[0-9A-Z]{4}-[0-9A-Z]{4}/), 'no code is shown').toHaveCount(0);
}

/** None of the codes, in any form, is in the page's DOM, hidden elements and attributes included. */
async function expectCodesGone(page: Page, codes: string[], step: string): Promise<void> {
  const html = await page.content();
  for (const code of codes) {
    expect(codeForms(code).some((form) => html.includes(form)), `a code left in the DOM after ${step}`).toBe(false);
  }
}

/** No OTP, emailed-code, authenticator or "send code" control in `scope`. */
async function expectNoOneTimeControls(scope: Locator, where: string): Promise<void> {
  for (const role of ['button', 'link', 'textbox', 'checkbox', 'radio'] as const) {
    await expect(scope.getByRole(role, { name: oneTimeControl }), `no one-time-code ${role} on ${where}`).toHaveCount(0);
  }
}

/** The `MW_REFRESH` cookie value of a context, or undefined; the cookie's path is `/api/auth`. */
async function refreshCookie(context: BrowserContext): Promise<string | undefined> {
  return (await context.cookies(`${apiUrl}/api/auth/refresh`)).find(({ name }) => name === 'MW_REFRESH')?.value;
}

test.describe('in a browser outside Asia/Dhaka', () => {
  test.use({ timezoneId: 'America/Los_Angeles' });

  test('E2E-07-01 An Admin confirms identity and the Customer recovers access in the browser',
    { tag: [...t5, '@cross-03-07', '@cross-11-07', '@cross-12-07', '@cross-13-07'] }, async ({ page, browser, request }) => {
      test.setTimeout(240_000);
      const target = await recoveryTarget(request);
      const customer = target.user;
      const before = { profile: storedProfile(customer.username), addresses: storedAddresses(customer.username),
        fingerprint: passwordFingerprint(customer.username) };
      const control = await apiCustomer(request);
      const s2 = await ApiSession.signIn(customer);
      const adminRecorder = recordPage(page);
      const admin = await signedInAdmin(page);
      const customerContext = await browser.newContext({ baseURL: frontendUrl });
      const visitorContext = await browser.newContext({ baseURL: frontendUrl });
      try {
        const customerPage = await customerContext.newPage();
        const customerRecorder = recordPage(customerPage);
        await signIn(customerPage, customer.username, customer.password);
        await expect(customerPage).toHaveURL('/account');

        // Step 1: the Ticket 13 cards and the recovery card with an empty history.
        await openRecoveryCard(page, target.id);
        await expect(page.getByRole('region', { name: 'Profile', exact: true })).toBeVisible();
        await expect(page.getByRole('region', { name: 'Addresses', exact: true })).toBeVisible();
        await expect(recoveryCard(page)).toContainText(looseCopy(recoveryCopy.card.empty));

        // Step 2: the dialog shows the D4 guidance and no one-time-code control.
        const ui = checkDialog(page);
        const dialog = ui.dialog;
        await ui.start.click();
        await expect(dialog.getByText(looseCopy(recoveryCopy.dialog.guidance))).toBeVisible();
        await expectNoOneTimeControls(dialog, 'the check dialog');
        await fillCheckDialog(page, { method: 'VIDEO_CALL', outcome: 'VERIFIED', password: admin.password });
        await ui.save.click();

        // Step 3: the issued view; the chip after Done shows the expiry in Asia/Dhaka, not the browser's Los Angeles zone.
        const code = await shownCode(page);
        await adminRecorder.settled();
        const posts = checkPosts(adminRecorder.calls);
        expect(posts.length, 'one check POST').toBe(1);
        const result = checkResult(posts[0]);
        expect(result.replayed, 'the first check is not a replay').toBe(false);
        expect(result.recoveryCode === code, 'the shown code is the issued code').toBe(true);
        expect(Date.parse(result.codeExpiresAt!) - Date.parse(result.recordedAt), 'the code lifetime').toBe(30 * 60_000);
        await expect(dialog).toContainText(customer.username);
        await expect(dialog.getByText(anyTimeCopy(recoveryCopy.dialog.issuedText))).toBeVisible();
        await ui.done.click();
        await expect(dialog).toBeHidden();

        // After Done: the chip (plan §4.8: `formatDateTime`, Asia/Dhaka) and the history row, never the code.
        await expect(recoveryCard(page).getByText(looseCopy(recoveryCopy.card.chip(formatDateTime(result.codeExpiresAt!)))))
          .toBeVisible();
        const history = await openRecoveryHistory(page);
        await expect(historyOutcomes(history, 'VERIFIED')).toHaveCount(1);
        for (const text of [admin.username, recoveryCopy.methods.VIDEO_CALL]) await expect(history).toContainText(text);
        await expectCodesGone(page, [code], 'Done');

        // Step 4: a fresh visitor follows Forgot? and completes with normalized input.
        const visitor = await visitorContext.newPage();
        const visitorRecorder = recordPage(visitor);
        await visitor.goto('/sign-in');
        await expectNoOneTimeControls(visitor.getByRole('main'), '/sign-in');
        await visitor.getByRole('link', { name: recoveryCopy.forgot, exact: true }).click();
        await expect(visitor).toHaveURL('/recover-access');
        const form = recoverForm(visitor);
        await expect(form.heading).toBeVisible();
        await expectNoOneTimeControls(form.main, '/recover-access');
        const typedCode = code.replace(/-/g, '').toLowerCase().replace(/(.{4})(?=.)/g, '$1 ');
        const password = newPassword();
        await form.username.fill(`${customer.username.toUpperCase()} `);
        await form.code.fill(typedCode);
        await form.password.fill(password);
        expect((await s2.refresh()).status(), 'S2 refreshes just before completion').toBe(200);
        await form.submit.click();
        await expect(form.success).toBeVisible();

        // Step 5: S2 is revoked at once.
        await expectRevoked(s2);
        await expect(form.successText).toBeVisible();
        await expect(form.main.getByRole('link')).toHaveCount(1);
        await expect(form.signIn).toBeVisible();
        await expect(form.main.locator('form')).toHaveCount(0);
        const successHtml = await visitor.content();
        expect([typedCode, ...codeForms(code), password].some((value) => successHtml.includes(value)),
          'a code or password left in the DOM after success').toBe(false);
        await expectNoOneTimeControls(form.main, 'the recovery success');

        // Step 6: the Customer's open browser is signed out (Ticket 03).
        await customerPage.reload();
        await expect(customerPage).toHaveURL('/sign-in');
        await expect(customerPage.getByRole('status').filter({ hasText: expiredMessage })).toBeVisible();

        // Step 7: the old password fails, the new one signs in; the new session refreshes and rotates.
        await signIn(visitor, customer.username, customer.password);
        await expect(visitor.getByRole('alert').filter({ hasText: signInFailed })).toBeVisible();
        await signIn(visitor, customer.username, password);
        await expect(visitor).toHaveURL('/account');
        const firstCookie = await refreshCookie(visitorContext);
        expect(firstCookie, 'the new session has a refresh cookie').toBeDefined();
        await visitor.reload();
        await expect(visitor).toHaveURL('/account');
        await expect.poll(async () => await refreshCookie(visitorContext) !== firstCookie, 'the refresh cookie rotates')
          .toBe(true);
        await expectActive(control.session);

        // Step 8: A's reloaded card shows the used code and no chip.
        await openRecoveryCard(page, target.id);
        const usedHistory = await openRecoveryHistory(page);
        await expect(historyOutcomes(usedHistory, 'VERIFIED')).toHaveCount(1);
        await expect(usedHistory).toContainText(anyTimeCopy(recoveryCopy.card.codeUsed));
        expect(recoveryCheckRows(customer.username)[0]?.completedAt != null, 'the check is completed').toBe(true);
        await expect(recoveryCard(page).getByText(chipPattern)).toHaveCount(0);

        // Recorded calls.
        await Promise.all([adminRecorder.settled(), customerRecorder.settled(), visitorRecorder.settled()]);
        expect(completionPosts(visitorRecorder.calls).map(({ status }) => status), 'the completion POST').toEqual([204]);
        expect(visitorRecorder.calls.some((call) => call.path === '/api/auth/refresh' && call.status === 200),
          'the new session refreshed').toBe(true);
        const everyCall = [...adminRecorder.calls, ...customerRecorder.calls, ...visitorRecorder.calls];
        expect(everyCall.filter((call) => forbiddenRoutes.some((route) => call.path.startsWith(route))).map(({ path }) => path),
          'no reset, MFA or contact-verification request').toEqual([]);

        // Database, before step 9.
        const states = sessionStates(customer.username);
        expect(states.at(-1), 'the new session is active').toBe('active');
        expect(states.slice(0, -1).every((state) => state === 'account-recovery'), 'earlier sessions are revoked').toBe(true);
        expect(passwordFingerprint(customer.username) !== before.fingerprint, 'the password changed').toBe(true);
        expect(isDeepStrictEqual(storedProfile(customer.username), before.profile), 'the profile is unchanged').toBe(true);
        expect(isDeepStrictEqual(storedAddresses(customer.username), before.addresses), 'the addresses are unchanged')
          .toBe(true);
        expect(recoveryCheckRows(customer.username)).toEqual([expect.objectContaining({
          outcome: 'VERIFIED', actor: admin.username, target: customer.username, requestId: posts[0].requestId,
          codeHashIsNull: true,
        })]);
        const audits = recoveryAuditRows(customer.username).map(({ eventType }) => eventType);
        expect(audits.filter((type) => type === 'ACCOUNT_RECOVERY_COMPLETED')).toHaveLength(1);
        expect(audits.filter((type) => type === 'ACCOUNT_RECOVERY_CODE_FAILED')).toHaveLength(0);

        // Step 9: contacts change in the profile with the new password only (Ticket 11, R3).
        await visitor.goto('/account/profile');
        await expect(visitor.getByRole('heading', { level: 1, name: 'Profile' })).toBeVisible();
        const mobile = visitor.getByRole('textbox', { name: 'Mobile', exact: true });
        const currentPassword = visitor.getByLabel('Current password', { exact: true });
        const save = visitor.getByRole('button', { name: 'Save changes', exact: true });
        const changedMobile = syntheticMobile();
        await mobile.fill(changedMobile);
        await currentPassword.fill(customer.password);
        await save.click();
        await expectFieldError(currentPassword, profileCopy.currentPasswordRequired);
        expect(storedProfile(customer.username).mobile === before.profile.mobile, 'the old password changes nothing').toBe(true);
        await currentPassword.fill(password);
        await save.click();
        await expect(visitor.getByRole('status').filter({ hasText: profileCopy.profileSaved })).toBeVisible();
        expect(storedProfile(customer.username).mobile === changedMobile, 'the new password saves the mobile').toBe(true);
      } finally {
        await Promise.all([customerContext.close(), visitorContext.close(), s2.dispose(), control.session.dispose()]);
      }
    });
});

test('E2E-07-02 "Couldn\'t confirm" records the check and changes nothing else', { tag: t5 },
  async ({ page, request }) => {
    const target = await recoveryTarget(request);
    const customer = target.user;
    const sessions = [await ApiSession.signIn(customer), await ApiSession.signIn(customer)];
    const adminB = await apiStaff(request, 'ADMIN');
    try {
      const earlier = await issueThroughApi(adminB.session, target.id);
      const recorder = recordPage(page);
      const admin = await signedInAdmin(page);
      await openRecoveryCard(page, target.id);
      const liveBefore = liveCode(customer.username);
      expect(liveBefore, 'B’s code is live').not.toBeNull();

      // Step 1.
      const excluded = ['account_recovery_checks', 'current_password_attempt_limits', 'admin_profile_access_events',
        'user_sessions', 'user_session_refresh_tokens'];
      const fingerprints = tableFingerprints(excluded);

      // Step 2.
      await submitCheck(page, { method: 'IN_PERSON', outcome: 'NOT_VERIFIED', password: admin.password });
      const { dialog, done } = checkDialog(page);
      await expect(dialog.getByText(looseCopy(recoveryCopy.dialog.notVerified))).toBeVisible();
      await expectNoCodeShown(dialog);
      await done.click();
      await expect(dialog).toBeHidden();
      const history = await openRecoveryHistory(page);
      await expect(historyOutcomes(history, 'NOT_VERIFIED')).toHaveCount(1);
      await expect(historyOutcomes(history, 'VERIFIED')).toHaveCount(1);
      for (const text of [recoveryCopy.methods.IN_PERSON, admin.username, adminB.user.username]) {
        await expect(history).toContainText(text);
      }
      await expect(recoveryCard(page).getByText(looseCopy(recoveryCopy.card.chip(formatDateTime(earlier.codeExpiresAt!)))))
        .toBeVisible();

      await recorder.settled();
      const [post] = checkPosts(recorder.calls);
      const result = checkResult(post);
      expect(result.outcome === 'NOT_VERIFIED' && result.recoveryCode === null && result.codeExpiresAt === null
        && result.replayed === false, 'the not-verified result carries no code').toBe(true);

      expect(tableFingerprints(excluded), 'no other table changed').toEqual(fingerprints);
      expect(sessionStates(customer.username).every((state) => state === 'active'), 'C’s sessions stay active').toBe(true);
      for (const session of sessions) await expectActive(session);
      const liveAfter = liveCode(customer.username);
      expect(liveAfter, 'B’s code is still live').not.toBeNull();
      expect(liveAfter!.wrongCodes).toBe(liveBefore!.wrongCodes);
      expect(liveAfter!.expiresInMs).toBeLessThanOrEqual(liveBefore!.expiresInMs);
      const checks = recoveryCheckRows(customer.username);
      expect(checks).toHaveLength(2);
      expect(checks[1]).toMatchObject({ outcome: 'NOT_VERIFIED', codeHashIsNull: true, actor: admin.username });
      expect(checks[0]).toMatchObject({ outcome: 'VERIFIED', codeHashIsNull: false });

      // The old password still signs in, and B's code still completes.
      expect((await signInByApi(request, customer.username, customer.password)).status(), 'the old password').toBe(200);
      expect((await completeRecovery(request, { username: customer.username, recoveryCode: earlier.recoveryCode!,
        newPassword: newPassword() })).status(), 'B’s code completes').toBe(204);
    } finally {
      await Promise.all([...sessions.map((session) => session.dispose()), adminB.session.dispose()]);
    }
  });

test('E2E-07-03 Role changes from Ticket 08 take effect on recovery', { tag: [...t5, '@cross-08-07'] },
  async ({ page, browser, request }) => {
    test.setTimeout(240_000);
    const owner = await apiSuperAdmin(request);
    const adminA = await signedInAdmin(page);
    const sessionA = await ApiSession.signIn(adminA);
    const c = await recoveryTarget(request);
    const d = await plainUser(request);
    const d2 = await plainUser(request);
    const m = await plainUser(request, 'MODERATOR');
    const contextB = await browser.newContext({ baseURL: frontendUrl });
    const recorder = recordPage(page);
    try {
      await changeRole(owner.session, m.id, 'CUSTOMER', (await readUserRoles(owner.session, m.id)).rolesVersion);
      const issued = await issueThroughApi(sessionA, c.id);
      const fingerprint = passwordFingerprint(c.user.username);

      // Steps 1 and 2: a DeliveryPerson cannot use the live code.
      await changeRole(owner.session, c.id, 'DELIVERY_PERSON', (await readUserRoles(owner.session, c.id)).rolesVersion);
      const password = newPassword();
      const completion = { username: c.user.username, recoveryCode: issued.recoveryCode!, newPassword: password };
      await expectRecoveryError(await completeRecovery(request, completion), 400, 'RECOVERY_CODE_INVALID',
        recoveryErrorMessages.RECOVERY_CODE_INVALID);
      expect(passwordFingerprint(c.user.username) === fingerprint, 'C’s password is unchanged').toBe(true);
      expect(liveCode(c.user.username)?.wrongCodes, 'no wrong code was counted').toBe(0);

      // Step 3.
      await openRecoveryCard(page, c.id);
      await expect(recoveryCard(page).getByText(looseCopy(recoveryCopy.card.notCustomer))).toBeVisible();
      await expect(checkDialog(page).start).toHaveCount(0);

      // Step 4: the code survives the role changes; only the role at completion counts.
      await changeRole(owner.session, c.id, 'CUSTOMER', (await readUserRoles(owner.session, c.id)).rolesVersion);
      expect((await completeRecovery(request, completion)).status(), 'completion as a Customer again').toBe(204);

      // Step 5: B loses the Admin role with the dialog open.
      const pageB = await contextB.newPage();
      const recorderB = recordPage(pageB);
      const adminB = await signedInAdmin(pageB);
      const uiB = checkDialog(pageB);
      await openRecoveryCard(pageB, d.id);
      await uiB.start.click();
      await fillCheckDialog(pageB, { method: 'VIDEO_CALL', outcome: 'VERIFIED', password: adminB.password });
      removeRole(adminB.username, 'ADMIN');
      await uiB.save.click();
      await expect(uiB.alert(recoveryCopy.dialog.accessDenied)).toBeVisible();
      await recorderB.settled();
      expect(checkPosts(recorderB.calls).map(({ status }) => status), 'B’s check POST').toEqual([403]);
      expect(recoveryCheckRows(d.user.username), 'no check for D').toEqual([]);

      // Step 6: a former Moderator, now a Customer, can be recovered.
      const ui = checkDialog(page);
      await openRecoveryCard(page, m.id);
      await expect(ui.start).toBeVisible();
      await issueInBrowser(page, adminA.password);
      await ui.done.click();

      // Step 7: D2 becomes a DeliveryPerson while A's dialog is filled.
      await openRecoveryCard(page, d2.id);
      await ui.start.click();
      await fillCheckDialog(page, { method: 'VIDEO_CALL', outcome: 'VERIFIED', password: adminA.password });
      await changeRole(owner.session, d2.id, 'DELIVERY_PERSON', (await readUserRoles(owner.session, d2.id)).rolesVersion);
      const attempts = passwordAttemptRow(adminA.username);
      await ui.save.click();
      await expect(ui.alert(recoveryCopy.dialog.refused)).toBeVisible();
      await expectNoCodeShown(ui.dialog);
      await recorder.settled();
      expect(checkPosts(recorder.calls).map(({ status }) => status), 'A’s check POSTs').toEqual([200, 409]);
      expect(recoveryCheckRows(d2.user.username), 'no check for D2').toEqual([]);
      expect(passwordAttemptRow(adminA.username), 'A’s password counter').toEqual(attempts);
    } finally {
      await Promise.all([contextB.close(), owner.session.dispose(), sessionA.dispose()]);
    }
  });

test('E2E-07-04 A closing account can be recovered and stays closing; a deleted account\'s checks are kept',
  { tag: [...t5, '@cross-11-07', '@cross-12-07'] }, async ({ page, request }) => {
    const c1 = await recoveryTarget(request);
    setAccountState(c1.user.username, 'CLOSURE_REQUESTED');
    const c2 = await recoveryTarget(request);
    const admin = await signedInAdmin(page);
    const adminSession = await ApiSession.signIn(admin);
    try {
      await issueThroughApi(adminSession, c2.id);

      // Step 1: the closing Customer is recovered and stays closing.
      await openRecoveryCard(page, c1.id);
      await expect(page.getByRole('region', { name: 'Profile', exact: true }).getByText(closureChip, { exact: true }))
        .toBeVisible();
      await expect(checkDialog(page).start).toBeVisible();
      const code = await issueInBrowser(page, admin.password);
      await checkDialog(page).done.click();
      const password = newPassword();
      expect((await completeRecovery(request, { username: c1.user.username, recoveryCode: code, newPassword: password }))
        .status(), 'the closing Customer completes').toBe(204);
      expect(storedProfile(c1.user.username).accountState).toBe('CLOSURE_REQUESTED');
      const recovered = { ...c1.user, password };
      expect((await signInByApi(request, recovered.username, password)).status(), 'the new password signs in').toBe(200);
      const profile = ProfileApi.forUser(request, recovered);
      const current = await profile.profile();
      await expectError(await profile.put({ fullName: syntheticFullName(), email: current.email, mobile: current.mobile,
        dateOfBirth: current.dateOfBirth, version: current.version }), 409, 'ACCOUNT_CLOSING');
      await expectError(await AddressApi.forUser(request, recovered).create(syntheticAddress()), 409, 'ACCOUNT_CLOSING');

      // Step 2: a deleted Customer's checks are kept with no target.
      const checkIds = recoveryCheckRows(c2.user.username).map(({ checkId }) => checkId);
      expect(checkIds).toHaveLength(1);
      deleteUser(c2.user.username);
      const kept = recoveryCheckRowsById(checkIds);
      expect(kept).toHaveLength(1);
      expect(kept.every(({ target }) => target === null), 'the kept rows have no target').toBe(true);

      // Step 3: the existing not-found state; the card never mounts.
      const recorder = recordPage(page);
      await page.goto(`/admin/users/${c2.id}`);
      await expect(page.getByRole('main').getByRole('alert')).toHaveText(notFoundMessage);
      await expect(page.locator('#account-recovery-heading')).toHaveCount(0);
      await recorder.settled();
      expect(recorder.calls.some((call) => isRecoveryRoute(call.path)), 'no recovery request').toBe(false);
      await expectRecoveryError(await recoveryOverview(adminSession, c2.id), 404, 'NOT_FOUND');
    } finally {
      await adminSession.dispose();
    }
  });

test('E2E-07-06 A wrong Admin password is shown in the dialog; the lockout is announced', { tag: t5 },
  async ({ page, request }) => {
    const target = await recoveryTarget(request);
    const recorder = recordPage(page);
    const admin = await signedInAdmin(page);
    await openRecoveryCard(page, target.id);

    // Step 1: a field error under "Your password".
    await submitCheck(page, { method: 'VIDEO_CALL', outcome: 'VERIFIED', password: `${admin.password}-wrong` });
    const ui = checkDialog(page);
    const { dialog, password: field } = ui;
    await expect(await expectFieldError(field, recoveryCopy.dialog.passwordWrong), 'the field error is an alert')
      .toHaveAttribute('role', 'alert');
    await expect(field).toHaveValue('');
    await expectNoCodeShown(dialog);
    expect(recoveryCheckRows(target.user.username), 'no check after a wrong password').toEqual([]);

    // Step 2: the same opening resends the same commandId and issues the code.
    await field.fill(admin.password);
    await ui.save.click();
    await shownCode(page);
    await recorder.settled();
    const posts = checkPosts(recorder.calls);
    expect(posts.map(({ status }) => status), 'the two check POSTs').toEqual([400, 200]);
    expect(posts[0].requestBody?.commandId, 'the first commandId').toBeDefined();
    expect(posts[1].requestBody?.commandId, 'the retry reuses the commandId').toBe(posts[0].requestBody?.commandId);

    // Step 3: five wrong passwords through the API, then the lockout in a new dialog.
    await ui.done.click();
    await expect(dialog).toBeHidden();
    const session = await ApiSession.signIn(admin);
    try {
      for (let attempt = 0; attempt < 5; attempt++) {
        await expectRecoveryError(await recordCheck(session, target.id, { method: 'VIDEO_CALL', outcome: 'VERIFIED',
          password: `${admin.password}-wrong` }), 400, 'CURRENT_PASSWORD_INVALID');
      }
    } finally {
      await session.dispose();
    }
    await submitCheck(page, { method: 'VIDEO_CALL', outcome: 'VERIFIED', password: admin.password });
    await expectDialogError(page, recoveryCopy.dialog.tooManyAttempts);
    await expectNoCodeShown(dialog);
    expect(recoveryCheckRows(target.user.username), 'no new check after the lockout').toHaveLength(1);
  });

test('E2E-07-07 The code is shown once and never again', { tag: t5 }, async ({ page, request }) => {
  test.setTimeout(180_000);
  const target = await recoveryTarget(request);
  const recorder = recordPage(page);
  const admin = await signedInAdmin(page);
  await openRecoveryCard(page, target.id);
  const codes: string[] = [];
  const ui = checkDialog(page);
  const { dialog } = ui;

  // Steps 1 and 2.
  codes.push(await issueInBrowser(page, admin.password));
  await ui.done.click();
  await expect(dialog).toBeHidden();
  await expectCodesGone(page, codes, 'Done');

  // Step 3: Escape on the issued view acts as Done.
  codes.push(await issueInBrowser(page, admin.password));
  await page.keyboard.press('Escape');
  await expect(dialog).toBeHidden();
  await recorder.settled();
  const second = checkResult(checkPosts(recorder.calls)[1]);
  await expect(recoveryCard(page).getByText(looseCopy(recoveryCopy.card.chip(formatDateTime(second.codeExpiresAt!)))))
    .toBeVisible();
  await expect(historyOutcomes(await openRecoveryHistory(page), 'VERIFIED')).toHaveCount(2);
  await expectCodesGone(page, codes, 'Escape');

  // Step 4: a reopened dialog starts empty; Cancel closes it.
  await ui.start.click();
  await expect(dialog).toBeVisible();
  for (const radio of await dialog.getByRole('radio').all()) await expect(radio).not.toBeChecked();
  await expect(ui.password).toHaveValue('');
  await ui.cancel.click();
  await expect(dialog).toBeHidden();
  await expectCodesGone(page, codes, 'Cancel');

  // Step 5.
  await page.reload();
  await expect(page.locator('#account-recovery-heading')).toBeVisible();
  await expectCodesGone(page, codes, 'reload');

  // Step 6.
  await page.goto('/admin/users');
  await expect(page.getByRole('heading', { level: 1, name: 'Users and roles' })).toBeVisible();
  await page.goBack();
  await expect(page.locator('#account-recovery-heading')).toBeVisible();
  await expectCodesGone(page, codes, 'Back');

  // Step 7: a reload with the issued view open leaves only the chip.
  codes.push(await issueInBrowser(page, admin.password));
  await page.reload();
  await expect(page.locator('#account-recovery-heading')).toBeVisible();
  await recorder.settled();
  const third = checkResult(checkPosts(recorder.calls)[2]);
  await expect(recoveryCard(page).getByText(looseCopy(recoveryCopy.card.chip(formatDateTime(third.codeExpiresAt!)))))
    .toBeVisible();
  await expect(dialog).toBeHidden();
  await expectCodesGone(page, codes, 'a reload on the issued view');

  // Each code is only in its own issuing POST; no overview GET carries a code or a hash.
  await recorder.settled();
  for (const [index, code] of codes.entries()) {
    const carriers = recorder.calls.filter((call) => codeForms(code).some((form) => call.text.includes(form)));
    expect(carriers.length, `code ${index + 1} is in exactly one response`).toBe(1);
    expect(checkResult(carriers[0]).recoveryCode === code, `code ${index + 1} is in its own issuing POST`).toBe(true);
  }
  const overviews = recorder.calls.filter((call) => call.method === 'GET' && isRecoveryRoute(call.path)
    && call.status === 200);
  // A reload or Back can abort a body read mid-flight; the recorder then keeps an empty text, which proves nothing.
  const readOverviews = overviews.filter((call) => call.text !== '');
  expect(readOverviews.length, 'the card loaded overviews').toBeGreaterThan(0);
  for (const overview of readOverviews) {
    const body = JSON.parse(overview.text) as { checks: Record<string, unknown>[] };
    expect(Object.keys(body).sort(), 'overview keys').toEqual(overviewKeys);
    for (const check of body.checks) expect(Object.keys(check).sort(), 'history row keys').toEqual(historyKeys);
    expect(codes.some((code) => codeForms(code).some((form) => overview.text.includes(form))), 'a code in an overview')
      .toBe(false);
  }
});

test('E2E-07-08 `/recover-access` validates, explains failures and recovers', { tag: t5 },
  async ({ page, browser, request }) => {
    test.setTimeout(180_000);
    const c = await recoveryTarget(request);
    const c2 = await recoveryTarget(request);
    const issuer = await apiStaff(request, 'ADMIN');
    const signedIn = await registerThroughApi(request);
    let code = '';
    let code2 = '';
    try {
      code = (await issueThroughApi(issuer.session, c.id)).recoveryCode!;
      code2 = (await issueThroughApi(issuer.session, c2.id)).recoveryCode!;
    } finally {
      await issuer.session.dispose();
    }

    // Step 1: a signed-in Customer is sent away as from /sign-in.
    const customerContext = await browser.newContext({ baseURL: frontendUrl });
    try {
      const customerPage = await customerContext.newPage();
      await signIn(customerPage, signedIn.username, signedIn.password);
      await expect(customerPage).toHaveURL('/account');
      await customerPage.goto('/recover-access');
      await expect(customerPage).toHaveURL('/account');
    } finally {
      await customerContext.close();
    }

    // Step 2: client checks show field errors and send nothing. The session restore starts only after hydration, so its
    // answer shows the form's handlers are attached before the first (empty) submit.
    const recorder = recordPage(page);
    await page.goto('/recover-access');
    const form = recoverForm(page);
    await expect(form.heading).toBeVisible();
    await expect.poll(() => recorder.calls.some((call) => call.path === '/api/auth/refresh' && call.status !== null),
      'the page hydrated').toBe(true);
    await form.submit.click();
    for (const input of [form.username, form.code, form.password]) await expectFieldError(input);
    const password = newPassword();
    for (const malformed of [code.replace(/-/g, '').slice(0, 11), `U${code.slice(1)}`]) {
      await form.username.fill(c.user.username);
      await form.code.fill(malformed);
      await form.password.fill(password);
      await form.submit.click();
      await expectFieldError(form.code);
    }
    await form.username.fill(c.user.username);
    await form.code.fill(code);
    await form.password.fill('Short');
    await form.submit.click();
    await expectFieldError(form.password);
    // A longer new password is cleared with a warning, not cut (owner decision 2026-12-06).
    await expect(form.password).not.toHaveAttribute('maxlength');
    await form.password.fill('x'.repeat(31));
    await expect(form.password).toHaveValue('');
    await expectFieldError(form.password, recoveryCopy.page.passwordTooLong);
    await expect(form.password).toBeFocused();
    expect(recorder.calls.some((call) => call.path === completionPath), 'client checks send no request').toBe(false);

    // Step 3: a well-formed wrong code.
    const fingerprint = passwordFingerprint(c.user.username);
    await form.username.fill(c.user.username);
    await form.code.fill(otherCode(code));
    await form.password.fill(password);
    await form.submit.click();
    await expectFieldError(form.code, recoveryCopy.page.codeInvalid);
    await expect(form.code).toHaveValue('');
    await expect(form.code).toBeFocused();
    await expect(form.password).toHaveValue('');
    expect(liveCode(c.user.username)?.wrongCodes, 'one wrong code').toBe(1);

    // Step 4: the right code, lost at the network.
    const release = await holdNext(page, (url, method) => method === 'POST' && url.pathname === completionPath);
    release(true);
    await form.code.fill(code);
    await form.password.fill(password);
    await form.submit.click();
    await expect(form.networkError).toBeVisible();
    await expect(form.username).toHaveValue(c.user.username);
    expect(await form.code.inputValue() === code, 'the code field keeps the code').toBe(true);
    await expect(form.password).toHaveValue('');
    expect(passwordFingerprint(c.user.username) === fingerprint, 'the lost request changed nothing').toBe(true);
    expect(liveCode(c.user.username)?.wrongCodes, 'the code is still live').toBe(1);

    // Step 5: retyping only the password recovers.
    await form.password.fill(password);
    await form.submit.click();
    await expect(form.success).toBeVisible();
    await expect(form.successText).toBeVisible();
    await expect(form.main.locator('form')).toHaveCount(0);
    await expect(form.main.getByRole('textbox')).toHaveCount(0);
    const html = await page.content();
    expect([c.user.username, password, ...codeForms(code)].some((value) => html.includes(value)),
      'a field value left in the DOM after success').toBe(false);
    await expectNoOneTimeControls(form.main, 'the recovery success');
    expect((await signInByApi(request, c.user.username, password)).status(), 'the new password signs in').toBe(200);
    await recorder.settled();
    expect(completionPosts(recorder.calls).map(({ status }) => status), 'the completion POSTs').toEqual([400, null, 204]);

    // Step 6: a native submit before hydration puts nothing in a URL and changes nothing.
    const fingerprint2 = passwordFingerprint(c2.user.username);
    const live2 = liveCode(c2.user.username);
    expect(live2, 'C2 holds a live code').not.toBeNull();
    const serverContext = await browser.newContext({ baseURL: frontendUrl, javaScriptEnabled: false });
    try {
      const serverPage = await serverContext.newPage();
      const serverRecorder = recordPage(serverPage);
      await serverPage.goto('/recover-access');
      const serverForm = recoverForm(serverPage);
      const password2 = newPassword();
      await serverForm.username.fill(c2.user.username);
      await serverForm.code.fill(code2);
      await serverForm.password.fill(password2);
      const urlsBefore = serverRecorder.urls.length;
      const [submit] = await Promise.all([
        serverPage.waitForRequest((request) => request.isNavigationRequest() && request.frame() === serverPage.mainFrame()),
        serverForm.submit.click(),
      ]);
      expect(submit.method(), 'the native submit is a POST').toBe('POST');
      await serverPage.waitForLoadState('load');
      await expect.poll(() => serverRecorder.urls.length, 'the submit navigated').toBeGreaterThan(urlsBefore);
      const urlText = [submit.url(), serverPage.url(), ...serverRecorder.urls].map(urlScanText).join('\n');
      for (const value of [c2.user.username, code2, password2]) {
        expect(encodedForms(value).some((form) => urlText.includes(form)), 'a typed value in a URL').toBe(false);
      }
      expect(passwordFingerprint(c2.user.username) === fingerprint2, 'C2’s password is unchanged').toBe(true);
      expect(liveCode(c2.user.username)?.wrongCodes, 'C2’s code is untouched').toBe(live2!.wrongCodes);
    } finally {
      await serverContext.close();
    }
  });

test('E2E-07-09 Targets that can\'t be recovered are explained without an action', { tag: t5 },
  async ({ page, request }) => {
    test.setTimeout(180_000);
    const recorder = recordPage(page);
    const admin = await signedInAdmin(page);
    const deliveryPerson = await plainUser(request, 'DELIVERY_PERSON');
    const moderator = await plainUser(request, 'MODERATOR');
    const otherAdmin = await plainUser(request, 'ADMIN');
    const superAdmin = await plainUser(request);
    makeSuperAdmin(superAdmin.user.username);
    const eligible = await recoveryTarget(request);

    const refused: [string, string][] = [
      [storedProfile(admin.username).id, recoveryCopy.card.self],
      ...[deliveryPerson, moderator, otherAdmin, superAdmin].map(({ id }): [string, string] => [id, recoveryCopy.card.notCustomer]),
    ];
    const { start } = checkDialog(page);
    for (const [id, line] of refused) {
      await openRecoveryCard(page, id);
      await expect(recoveryCard(page).getByText(looseCopy(line))).toBeVisible();
      await expect(start).toHaveCount(0);
    }

    // The eligible Customer's first overview fails at the network; Retry loads the card.
    const release = await holdNext(page, (url, method) => method === 'GET' && isRecoveryRoute(url.pathname));
    release(true);
    await page.goto(`/admin/users/${eligible.id}`);
    // The message may share an element with Retry, as the Profile card's load error does.
    const loadError = page.getByRole('main').getByText(looseCopy(recoveryCopy.card.loadError));
    await expect(loadError).toBeVisible();
    await expect(page.getByRole('region', { name: 'Profile', exact: true })).toBeVisible();
    await expect(page.getByRole('region', { name: 'Role', exact: true })).toBeVisible();
    await expect(start).toHaveCount(0);
    await page.getByRole('button', { name: recoveryCopy.card.retry, exact: true }).click();
    await expect(start).toBeVisible();
    await expect(loadError).toHaveCount(0);

    await recorder.settled();
    expect(recorder.calls.some((call) => call.method === 'POST' && isRecoveryRoute(call.path)), 'no check POST')
      .toBe(false);
  });
