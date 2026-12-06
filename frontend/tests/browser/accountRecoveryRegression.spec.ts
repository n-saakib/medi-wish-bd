import { readFileSync, statSync } from 'node:fs';
import { expect, test, type Browser, type Page } from '@playwright/test';
import {
  checkDialog, checkPosts, codePattern, completeRecovery, completionPath, completionPosts, expectRecoveryError,
  fillCheckDialog, holdNext, isRecoveryRoute, lastIssuedCode, looseCopy, loseFirstResponse, newPassword, openRecoveryCard,
  otherCode, passwordFingerprint, recordCheck, recordPage, recordTablesText, recoverForm, recoveryAuditRows,
  recoveryCheckRows, recoveryCopy, recoveryErrorMessages, recoveryPath, recoveryTarget, storedText, type CheckResult,
} from './accountRecoverySupport';
import { ApiSession } from './apiSession';
import { encodedForms, urlScanText } from './profileSupport';
import { hasStatusLog } from './storefrontSupport';
import { signIn, signedInAdmin, signedInModerator } from './support';
import { apiLogPath, apiUrl } from './testApi';

/**
 * Ticket 07 T6 browser regressions: R1 (no recovery for Moderators), secrets kept out of every surface, double submits
 * and lost responses. Written test-first: each test fails on the missing Account recovery card or `/recover-access`.
 * E2E-07-13 and 07-15 are retired (folded into 07-01 and 07-08, or left to `ConcurrentAccountRecoveryIT`).
 */
const t6 = { tag: ['@t07', '@t07-T6'] };

/** A page in a fresh, signed-out context; the caller closes its context. */
async function freshPage(browser: Browser): Promise<Page> {
  return (await browser.newContext()).newPage();
}

/** Each value, in every `encodedForms` encoding, is absent from each surface; failures name the kind and surface. */
function expectAbsent(surfaces: Record<string, string>, values: [string, string][]): void {
  for (const [surface, text] of Object.entries(surfaces)) {
    for (const [kind, value] of values) {
      for (const form of encodedForms(value)) expect(text.includes(form), `the ${kind} in ${surface}`).toBe(false);
    }
  }
}

test('E2E-07-10 R1: a Moderator who uses the staff catalog gets the denial and no recovery request; an Admin gets the card',
  t6, async ({ page, browser, request }) => {
    const target = await recoveryTarget(request);
    await signedInModerator(page);
    const moderator = recordPage(page);
    await page.goto('/staff/categories');
    await expect(page.getByRole('heading', { level: 1, name: 'Categories' })).toBeVisible();
    await expect.poll(() => moderator.calls.some((call) =>
      call.method === 'GET' && call.path === '/api/staff/categories' && call.status === 200), 'the staff catalog read').toBe(true);

    await page.goto(`/admin/users/${target.id}`);
    await expect(page.getByRole('main').getByRole('alert')).toHaveText('Only Admins can manage users.');
    await expect(page.locator('#account-recovery-heading')).toHaveCount(0);
    await expect(checkDialog(page).start).toHaveCount(0);
    await moderator.settled();
    expect(moderator.calls.some((call) => isRecoveryRoute(call.path)), 'no request to a recovery route').toBe(false);

    const adminPage = await freshPage(browser);
    try {
      await signedInAdmin(adminPage);
      const admin = recordPage(adminPage);
      await openRecoveryCard(adminPage, target.id);
      await expect(checkDialog(adminPage).start, 'positive control: the Admin may start a check').toBeVisible();
      await admin.settled();
      expect(admin.calls.some((call) => call.method === 'GET' && call.path === recoveryPath(target.id) && call.status === 200),
        'positive control: the Admin read the overview').toBe(true);
    } finally {
      await adminPage.context().close();
    }
  });

