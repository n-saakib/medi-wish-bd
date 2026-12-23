import { readFileSync, statSync } from 'node:fs';
import { isDeepStrictEqual } from 'node:util';
import { expect, test, type APIRequestContext, type BrowserContext, type Locator, type Page } from '@playwright/test';
import {
  anyTimeCopy, chipPattern, checkDialog, checkPosts, codePattern, completeRecovery, completionPath, completionPosts,
  expectDialogError, expectFieldError, expectRecoveryError, fillCheckDialog, formatDateTime, historyKeys, historyOutcomes,
  holdNext, isRecoveryRoute, liveCode, looseCopy, newPassword, openRecoveryCard, openRecoveryHistory, otherCode,
  overviewKeys, passwordAttemptRow, passwordFingerprint, recordCheck, recordPage, recordTablesText, recoverForm,
  recoveryAuditRows, recoveryCard, recoveryCheckRows, recoveryCopy, recoveryErrorMessages, recoveryPath, recoveryTarget,
  shownCode, storedText, submitCheck, type CheckResult, type RecordedCall,
} from './accountRecoverySupport';
import { storedAddresses } from './addressSupport';
import {
  ApiSession, apiCustomer, apiStaff, apiSuperAdmin, changeRole, expectActive, expectRevoked, readUserRoles,
} from './apiSession';
import { tabTo } from './catalogSupport';
import {
  accentColour, copy as profileCopy, encodedForms, signInByApi, storedProfile, syntheticMobile, urlScanText,
} from './profileSupport';
import { hasStatusLog } from './storefrontSupport';
import { registerThroughApi, signIn, signedInAdmin, signedInModerator } from './support';
import { apiLogPath, apiUrl, frontendUrl, grantRole, removeRole, sessionStates } from './testApi';

/**
 * Admin-assisted Account recovery (E2E-07-*): the recovery card and check dialog on the Admin user page and the public
 * `/recover-access` page, against the real jar, PostgreSQL and the built Next server. Synthetic data only; no assertion
 * message prints a code, password or contact.
 */

/** Existing copy from earlier stories that these journeys meet. */
const expiredMessage = 'Your session has expired. Please sign in again.';
const signInFailed = 'Those details don’t match an account.';

/** Routes the feature must never call: no reset, MFA, emailed-code or mobile-change flow. */
const forbiddenRoutes = ['/api/auth/password-reset/', '/api/auth/mfa/', '/api/user/me/email-verification',
  '/api/user/me/mobile-change'];

/** A control that would mean an OTP, emailed code or authenticator step, which recovery must not have. */
const oneTimeControl = /(otp|one[- ]time|authenticator|send (a |the )?code|e-?mail(ed)? code|verification code)/i;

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

/** Each value, in every `encodedForms` encoding, is absent from each surface; failures name the kind and surface. */
function expectAbsent(surfaces: Record<string, string>, values: [string, string][]): void {
  for (const [surface, text] of Object.entries(surfaces)) {
    for (const [kind, value] of values) {
      for (const form of encodedForms(value)) expect(text.includes(form), `the ${kind} in ${surface}`).toBe(false);
    }
  }
}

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