test('E2E-07-11 codes, passwords and contacts stay out of logs, records, storage, URLs, the console and responses',
  t6, async ({ page, browser, request }) => {
    test.setTimeout(180_000);
    const logOffset = statSync(apiLogPath).size;
    const target = await recoveryTarget(request);
    const adminRecord = recordPage(page);
    const admin = await signedInAdmin(page);
    const customerPage = await freshPage(browser);
    const customerRecord = recordPage(customerPage);
    const replacement = newPassword();
    let adminSession: ApiSession | undefined;
    try {
      await test.step('a wrong Admin password, then a confirmed check that shows the code', async () => {
        const ui = checkDialog(page);
        await openRecoveryCard(page, target.id);
        await ui.start.click();
        await fillCheckDialog(page, { method: 'VIDEO_CALL', outcome: 'VERIFIED', password: `${admin.password}-x` });
        await ui.save.click();
        await expect(ui.alert(recoveryCopy.dialog.passwordWrong)).toBeVisible();
        await ui.password.fill(admin.password);
        await ui.save.click();
        await expect(ui.issuedHeading).toBeVisible();
        await ui.done.click();
        await expect(ui.dialog).toBeHidden();
      });
      await adminRecord.settled();
      const code = lastIssuedCode(adminRecord.calls, target.id);
      const issuing = checkPosts(adminRecord.calls, target.id).find((call) => call.status === 200)!;
      const commandId = issuing.requestBody?.commandId;
      expect(commandId, 'the check POST carried a commandId').toBeDefined();

      // The browser replay is E2E-07-14; this one is through the API with the browser's commandId.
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
      },{ message: 'the API log has the completion’s correlated status line', timeout: 10_000 }).toBe(true);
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
      const secrets: [string, string][] = [['recovery code', code], ['normalized recovery code', code.replace(/-/g, '')],
        ['new password', replacement], ['old password', target.user.password], ['Admin password', admin.password]];
      expectAbsent(surfaces, secrets);
      expectAbsent(Object.fromEntries(calls.map((call, index) => [`response ${index} (${call.method} ${call.path})`,
        call.text])), secrets.slice(2));
      expectAbsent(Object.fromEntries(calls.filter((call) => call !== issuing).map((call, index) =>
        [`response ${index} (${call.method} ${call.path})`, call.text])), secrets.slice(0, 2));

      const contacts: [string, string][] = [['mobile', target.user.mobile], ['email', target.user.email],
        ['address line', target.address.addressLine], ['address recipient', target.address.recipientName],
        ['address mobile', target.address.mobile]];
      expectAbsent(surfaces, contacts);
      // Other routes are not scanned for contacts: the Ticket 13 profile GET on the same page carries them by design.
      expectAbsent(Object.fromEntries(calls.filter((call) => isRecoveryRoute(call.path)).map((call, index) =>
        [`recovery response ${index} (${call.method} ${call.path})`, call.text])), contacts);

      expect(logText.includes(target.user.username), 'the username in a new log line').toBe(false);
      expect(records.includes(target.user.username), 'the username in a recovery or audit row').toBe(false);
    } finally {
      await adminSession?.dispose();
      await customerPage.context().close();
    }
  });

test('E2E-07-12 a double submit makes one check and one completion', t6, async ({ page, browser, request }) => {
  const target = await recoveryTarget(request);
  const before = passwordFingerprint(target.user.username);
  const admin = await signedInAdmin(page);
  const adminRecord = recordPage(page);
  const customerPage = await freshPage(browser);
  const customerRecord = recordPage(customerPage);
  try {
    const ui = checkDialog(page);
    await openRecoveryCard(page, target.id);
    await ui.start.click();
    await fillCheckDialog(page, { method: 'IN_PERSON', outcome: 'VERIFIED', password: admin.password });
    const releaseCheck = await holdNext(page, (url, method) => method === 'POST' && url.pathname === recoveryPath(target.id));
    await ui.save.dblclick();
    await page.keyboard.press('Enter');
    await expect(ui.saving).toBeDisabled();
    releaseCheck();
    await expect(ui.issuedHeading).toBeVisible();
    await ui.done.click();
    await adminRecord.settled();
    const code = lastIssuedCode(adminRecord.calls, target.id);

    const form = recoverForm(customerPage);
    await customerPage.goto('/recover-access');
    await form.username.fill(target.user.username);
    await form.code.fill(code);
    await form.password.fill(newPassword());
    const releaseCompletion = await holdNext(customerPage, (url, method) => method === 'POST' && url.pathname === completionPath);
    await form.submit.dblclick();
    await customerPage.keyboard.press('Enter');
    await expect(form.submitting).toBeDisabled();
    releaseCompletion();
    await expect(form.success).toBeVisible();

    await adminRecord.settled();
    await customerRecord.settled();
    expect(checkPosts(adminRecord.calls, target.id).map((call) => call.status), 'one check POST').toEqual([200]);
    expect(completionPosts(customerRecord.calls).map((call) => call.status), 'one completion POST').toEqual([204]);
    expect(recoveryCheckRows(target.user.username), 'one check row').toHaveLength(1);
    expect(passwordFingerprint(target.user.username) !== before, 'the password changed').toBe(true);
    expect(recoveryAuditRows(target.user.username).filter((row) => row.eventType === 'ACCOUNT_RECOVERY_COMPLETED'))
      .toHaveLength(1);
  } finally {
    await customerPage.context().close();
  }
});

test('E2E-07-14 a lost check or completion response is retried safely', t6, async ({ page, browser, request }) => {
  test.setTimeout(180_000);
  const target = await recoveryTarget(request);
  const admin = await signedInAdmin(page);
  const adminRecord = recordPage(page);
  const replacement = newPassword();
  let code = '';

  await test.step('Admin side: the lost check is replayed without a code; a new check issues a new code', async () => {
    const ui = checkDialog(page);
    const answers = await loseFirstResponse(page, (url, method) => method === 'POST' && url.pathname === recoveryPath(target.id));
    await openRecoveryCard(page, target.id);
    await ui.start.click();
    await fillCheckDialog(page, { method: 'VIDEO_CALL', outcome: 'VERIFIED', password: admin.password });
    await ui.save.click();
    await expect(ui.alert(recoveryCopy.dialog.saveFailed)).toBeVisible();
    await ui.password.fill(admin.password);
    await ui.save.click();
    await expect(ui.dialog.getByText(looseCopy(recoveryCopy.dialog.replayed))).toBeVisible();
    await expect(ui.code, 'the replay view shows no code').toHaveCount(0);
    await adminRecord.settled();
    const [lost, replayed] = checkPosts(adminRecord.calls, target.id);
    expect([lost?.status, replayed?.status], 'the lost and the replayed check POST').toEqual([null, 200]);
    expect(lost.requestBody?.commandId, 'the lost check POST carried a commandId').toBeDefined();
    expect(replayed.requestBody?.commandId, 'the retry resends the same commandId').toBe(lost.requestBody?.commandId);
    expect(answers[0]?.status, 'the server saved the lost check').toBe(200);
    const lostCode = (JSON.parse(answers[0].text) as CheckResult).recoveryCode ?? '';
    expect(codePattern.test(lostCode), 'the lost answer held a code').toBe(true);
    expect(recoveryCheckRows(target.user.username), 'one check row after the replay').toHaveLength(1);
    await ui.done.click();
    await expect(ui.dialog).toBeHidden();

    await ui.start.click();
    await fillCheckDialog(page, { method: 'VIDEO_CALL', outcome: 'VERIFIED', password: admin.password });
    await ui.save.click();
    await expect(ui.issuedHeading).toBeVisible();
    await adminRecord.settled();
    const posts = checkPosts(adminRecord.calls, target.id);
    expect(posts.at(-1)!.requestBody?.commandId, 'a new check has a new commandId').not.toBe(lost.requestBody?.commandId);
    code = lastIssuedCode(adminRecord.calls, target.id);
    expect(code === lostCode, 'the new check issued a new code').toBe(false);
    await ui.done.click();
    await expectRecoveryError(await completeRecovery(request, { username: target.user.username, recoveryCode: lostCode,
      newPassword: replacement }), 400, 'RECOVERY_CODE_INVALID', recoveryErrorMessages.RECOVERY_CODE_INVALID);
  });

  await test.step('Customer side: the lost completion keeps username and code; the retry gets the uniform answer', async () => {
    const customerPage = await freshPage(browser);
    try {
      const form = recoverForm(customerPage);
      await customerPage.goto('/recover-access');
      await form.username.fill(target.user.username);
      await form.code.fill(code);
      await form.password.fill(replacement);
      const answers = await loseFirstResponse(customerPage, (url, method) => method === 'POST' && url.pathname === completionPath);
      await form.submit.click();
      await expect(form.networkError).toBeVisible();
      expect(answers[0]?.status, 'the server completed the lost request').toBe(204);
      await expect(form.username).toHaveValue(target.user.username);
      expect(await form.code.inputValue() === code, 'the code field keeps the code').toBe(true);
      await expect(form.password).toHaveValue('');
      await form.password.fill(replacement);
      await form.submit.click();
      await expect(form.codeInvalid).toBeVisible();
      await signIn(customerPage, target.user.username, replacement);
      await expect(customerPage).toHaveURL('/account');
    } finally {
      await customerPage.context().close();
    }
  });
});