test.describe('in a browser outside Asia/Dhaka', () => {
  test.use({ timezoneId: 'America/Los_Angeles' });

  test('E2E-07-01 an Admin confirms identity, the Customer uses the code once, every earlier session ends, and only the new password signs in', {
    tag: ['@t07', '@t07-T5', '@smoke', '@cross-03-07', '@cross-11-07', '@cross-12-07', '@cross-13-07'],
  }, async ({ page, browser, request }) => {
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
      const password = newPassword();
      let code = '';
      let checkRequestId: string | null | undefined;

      await test.step('the Customer is signed in; the Admin opens the user page with an empty recovery history', async () => {
        await signIn(customerPage, customer.username, customer.password);
        await expect(customerPage).toHaveURL('/account');
        await openRecoveryCard(page, target.id);
        await expect(page.getByRole('region', { name: 'Profile', exact: true })).toBeVisible();
        await expect(page.getByRole('region', { name: 'Addresses', exact: true })).toBeVisible();
        await expect(recoveryCard(page)).toContainText(looseCopy(recoveryCopy.card.empty));
      });

      await test.step('the dialog shows the guidance and no one-time-code control, then issues a code', async () => {
        const ui = checkDialog(page);
        const dialog = ui.dialog;
        await ui.start.click();
        await expect(dialog.getByText(looseCopy(recoveryCopy.dialog.guidance))).toBeVisible();
        await expectNoOneTimeControls(dialog, 'the check dialog');
        await fillCheckDialog(page, { method: 'VIDEO_CALL', outcome: 'VERIFIED', password: admin.password });
        await ui.save.click();

        code = await shownCode(page);
        await adminRecorder.settled();
        const posts = checkPosts(adminRecorder.calls);
        expect(posts.length, 'one check POST').toBe(1);
        const result = checkResult(posts[0]);
        checkRequestId = posts[0].requestId;
        expect(result.replayed, 'the first check is not a replay').toBe(false);
        expect(result.recoveryCode === code, 'the shown code is the issued code').toBe(true);
        expect(Date.parse(result.codeExpiresAt!) - Date.parse(result.recordedAt), 'the code lifetime').toBe(30 * 60_000);
        await expect(dialog).toContainText(customer.username);
        await expect(dialog.getByText(anyTimeCopy(recoveryCopy.dialog.issuedText))).toBeVisible();
        await ui.done.click();
        await expect(dialog).toBeHidden();

        // After Done: the chip in Asia/Dhaka, not the browser's Los Angeles zone, and the history row, never the code.
        await expect(recoveryCard(page).getByText(looseCopy(recoveryCopy.card.chip(formatDateTime(result.codeExpiresAt!)))))
          .toBeVisible();
        const history = await openRecoveryHistory(page);
        await expect(historyOutcomes(history, 'VERIFIED')).toHaveCount(1);
        for (const text of [admin.username, recoveryCopy.methods.VIDEO_CALL]) await expect(history).toContainText(text);
        await expectCodesGone(page, [code], 'Done');
      });

      const visitor = await visitorContext.newPage();
      const visitorRecorder = recordPage(visitor);
      await test.step('a fresh visitor follows Forgot? and completes with normalized input', async () => {
        await visitor.goto('/sign-in');
        await expectNoOneTimeControls(visitor.getByRole('main'), '/sign-in');
        await visitor.getByRole('link', { name: recoveryCopy.forgot, exact: true }).click();
        await expect(visitor).toHaveURL('/recover-access');
        const form = recoverForm(visitor);
        await expect(form.heading).toBeVisible();
        await expectNoOneTimeControls(form.main, '/recover-access');
        const typedCode = code.replace(/-/g, '').toLowerCase().replace(/(.{4})(?=.)/g, '$1 ');
        await form.username.fill(`${customer.username.toUpperCase()} `);
        await form.code.fill(typedCode);
        await form.password.fill(password);
        expect((await s2.refresh()).status(), 'S2 refreshes just before completion').toBe(200);
        await form.submit.click();
        await expect(form.success).toBeVisible();

        await expectRevoked(s2);
        await expect(form.successText).toBeVisible();
        await expect(form.main.getByRole('link')).toHaveCount(1);
        await expect(form.signIn).toBeVisible();
        await expect(form.main.locator('form')).toHaveCount(0);
        const successHtml = await visitor.content();
        expect([typedCode, ...codeForms(code), password].some((value) => successHtml.includes(value)),
          'a code or password left in the DOM after success').toBe(false);
        await expectNoOneTimeControls(form.main, 'the recovery success');
      });

      await test.step('the Customer\'s open browser is signed out; only the new password signs in and rotates', async () => {
        await customerPage.reload();
        await expect(customerPage).toHaveURL('/sign-in');
        await expect(customerPage.getByRole('status').filter({ hasText: expiredMessage })).toBeVisible();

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
      });

      await test.step('the Admin\'s reloaded card shows the used code and no chip', async () => {
        await openRecoveryCard(page, target.id);
        const usedHistory = await openRecoveryHistory(page);
        await expect(historyOutcomes(usedHistory, 'VERIFIED')).toHaveCount(1);
        await expect(usedHistory).toContainText(anyTimeCopy(recoveryCopy.card.codeUsed));
        expect(recoveryCheckRows(customer.username)[0]?.completedAt != null, 'the check is completed').toBe(true);
        await expect(recoveryCard(page).getByText(chipPattern)).toHaveCount(0);
      });

      await test.step('one completion, no forbidden route, earlier sessions revoked and only the password changed', async () => {
        await Promise.all([adminRecorder.settled(), customerRecorder.settled(), visitorRecorder.settled()]);
        expect(completionPosts(visitorRecorder.calls).map(({ status }) => status), 'the completion POST').toEqual([204]);
        expect(visitorRecorder.calls.some((call) => call.path === '/api/auth/refresh' && call.status === 200),
          'the new session refreshed').toBe(true);
        const everyCall = [...adminRecorder.calls, ...customerRecorder.calls, ...visitorRecorder.calls];
        expect(everyCall.filter((call) => forbiddenRoutes.some((route) => call.path.startsWith(route))).map(({ path }) => path),
          'no reset, MFA or contact-verification request').toEqual([]);

        const states = sessionStates(customer.username);
        expect(states.at(-1), 'the new session is active').toBe('active');
        expect(states.slice(0, -1).every((state) => state === 'account-recovery'), 'earlier sessions are revoked').toBe(true);
        expect(passwordFingerprint(customer.username) !== before.fingerprint, 'the password changed').toBe(true);
        expect(isDeepStrictEqual(storedProfile(customer.username), before.profile), 'the profile is unchanged').toBe(true);
        expect(isDeepStrictEqual(storedAddresses(customer.username), before.addresses), 'the addresses are unchanged')
          .toBe(true);
        expect(recoveryCheckRows(customer.username)).toEqual([expect.objectContaining({
          outcome: 'VERIFIED', actor: admin.username, target: customer.username, requestId: checkRequestId,
          codeHashIsNull: true,
        })]);
        const audits = recoveryAuditRows(customer.username).map(({ eventType }) => eventType);
        expect(audits.filter((type) => type === 'ACCOUNT_RECOVERY_COMPLETED')).toHaveLength(1);
        expect(audits.filter((type) => type === 'ACCOUNT_RECOVERY_CODE_FAILED')).toHaveLength(0);
      });

      await test.step('contacts change in the profile with the new password only', async () => {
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
      });
    } finally {
      await Promise.all([customerContext.close(), visitorContext.close(), s2.dispose(), control.session.dispose()]);
    }
  });
});

test('E2E-07-11 the code is gone after Done, Escape, reload and Back, and codes and passwords stay out of storage, URLs, console, audit rows and the log', {
  tag: ['@t07', '@t07-T5', '@t07-T6', '@security'],
}, async ({ page, browser, request }) => {
  test.setTimeout(180_000);
  const logOffset = statSync(apiLogPath).size;
  const target = await recoveryTarget(request);
  const adminRecord = recordPage(page);
  const admin = await signedInAdmin(page);
  const customerContext = await browser.newContext({ baseURL: frontendUrl });
  const replacement = newPassword();
  let adminSession: ApiSession | undefined;
  try {
    const customerPage = await customerContext.newPage();
    const customerRecord = recordPage(customerPage);
    const ui = checkDialog(page);
    const { dialog } = ui;
    const codes: string[] = [];
    const issuedPosts = () => checkPosts(adminRecord.calls, target.id).filter((call) => call.status === 200);
    const expectChip = async (index: number) => {
      const result = checkResult(issuedPosts()[index]);
      await expect(recoveryCard(page).getByText(looseCopy(recoveryCopy.card.chip(formatDateTime(result.codeExpiresAt!)))))
        .toBeVisible();
    };

    await test.step('a wrong Admin password, then a confirmed check that shows a code; Done removes it', async () => {
      await openRecoveryCard(page, target.id);
      await ui.start.click();
      await fillCheckDialog(page, { method: 'VIDEO_CALL', outcome: 'VERIFIED', password: `${admin.password}-x` });
      await ui.save.click();
      await expect(ui.alert(recoveryCopy.dialog.passwordWrong)).toBeVisible();
      await ui.password.fill(admin.password);
      await ui.save.click();
      codes.push(await shownCode(page));
      await ui.done.click();
      await expect(dialog).toBeHidden();
      await expectCodesGone(page, codes, 'Done');
    });

    await test.step('Escape on the issued view acts as Done', async () => {
      codes.push(await issueInBrowser(page, admin.password));
      await page.keyboard.press('Escape');
      await expect(dialog).toBeHidden();
      await adminRecord.settled();
      await expectChip(1);
      await expect(historyOutcomes(await openRecoveryHistory(page), 'VERIFIED')).toHaveCount(2);
      await expectCodesGone(page, codes, 'Escape');
    });

    await test.step('a reopened dialog starts empty; Cancel, a reload and Back show no code', async () => {
      await ui.start.click();
      await expect(dialog).toBeVisible();
      for (const radio of await dialog.getByRole('radio').all()) await expect(radio).not.toBeChecked();
      await expect(ui.password).toHaveValue('');
      await ui.cancel.click();
      await expect(dialog).toBeHidden();
      await expectCodesGone(page, codes, 'Cancel');

      await page.reload();
      await expect(page.locator('#account-recovery-heading')).toBeVisible();
      await expectCodesGone(page, codes, 'reload');

      await page.goto('/admin/users');
      await expect(page.getByRole('heading', { level: 1, name: 'Users and roles' })).toBeVisible();
      await page.goBack();
      await expect(page.locator('#account-recovery-heading')).toBeVisible();
      await expectCodesGone(page, codes, 'Back');
    });

    await test.step('a reload with the issued view open leaves only the chip', async () => {
      codes.push(await issueInBrowser(page, admin.password));
      await adminRecord.settled();
      await page.reload();
      await expect(page.locator('#account-recovery-heading')).toBeVisible();
      await adminRecord.settled();
      await expectChip(2);
      await expect(dialog).toBeHidden();
      await expectCodesGone(page, codes, 'a reload on the issued view');
    });

    const code = codes[2];
    const issuing = issuedPosts()[2];
    const commandId = issuing.requestBody?.commandId;
    expect(commandId, 'the check POST carried a commandId').toBeDefined();
    // Through the API with the browser's commandId: a replay never carries the code again.
    adminSession = await ApiSession.signIn(admin);
    const replay = await recordCheck(adminSession, target.id,
      { method: 'VIDEO_CALL', outcome: 'VERIFIED', password: admin.password, commandId });
    const replayText = await replay.text();
    expect(replay.status(), 'the API replay').toBe(200);
    const replayed = JSON.parse(replayText) as CheckResult;
    expect(replayed.replayed === true && replayed.recoveryCode === null, 'the API replay carries no code').toBe(true);

    await test.step('a wrong code, then completion with the code', async () => {
      const form = recoverForm(customerPage);
      await customerPage.goto('/recover-access');
      await form.username.fill(target.user.username);
      await form.code.fill(otherCode(code));
      await form.password.fill(replacement);
      await form.submit.click();
      await expect(form.codeInvalid).toBeVisible();
      await form.code.fill(code);
      await form.password.fill(replacement);
      await form.submit.click();
      await expect(form.success).toBeVisible();
    });

    await test.step('codes, passwords and contacts are in no log, row, storage, URL, console or later response', async () => {
      const stored = `${await storedText(page)}\n${await storedText(customerPage)}`;
      await adminRecord.settled();
      await customerRecord.settled();
      const calls = [...adminRecord.calls, ...customerRecord.calls];
      const completion = completionPosts(calls).find((call) => call.status === 204);
      expect(completion?.requestId, 'the completing POST carried an X-Request-ID').toBeTruthy();
      let logText = '';
      // Positive controls: each surface was really read, so an absence below means something. The API logs a
      // request's status after answering it, so wait for the completion's correlated line. The whole log is
      // searched because `logOffset` may fall inside a line; the request id is unique to this journey.
      await expect.poll(() => {
        const log = readFileSync(apiLogPath);
        logText = log.subarray(logOffset).toString('utf8');
        return hasStatusLog(log.toString('utf8'), completion!.requestId!, 204);
      }, { message: 'the API log has the completion’s correlated status line', timeout: 10_000 }).toBe(true);
      const records = recordTablesText();
      expect(['ACCOUNT_RECOVERY_CODE_FAILED', 'ACCOUNT_RECOVERY_COMPLETED'].every((type) => records.includes(type)),
        'the record text holds this journey’s audit rows').toBe(true);
      expect(stored.includes('MW_REFRESH='), 'browser storage holds the Admin refresh cookie').toBe(true);
      expect(adminRecord.urls.length > 0 && customerRecord.urls.length > 0, 'both pages recorded URLs').toBe(true);
      expect(checkPosts(calls, target.id).some((call) => call.status === 400)
        && completionPosts(calls).some((call) => call.status === 400)
        && completionPosts(calls).some((call) => call.status === 204),
      'the calls hold the wrong-password, wrong-code and completing answers').toBe(true);
      const surfaces = {
        'the API log': logText,
        'the recovery and audit rows': records,
        'browser storage': stored,
        'page URLs': [...adminRecord.urls, ...customerRecord.urls].map(urlScanText).join('\n'),
        'API request URLs': calls.map((call) => urlScanText(`${apiUrl}${call.path}${call.query}`)).join('\n'),
        'the console': [...adminRecord.console, ...customerRecord.console].join('\n'),
        'the API replay': replayText,
      };
      const codeSecrets = codes.flatMap((value, index): [string, string][] => [[`recovery code ${index + 1}`, value],
        [`normalized recovery code ${index + 1}`, value.replace(/-/g, '')]]);
      const passwords: [string, string][] = [['new password', replacement], ['old password', target.user.password],
        ['Admin password', admin.password]];
      expectAbsent(surfaces, [...codeSecrets, ...passwords]);
      expectAbsent(Object.fromEntries(calls.map((call, index) => [`response ${index} (${call.method} ${call.path})`,
        call.text])), passwords);

      // Each code is only in its own issuing POST.
      for (const [index, value] of codes.entries()) {
        const carriers = calls.filter((call) => codeForms(value).some((form) => call.text.includes(form)));
        expect(carriers.length, `code ${index + 1} is in exactly one response`).toBe(1);
        expect(checkResult(carriers[0]).recoveryCode === value, `code ${index + 1} is in its own issuing POST`).toBe(true);
      }
      // No overview GET carries a code or a hash. A reload or Back can abort a body read mid-flight; the recorder then
      // keeps an empty text, which proves nothing.
      const overviews = adminRecord.calls.filter((call) => call.method === 'GET' && isRecoveryRoute(call.path)
        && call.status === 200 && call.text !== '');
      expect(overviews.length, 'the card loaded overviews').toBeGreaterThan(0);
      for (const overview of overviews) {
        const body = JSON.parse(overview.text) as { checks: Record<string, unknown>[] };
        expect(Object.keys(body).sort(), 'overview keys').toEqual(overviewKeys);
        for (const check of body.checks) expect(Object.keys(check).sort(), 'history row keys').toEqual(historyKeys);
      }

      const contacts: [string, string][] = [['mobile', target.user.mobile], ['email', target.user.email],
        ['address line', target.address.addressLine], ['address recipient', target.address.recipientName],
        ['address mobile', target.address.mobile]];
      expectAbsent(surfaces, contacts);
      // Other routes are not scanned for contacts: the profile GET on the same page carries them by design.
      expectAbsent(Object.fromEntries(calls.filter((call) => isRecoveryRoute(call.path)).map((call, index) =>
        [`recovery response ${index} (${call.method} ${call.path})`, call.text])), contacts);

      expect(logText.includes(target.user.username), 'the username in a new log line').toBe(false);
      expect(records.includes(target.user.username), 'the username in a recovery or audit row').toBe(false);
    });
  } finally {
    await adminSession?.dispose();
    await customerContext.close();
  }
});

test('E2E-07-08 the recovery form keeps or clears the right fields and a native submit puts nothing in a URL', {
  tag: ['@t07', '@t07-T5'],
}, async ({ page, browser, request }) => {
  test.setTimeout(180_000);
  const c = await recoveryTarget(request);
  const c2 = await recoveryTarget(request);
  const issuer = await apiStaff(request, 'ADMIN');
  let code = '';
  let code2 = '';
  try {
    code = (await issueThroughApi(issuer.session, c.id)).recoveryCode!;
    code2 = (await issueThroughApi(issuer.session, c2.id)).recoveryCode!;
  } finally {
    await issuer.session.dispose();
  }
  const recorder = recordPage(page);
  const form = recoverForm(page);
  const password = newPassword();
  const fingerprint = passwordFingerprint(c.user.username);

  await test.step('an empty submit marks every field and sends nothing', async () => {
    await page.goto('/recover-access');
    await expect(form.heading).toBeVisible();
    // The session restore starts only after hydration, so its answer shows the form's handlers are attached.
    await expect.poll(() => recorder.calls.some((call) => call.path === '/api/auth/refresh' && call.status !== null),
      'the page hydrated').toBe(true);
    await form.submit.click();
    for (const input of [form.username, form.code, form.password]) await expectFieldError(input);
    expect(recorder.calls.some((call) => call.path === completionPath), 'the client check sends no request').toBe(false);
  });

  await test.step('a well-formed wrong code clears the code and password and focuses the code', async () => {
    await form.username.fill(c.user.username);
    await form.code.fill(otherCode(code));
    await form.password.fill(password);
    await form.submit.click();
    await expectFieldError(form.code, recoveryCopy.page.codeInvalid);
    await expect(form.code).toHaveValue('');
    await expect(form.code).toBeFocused();
    await expect(form.password).toHaveValue('');
    expect(liveCode(c.user.username)?.wrongCodes, 'one wrong code').toBe(1);
  });

  await test.step('the right code, lost at the network, keeps username and code and clears the password', async () => {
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
  });

  await test.step('retyping only the password recovers and leaves no typed value behind', async () => {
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
  });

  await test.step('a native submit before hydration puts nothing in a URL and changes nothing', async () => {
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
        serverPage.waitForRequest((sent) => sent.isNavigationRequest() && sent.frame() === serverPage.mainFrame()),
        serverForm.submit.click(),
      ]);
      expect(submit.method(), 'the native submit is a POST').toBe('POST');
      await serverPage.waitForLoadState('load');
      await expect.poll(() => serverRecorder.urls.length, 'the submit navigated').toBeGreaterThan(urlsBefore);
      const urlText = [submit.url(), serverPage.url(), ...serverRecorder.urls].map(urlScanText).join('\n');
      for (const value of [c2.user.username, code2, password2]) {
        expect(encodedForms(value).some((encoded) => urlText.includes(encoded)), 'a typed value in a URL').toBe(false);
      }
      expect(passwordFingerprint(c2.user.username) === fingerprint2, 'C2’s password is unchanged').toBe(true);
      expect(liveCode(c2.user.username)?.wrongCodes, 'C2’s code is untouched').toBe(live2!.wrongCodes);
    } finally {
      await serverContext.close();
    }
  });
});

test('E2E-07-03 an Admin demoted with the dialog open, a target turned staff, and a Moderator all get no code', {
  tag: ['@chrome-only', '@t07', '@t07-T5', '@t07-T6', '@security', '@cross-08-07'],
}, async ({ page, browser, request }) => {
  test.setTimeout(240_000);
  const owner = await apiSuperAdmin(request);
  const adminA = await signedInAdmin(page);
  const sessionA = await ApiSession.signIn(adminA);
  const c = await recoveryTarget(request);
  const d = await plainUser(request);
  const d2 = await plainUser(request);
  const m = await plainUser(request, 'MODERATOR');
  const contextB = await browser.newContext({ baseURL: frontendUrl });
  const contextM = await browser.newContext({ baseURL: frontendUrl });
  const recorder = recordPage(page);
  try {
    await changeRole(owner.session, m.id, 'CUSTOMER', (await readUserRoles(owner.session, m.id)).rolesVersion);

    await test.step('a live code cannot be used while the target is a DeliveryPerson, and the card offers no check', async () => {
      const issued = await issueThroughApi(sessionA, c.id);
      const fingerprint = passwordFingerprint(c.user.username);
      await changeRole(owner.session, c.id, 'DELIVERY_PERSON', (await readUserRoles(owner.session, c.id)).rolesVersion);
      const completion = { username: c.user.username, recoveryCode: issued.recoveryCode!, newPassword: newPassword() };
      await expectRecoveryError(await completeRecovery(request, completion), 400, 'RECOVERY_CODE_INVALID',
        recoveryErrorMessages.RECOVERY_CODE_INVALID);
      expect(passwordFingerprint(c.user.username) === fingerprint, 'C’s password is unchanged').toBe(true);
      expect(liveCode(c.user.username)?.wrongCodes, 'no wrong code was counted').toBe(0);

      await openRecoveryCard(page, c.id);
      await expect(recoveryCard(page).getByText(looseCopy(recoveryCopy.card.notCustomer))).toBeVisible();
      await expect(checkDialog(page).start).toHaveCount(0);

      // The code survives the role changes; only the role at completion counts.
      await changeRole(owner.session, c.id, 'CUSTOMER', (await readUserRoles(owner.session, c.id)).rolesVersion);
      expect((await completeRecovery(request, completion)).status(), 'completion as a Customer again').toBe(204);
    });

    await test.step('Admin B loses the Admin role with the dialog open: access is denied and no check is stored', async () => {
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
    });

    const ui = checkDialog(page);
    await test.step('a former Moderator, now a Customer, can be recovered', async () => {
      await openRecoveryCard(page, m.id);
      await expect(ui.start).toBeVisible();
      await issueInBrowser(page, adminA.password);
      await ui.done.click();
    });

    await test.step('D2 becomes a DeliveryPerson while the dialog is filled: refused, no code, no counted attempt', async () => {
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
    });

    await test.step('a Moderator who uses the staff catalog gets the denial and no recovery request', async () => {
      const pageM = await contextM.newPage();
      await signedInModerator(pageM);
      const moderator = recordPage(pageM);
      await pageM.goto('/staff/categories');
      await expect(pageM.getByRole('heading', { level: 1, name: 'Categories' })).toBeVisible();
      await expect.poll(() => moderator.calls.some((call) =>
        call.method === 'GET' && call.path === '/api/staff/categories' && call.status === 200), 'the staff catalog read')
        .toBe(true);

      await pageM.goto(`/admin/users/${m.id}`);
      await expect(pageM.getByRole('main').getByRole('alert')).toHaveText('Only Admins can manage users.');
      await expect(pageM.locator('#account-recovery-heading')).toHaveCount(0);
      await expect(checkDialog(pageM).start).toHaveCount(0);
      await moderator.settled();
      expect(moderator.calls.some((call) => isRecoveryRoute(call.path)), 'no request to a recovery route').toBe(false);
      // Positive control: Admin A got the card and read the overview of the same target.
      expect(recorder.calls.some((call) => call.method === 'GET' && call.path === recoveryPath(m.id) && call.status === 200),
        'the Admin read the overview').toBe(true);
    });
  } finally {
    await Promise.all([contextB.close(), contextM.close(), owner.session.dispose(), sessionA.dispose()]);
  }
});

test('E2E-07-31 the recovery card, dialog and form work by keyboard at phone and wide width', {
  tag: ['@t07', '@t07-T7', '@a11y', '@compat'],
}, async ({ page, browser, request }) => {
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
    // No option starts checked, so the keyboard starts on the option itself.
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
    await expectNoCodeShown(ui.dialog);
    expect(recoveryCheckRows(target.username), 'no check after a wrong password').toEqual([]);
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
    const context = await browser.newContext({ baseURL: frontendUrl });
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

  for (const width of [375, 1280]) {
    await test.step(`${width} px: the card, the dialog, the code and /recover-access fit without horizontal scroll`, async () => {
      await page.setViewportSize({ width, height: 800 });
      await openRecoveryCard(page, targetId);
      await expect(ui.start).toBeVisible();
      await expectNoSideScroll(page);

      await ui.start.click();
      await expect(ui.dialog).toBeVisible();
      await expectNoSideScroll(page, ui.dialog);
      await fillCheckDialog(page, { method: 'IN_PERSON', outcome: 'VERIFIED', password: admin.password });
      await ui.save.click();
      await expect(ui.code).toBeVisible();
      await expectNoSideScroll(page, ui.dialog);
      const layout = await ui.code.evaluate((element) => {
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

      const context = await browser.newContext({ baseURL: frontendUrl, viewport: { width, height: 800 } });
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
