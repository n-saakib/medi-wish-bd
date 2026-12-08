import { randomUUID } from 'node:crypto';
import { readFileSync, statSync } from 'node:fs';
import type { Browser, Locator, Page } from '@playwright/test';
import { holdNext, recordCheck, recordPage, recoveryOverview } from './accountRecoverySupport';
import {
  ApiSession, apiStaff, apiSuperAdmin, changeRole, findUser, readUserRoles,
} from './apiSession';
import { expect, token } from './catalogSupport';
import { test, watchStorageWrites } from './cartSupport';
import { orderIdOf, secretForms, stubClipboard, tablesContaining } from './checkoutSupport';
import { guestOrdersUi, placeAccountOrder, seedGuestOrdersProduct } from './guestOrdersSupport';
import {
  auditRowsOfCommand, commandAs, expectGuestAccess, expectRegenerated, expectRegenerationError,
  expectRegenerationResponse, guestLookupStatus, guestPasswordApi, guestPasswordCopy, guestPasswordUi,
  isRegenerateRequest, maxNoteLength, placeRegenerationOrder, regenerateBody, regenerateInPage,
  regenerateResponseWhere, regenerationAudit, syntheticNote, userCredentialFingerprint,
  type RegenerationMethod, type RegenerationOrder, type RegenerationOutcome,
} from './guestPasswordSupport';
import { browserStoreText, bumpCredentialVersion, credentialVersion } from './guestTrackingSupport';
import { expectSame, expectSameNotFound, holdsAny } from './orderHistorySupport';
import { encodedForms, syntheticMobile, urlScanText } from './profileSupport';
import {
  acceptedSnapshot, expectStaffDetailResponse, expectStaffError, isStaffDetailRequest, openStaffDetail, queueUi,
  staffDetailResponseWhere, staffDetailUi, staffOrderRoutes, staffOrdersApi, storedOrderOf,
} from './staffOrdersSupport';
import { completeLogLines, hasStatusLog } from './storefrontSupport';
import { registerThroughApi, signIn, signInStaff, signedInModerator } from './support';
import { apiLogPath, apiUrl, frontendUrl, grantRole } from './testApi';

/**
 * Ticket 45 T6 regression, security and recovery specs (E2E-45-10…15) against the real jar, PostgreSQL and the built
 * Next server. Each test places its own guest Orders on fresh unique mobiles; one Order per verifier-changing case. No
 * password, note, mobile or Tracking Number is written to a title, log or assertion message: comparisons are booleans
 * and messages name the step. The API halves of E2E-45-11, 13 and 14 are in `guestPasswordApi.spec.ts`.
 *
 * Written test-first on 2026-12-08. Before the feature each test fails at its first positive control: the staff detail
 * has no **Guest password** section.
 */
const t6 = (...extra: string[]) => ({ tag: ['@t45', '@t45-T6', ...extra] });
const expiredStatus = 'Your session has expired. Please sign in again.';

/** Records the page's answered staff detail reads and command answers, in order, plus markers the test adds. */
function recordSequence(page: Page): string[] {
  const events: string[] = [];
  page.on('response', (response) => {
    if (response.status() === 401) return;
    const url = new URL(response.url());
    const method = response.request().method();
    if (isStaffDetailRequest(url, method)) events.push('detail');
    else if (isRegenerateRequest(url, method)) events.push('command');
  });
  return events;
}

/** The command bodies the page sent (each send, including a resend after a refresh), as parsed objects. */
function recordCommandBodies(page: Page): { commandId: string; credentialVersion: number }[] {
  const bodies: { commandId: string; credentialVersion: number }[] = [];
  page.on('request', (request) => {
    if (!isRegenerateRequest(new URL(request.url()), request.method())) return;
    bodies.push(JSON.parse(request.postData() ?? '{}') as { commandId: string; credentialVersion: number });
  });
  return bodies;
}

/** Opens the dialog when it is closed and fills the three fields; presses nothing. */
async function fillDialog(page: Page, input: {
  methods: RegenerationMethod[]; outcome: RegenerationOutcome; note: string;
}): Promise<void> {
  const ui = guestPasswordUi(page);
  if (!await ui.dialog.isVisible()) {
    await ui.regenerate.click();
    await expect(ui.dialog).toBeVisible();
  }
  for (const name of input.methods) await ui.method(name).check();
  await ui.note.fill(input.note);
  await ui.outcome(input.outcome).check();
}

function escapedPattern(text: string): RegExp {
  return new RegExp(text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
}

/** A field (or group) is described by its inline error `text`. */
async function expectDescribedBy(field: Locator, text: string, what: string): Promise<void> {
  await expect(field, what).toHaveAccessibleDescription(escapedPattern(text));
}

/** Whether keyboard focus is on `scope` or inside it. */
function focusWithin(scope: Locator): Promise<boolean> {
  return scope.evaluate((element) => element.contains(document.activeElement));
}

/** A Customer or DeliveryPerson in a fresh context: signed in, then sent away from the guest Order's staff page. */
async function expectTurnedAway(browser: Browser, user: { username: string; password: string }, orderId: string,
  what: string): Promise<void> {
  const context = await browser.newContext({ baseURL: frontendUrl });
  try {
    const page = await context.newPage();
    const staffCalls: string[] = [];
    page.on('request', (request) => {
      if (new URL(request.url()).pathname.startsWith('/api/staff/')) staffCalls.push(request.method());
    });
    await signIn(page, user.username, user.password);
    await expect(page, `${what}: signed in`).not.toHaveURL(/\/sign-in(?:\?|$)/);
    await page.goto(staffOrderRoutes.detailPage(orderId));
    await expect(page, `${what}: sent to the account page`).toHaveURL('/account');
    await expect(guestPasswordUi(page).sectionHeading, `${what}: no Guest password section`).toHaveCount(0);
    await expect(guestPasswordUi(page).regenerate, `${what}: no Regenerate password control`).toHaveCount(0);
    expect(staffCalls, `${what}: no staff request`).toEqual([]);
  } finally {
    await context.close();
  }
}

test.describe('E2E-45-10 once-only display', () => {
  test('E2E-45-10 the password is shown once and reaches no URL, storage, title, console or later answer, through every exit',
    t6('@regression', '@security'), async ({ page, actors, playwright }) => {
      test.setTimeout(420_000);
      const admin = await actors('admin');
      const product = await seedGuestOrdersProduct(admin);
      const g = await placeRegenerationOrder(playwright, product, syntheticMobile());
      const marker = token();
      const note = `${syntheticNote} ${marker}`;
      const m = await signedInModerator(page);
      const recorded = recordPage(page);
      const writes = await watchStorageWrites(page);
      const clipboard = await stubClipboard(page);
      const ui = guestPasswordUi(page);
      const seen: string[] = [];
      const samples: string[] = [];
      const titles: string[] = [];
      const sample = async () => {
        samples.push(await browserStoreText(page));
        titles.push(await page.title());
      };
      expect(m.username.length > 0, 'a Moderator is signed in').toBe(true);

      await openStaffDetail(page, g.orderId, storedOrderOf(g.trackingNumber));
      await sample();

      for (const exit of ['Done', 'Escape', 'reload', 'Back'] as const) {
        await test.step(`the panel is shown once and gone after ${exit}`, async () => {
          const done = await regenerateInPage(page, { methods: ['PRODUCTS'], outcome: 'VERIFIED', note });
          const password = done.password!;
          expect(password !== null && password.length > 0, 'a fresh password is shown').toBe(true);
          seen.push(password);
          await expect(ui.password).toHaveCount(1);
          await expect(ui.password).toHaveAttribute('translate', 'no');
          const userSelect = await ui.password.first().evaluate((element) => getComputedStyle(element).userSelect);
          expect(userSelect === 'none', 'the password is selectable').toBe(false);
          await sample();
          const forms = seen.flatMap((value) => [...secretForms(value), ...encodedForms(value)]);
          expect(holdsAny(`${samples.at(-1)}\n${titles.at(-1)}`, forms), 'no store, URL or title holds a password while shown')
            .toBe(false);

          if (exit === 'Done') {
            const before = clipboard.writes.length;
            await ui.copy.click();
            await expect(ui.copied, 'Copy reports success').toBeVisible();
            const written = clipboard.writes.slice(before);
            expect(written.length === 1 && written[0] === password, 'Copy wrote exactly the password once').toBe(true);
          }

          if (exit === 'Done' || exit === 'Escape') {
            const reloaded = staffDetailResponseWhere(page);
            if (exit === 'Done') await ui.done.click();
            else await page.keyboard.press('Escape');
            await reloaded;
            await expect(ui.dialog, `the dialog is closed after ${exit}`).toBeHidden();
          } else if (exit === 'reload') {
            const reloaded = staffDetailResponseWhere(page);
            await page.reload();
            await reloaded;
            await expect(ui.sectionHeading).toBeVisible();
          } else {
            await page.goBack();
            await expect(page, 'Back leaves the Order page').toHaveURL('/staff');
            expect((await page.locator('body').innerText()).includes(password), 'the page behind holds no password').toBe(false);
            // Forward loads the page anew (session restore, then the detail read), like the reload exit above.
            const reloaded = staffDetailResponseWhere(page);
            await page.goForward();
            await reloaded;
            await expect(ui.sectionHeading).toBeVisible();
          }
          await expect(ui.dialog, 'no dialog remains').toHaveCount(0);
          await expect(ui.anyPassword(ui.main), `no password text on the page after ${exit}`).toHaveCount(0);
          expect((await page.locator('body').innerText()).includes(password), `the body holds no password after ${exit}`)
            .toBe(false);
          await sample();
        });
      }

      await test.step('no URL, title, console line, storage write, history state or later answer holds a password', async () => {
        await recorded.settled();
        const forms = seen.flatMap((value) => [...secretForms(value), ...encodedForms(value)]);
        const scanned = [
          ...recorded.urls.map(urlScanText),
          ...recorded.calls.map((call) => urlScanText(`${apiUrl}${call.path}${call.query}`)),
          ...titles, ...recorded.console, ...writes.map((write) => `${write.key}=${write.value}`), ...samples,
        ];
        expect(scanned.some((text) => holdsAny(text, forms)), 'no URL, title, console line, write or store holds a password')
          .toBe(false);
        const commands = recorded.calls.filter((call) => call.method === 'POST' && call.path.endsWith('/guest-password')
          && call.status === 200);
        expect(commands.length, 'four commands answered').toBe(4);
        expect(commands.every((call) => holdsAny(call.text, forms)), 'only the command answers carry a password').toBe(true);
        const others = recorded.calls.filter((call) => !call.path.endsWith('/guest-password'));
        expect(others.some((call) => holdsAny(call.text, [...forms, marker])), 'no other API answer holds a password or the note')
          .toBe(false);
        const details = others.filter((call) => call.method === 'GET' && call.status === 200
          && /^\/api\/staff\/orders\/[^/]+$/.test(call.path));
        expect(details.length > 0, 'the detail was read').toBe(true);
        for (const call of details) expectGuestAccess(JSON.parse(call.text), 'GUEST');
        const keys = Object.keys((JSON.parse(details.at(-1)!.text) as { guestAccess: object }).guestAccess);
        expect(keys, 'guestAccess has exactly credentialVersion').toEqual(['credentialVersion']);
      });

      await test.step('the audit holds four VERIFIED rows and no password; no table holds the last password', async () => {
        const audit = regenerationAudit(g.orderId, seen);
        expect(audit.rows, 'four audit rows').toBe(4);
        expect(audit.holdsSecret, 'no audit row holds a password or a hash').toBe(false);
        expect(tablesContaining([g.trackingNumber]), 'positive control: the Tracking Number is in orders').toContain('orders');
        expect(tablesContaining(secretForms(seen.at(-1)!)), 'no table holds the last password').toEqual([]);
        expect(credentialVersion(g.trackingNumber), 'four regenerations').toBe(5);
      });
    });
});

test.describe('E2E-45-11 wrong actors and a revoked staff session (browser)', () => {
  test('E2E-45-11 Customers and DeliveryPersons see no section; a demoted Moderator\'s command answers 401 and signs the page out',
    t6('@security', '@cross-08-45'), async ({ page, browser, actors, api, playwright }) => {
      test.setTimeout(420_000);
      const admin = await actors('admin');
      const product = await seedGuestOrdersProduct(admin);
      const g = await placeRegenerationOrder(playwright, product, syntheticMobile());
      const customer = await registerThroughApi(api);
      const delivery = await registerThroughApi(api);
      grantRole(delivery.username, 'DELIVERY_PERSON');

      await test.step('step 1: a signed-out visitor goes to sign-in and no staff request is made', async () => {
        const staffCalls: string[] = [];
        page.on('request', (request) => {
          if (new URL(request.url()).pathname.startsWith('/api/staff/')) staffCalls.push(request.method());
        });
        await page.goto(staffOrderRoutes.detailPage(g.orderId));
        await expect(page).toHaveURL(/\/sign-in(?:\?|$)/);
        await expect(guestPasswordUi(page).sectionHeading).toHaveCount(0);
        expect(staffCalls, 'no staff request while signed out').toEqual([]);
      });

      await test.step('step 2: a Customer and a DeliveryPerson see no Guest password section and no staff page', async () => {
        await expectTurnedAway(browser, customer, g.orderId, 'the Customer');
        await expectTurnedAway(browser, delivery, g.orderId, 'the DeliveryPerson');
      });

      const m = await signedInModerator(page);
      const owner = await apiSuperAdmin(api);
      const mId = (await findUser(owner.session, m.username)).id;
      const statuses: number[] = [];
      page.on('response', (response) => {
        if (isRegenerateRequest(new URL(response.url()), response.request().method())) statuses.push(response.status());
      });
      let demoted = false;
      try {
        await test.step('step 3: M is demoted with the dialog open; Record verification answers 401 and the page signs M out', async () => {
          const ui = guestPasswordUi(page);
          await openStaffDetail(page, g.orderId, storedOrderOf(g.trackingNumber));
          await fillDialog(page, { methods: ['PRODUCTS'], outcome: 'VERIFIED', note: syntheticNote });
          const watcher = await ApiSession.signIn(m);
          try {
            await changeRole(owner.session, mId, 'CUSTOMER', (await readUserRoles(owner.session, mId)).rolesVersion);
            demoted = true;
            await ui.record.click();
            await expect(page).toHaveURL(/\/sign-in(?:\?|$)/);
            await expect(page.getByRole('status').filter({ hasText: expiredStatus })).toBeVisible();
            expect(statuses.length, 'the command reached the server').toBeGreaterThan(0);
            expect(statuses.every((status) => status === 401), 'every command answer is 401, not 403').toBe(true);
            await expect(ui.password, 'no password after the sign-out').toHaveCount(0);

            const old = await guestPasswordApi(watcher).send(g.orderId, JSON.stringify(regenerateBody(1)), 'application/json',
              watcher.accessToken);
            await expectRegenerationError(old, 401, 'AUTHENTICATION_REQUIRED', [g.password]);
          } finally {
            await watcher.dispose();
          }
          const demotedSession = await ApiSession.signIn(m);
          try {
            await expectRegenerationError(await commandAs(demotedSession, g.orderId, regenerateBody(1)), 403, 'ACCESS_DENIED',
              [g.password]);
          } finally {
            await demotedSession.dispose();
          }
          expect(credentialVersion(g.trackingNumber), 'the version is unchanged').toBe(1);
          expect(regenerationAudit(g.orderId).rows, 'no audit row').toBe(0);
          expect(await guestLookupStatus(playwright, g.trackingNumber, g.password), 'the password still opens the Order').toBe(204);
        });
      } finally {
        if (demoted) {
          await changeRole(owner.session, mId, 'MODERATOR', (await readUserRoles(owner.session, mId)).rolesVersion);
        }
        await owner.session.dispose();
      }

      await test.step('step 4: M, a Moderator again, signs in with the password and regenerates once', async () => {
        await signInStaff(page, m);
        await openStaffDetail(page, g.orderId, storedOrderOf(g.trackingNumber));
        const done = await regenerateInPage(page, { methods: ['PRODUCTS'], outcome: 'VERIFIED', note: syntheticNote });
        await expectRegenerationResponse(done.response, { outcome: 'VERIFIED', replayed: false, version: 2 });
        expect(regenerationAudit(g.orderId).rows, 'one audit row').toBe(1);
      });
    });
});

test.describe('E2E-45-12 R1: no reset of registered accounts, no bulk or mobile reset', () => {
  test('E2E-45-12 R1: an account Order is not found; a regeneration leaves the account, a sibling and the log untouched',
    t6('@regression', '@security', '@cross-44-45', '@cross-33-45'), async ({ page, actors, api, playwright }) => {
      test.setTimeout(480_000);
      const logOffset = statSync(apiLogPath).size;
      const admin = await actors('admin');
      const product = await seedGuestOrdersProduct(admin);
      const mobile = syntheticMobile();
      const k = await registerThroughApi(api);
      const a = await placeAccountOrder(api, k, product, mobile);
      const aId = orderIdOf(a);
      const g = await placeRegenerationOrder(playwright, product, mobile);
      const s = await placeRegenerationOrder(playwright, product, mobile);
      const mod = await apiStaff(api, 'MODERATOR');
      const adm = await apiStaff(api, 'ADMIN');
      const marker = token();
      const note = `${syntheticNote} ${marker}`;
      const before = {
        accepted: acceptedSnapshot([a, g.trackingNumber, s.trackingNumber]),
        customer: userCredentialFingerprint(k.mobile),
        sibling: credentialVersion(s.trackingNumber),
      };
      let p1 = '';
      let lastRequestId = '';
      try {
        await test.step('step 1: the account Order is not found, like an unknown or malformed id, and has no guestAccess', async () => {
          const body = regenerateBody(1, { note });
          await expectSameNotFound([
            await commandAs(mod.session, aId, body), await commandAs(mod.session, randomUUID(), body),
            await commandAs(mod.session, 'not-a-uuid', body),
          ], [a, k.password, marker]);
          const detail = await expectStaffDetailResponse(await staffOrdersApi(mod.session).detail(aId), storedOrderOf(a),
            { id: aId });
          expect(detail.guestAccess, 'an account Order has no guestAccess').toBeNull();
          expect(regenerationAudit(aId).rows, 'no audit row for the account Order').toBe(0);
        });

        await test.step('step 2: a Moderator gets 403 on the account-recovery routes; the Customer\'s password still signs in', async () => {
          const userId = (await findUser(adm.session, k.username)).id;
          await expectStaffError(await recoveryOverview(mod.session, userId), 403, 'ACCESS_DENIED');
          await expectStaffError(await recordCheck(mod.session, userId,
            { method: 'VIDEO_CALL', outcome: 'NOT_VERIFIED', password: mod.user.password }), 403, 'ACCESS_DENIED');
          const session = await ApiSession.signIn(k);
          await session.dispose();
          expect(userCredentialFingerprint(k.mobile) === before.customer, 'the Customer\'s row is unchanged').toBe(true);
        });

        await test.step('step 3: the browser lists the mobile, offers no regenerate control on the list or queue, and opens G', async () => {
          await signInStaff(page, mod.user);
          const list = guestOrdersUi(page);
          await list.open();
          await list.filterBy({ mobile });
          await expect(list.row(g.trackingNumber)).toBeVisible();
          await expect(list.row(s.trackingNumber)).toBeVisible();
          await expect(list.row(a), 'the account Order is not in the guest list').toHaveCount(0);
          await expect(list.main.getByRole('button', { name: /regenerate|reset/i }), 'no reset control on the list').toHaveCount(0);
          await expect(list.main.getByRole('link', { name: /regenerate|reset/i })).toHaveCount(0);
          const queue = queueUi(page);
          await queue.open();
          await expect(queue.main.getByRole('button', { name: /regenerate|reset/i }), 'no reset control on the queue').toHaveCount(0);
          await list.open();
          await list.filterBy({ mobile });
          const opened = staffDetailResponseWhere(page);
          await list.rowLink(g.trackingNumber).click();
          await expectStaffDetailResponse(await opened, storedOrderOf(g.trackingNumber), { id: g.orderId });
          await expect(guestPasswordUi(page).sectionHeading, 'G\'s detail offers the section').toBeVisible();
        });

        await test.step('step 4: an account Order\'s detail offers no Guest password section', async () => {
          await openStaffDetail(page, aId, storedOrderOf(a));
          await expect(staffDetailUi(page).trackingHeading(a)).toBeVisible();
          await expect(guestPasswordUi(page).sectionHeading).toHaveCount(0);
          await expect(guestPasswordUi(page).regenerate).toHaveCount(0);
        });

        await test.step('step 5: regenerating G leaves A, its Customer and the sibling S untouched', async () => {
          await openStaffDetail(page, g.orderId, storedOrderOf(g.trackingNumber));
          const done = await regenerateInPage(page, { methods: ['PRODUCTS', 'ADDRESS'], outcome: 'VERIFIED', note });
          await expectRegenerationResponse(done.response, { outcome: 'VERIFIED', replayed: false, version: 2 });
          p1 = done.password!;
          expect(p1.length > 0, 'a password was shown').toBe(true);
          await guestPasswordUi(page).done.click();
          expect(credentialVersion(g.trackingNumber), 'G moved to version 2').toBe(2);
          expectSame(acceptedSnapshot([a, g.trackingNumber, s.trackingNumber]), before.accepted,
            'the three Orders\' lines, totals, contacts and status are unchanged');
          expect(credentialVersion(s.trackingNumber) === before.sibling, 'the sibling keeps its version').toBe(true);
          expect(regenerationAudit(s.orderId).rows, 'the sibling has no audit row').toBe(0);
          expect(regenerationAudit(aId).rows, 'the account Order has no audit row').toBe(0);
          expect(userCredentialFingerprint(k.mobile) === before.customer, 'the Customer\'s row is unchanged').toBe(true);
          expect(await guestLookupStatus(playwright, s.trackingNumber, s.password), 'S\'s password still opens S').toBe(204);
          const session = await ApiSession.signIn(k);
          await session.dispose();
        });

        await test.step('step 6: no route takes a mobile or several Orders; no bulk path answers', async () => {
          for (const extra of [{ mobile }, { orderIds: [g.orderId, s.orderId] }]) {
            const response = await commandAs(mod.session, g.orderId, regenerateBody(2, extra));
            await expectRegenerationError(response, 400, 'INVALID_REQUEST', [mobile, g.orderId, s.orderId]);
          }
          for (const path of ['/api/staff/orders/guest-password', '/api/staff/guest-orders/guest-password',
            '/api/staff/guest-passwords']) {
            const response = await mod.session.call('POST', path, {
              data: JSON.stringify(regenerateBody(2)), headers: { 'Content-Type': 'application/json' },
            });
            expect(response.status() >= 400 && response.status() < 500, 'a bulk or mobile path answers a client error').toBe(true);
          }
          expect(credentialVersion(g.trackingNumber), 'G is still at version 2').toBe(2);
          expect(credentialVersion(s.trackingNumber) === before.sibling, 'S is unchanged').toBe(true);
          expect(regenerationAudit(g.orderId).rows, 'one audit row on G').toBe(1);
        });

        await test.step('step 7: a later request is logged and the log slice holds no password or note', async () => {
          const response = await staffOrdersApi(mod.session).detail(g.orderId);
          lastRequestId = response.headers()['x-request-id'] ?? '';
          expect(response.status(), 'the closing read').toBe(200);
          let slice = '';
          await expect.poll(() => {
            slice = completeLogLines(readFileSync(apiLogPath).subarray(logOffset).toString('utf8'));
            return hasStatusLog(slice, lastRequestId, 200);
          }, { message: 'the closing read is logged', timeout: 15_000 }).toBe(true);
          const values = [g, s].flatMap((order: RegenerationOrder) => secretForms(order.password))
            .concat(secretForms(p1), secretForms(k.password), [marker, '$argon2id']);
          expect(holdsAny(slice, values), 'the API log holds no password, note or verifier').toBe(false);
        });
      } finally {
        await mod.session.dispose();
        await adm.session.dispose();
      }
    });
});

test.describe('E2E-45-13 stale credential version (browser half)', () => {
  test('E2E-45-13 a stale version closes the dialog, reloads and warns without a password; a deliberate retry succeeds',
    t6('@cross-30-45'), async ({ page, actors, playwright }) => {
      test.setTimeout(300_000);
      const admin = await actors('admin');
      const product = await seedGuestOrdersProduct(admin);
      const g = await placeRegenerationOrder(playwright, product, syntheticMobile());
      await signedInModerator(page);
      const ui = guestPasswordUi(page);
      const events = recordSequence(page);

      await openStaffDetail(page, g.orderId, storedOrderOf(g.trackingNumber));
      await ui.regenerate.click();
      await expect(ui.dialog).toBeVisible();

      await test.step('the version moves behind staff\'s back; Record verification answers 409 STALE_UPDATE', async () => {
        expect(bumpCredentialVersion(g.trackingNumber), 'the credential version moved').toBe(2);
        const reloaded = staffDetailResponseWhere(page);
        const stale = await regenerateInPage(page, { methods: ['ADDRESS'], outcome: 'VERIFIED', note: syntheticNote });
        await expectRegenerationError(stale.response, 409, 'STALE_UPDATE', [g.password]);
        expect(stale.password === null, 'no password after a stale answer').toBe(true);
        expect(stale.sent.credentialVersion, 'the command carried the loaded version').toBe(1);

        await expect(ui.dialog, 'the dialog closes').toBeHidden();
        const detail = await expectStaffDetailResponse(await reloaded, storedOrderOf(g.trackingNumber), { id: g.orderId });
        expectGuestAccess(detail, 'GUEST', 2);
        await expect(ui.stale, 'the warning shows').toBeVisible();
        await expect(ui.password, 'no password element').toHaveCount(0);
        await expect(ui.anyPassword(ui.main), 'no password text anywhere on the page').toHaveCount(0);
        expect(events.filter((event) => event === 'detail').length, 'the detail reloaded once after the open').toBe(2);
        expect(auditRowsOfCommand(stale.sent.commandId), 'no audit row for the stale command').toBe(0);
        expect(regenerationAudit(g.orderId).rows, 'no audit row').toBe(0);
        expect(credentialVersion(g.trackingNumber), 'the version is the bumped one').toBe(2);
        expect(await guestLookupStatus(playwright, g.trackingNumber, g.password), 'the verifier is unchanged').toBe(204);
      });

      await test.step('a deliberate second attempt at the new version succeeds', async () => {
        const second = await regenerateInPage(page, { methods: ['ADDRESS'], outcome: 'VERIFIED', note: syntheticNote });
        expect(second.sent.credentialVersion, 'the command carries the reloaded version').toBe(2);
        await expectRegenerationResponse(second.response,
          { outcome: 'VERIFIED', replayed: false, version: 3, commandId: second.sent.commandId });
        await expect(ui.password).toHaveCount(1);
        await ui.done.click();
        await expect(ui.dialog).toBeHidden();
        expect(credentialVersion(g.trackingNumber), 'the version moved once more').toBe(3);
        expect(regenerationAudit(g.orderId).rows, 'one audit row').toBe(1);
      });
    });
});

test.describe('E2E-45-14 invalid and oversized input (browser half)', () => {
  test('E2E-45-14 an empty, blank or oversized form shows linked inline errors and sends nothing; Escape and Cancel close silently',
    t6('@security'), async ({ page, actors, playwright }) => {
      test.setTimeout(300_000);
      const admin = await actors('admin');
      const product = await seedGuestOrdersProduct(admin);
      const g = await placeRegenerationOrder(playwright, product, syntheticMobile());
      await signedInModerator(page);
      const ui = guestPasswordUi(page);
      const sent = recordCommandBodies(page);
      await openStaffDetail(page, g.orderId, storedOrderOf(g.trackingNumber));
      const { methods, note, outcome } = guestPasswordCopy.validation;

      await test.step('an empty form shows all three messages, linked to their fields, focus on the first, no request', async () => {
        await ui.regenerate.click();
        await expect(ui.dialog).toBeVisible();
        await ui.record.click();
        for (const text of [methods, note, outcome]) await expect(ui.invalid(text)).toBeVisible();
        await expectDescribedBy(ui.methods, methods, 'the methods group is described by its error');
        await expectDescribedBy(ui.note, note, 'the note is described by its error');
        await expectDescribedBy(ui.outcomes, outcome, 'the outcome group is described by its error');
        expect(await focusWithin(ui.methods), 'focus moves to the first invalid field').toBe(true);
        expect(sent.length, 'no request was sent').toBe(0);
        await expect(ui.dialog, 'the dialog stays open').toBeVisible();
      });

      await test.step('with a method ticked, the note and outcome messages remain and focus moves to the note', async () => {
        await ui.method('PRODUCTS').check();
        await ui.record.click();
        await expect(ui.invalid(methods)).toHaveCount(0);
        await expect(ui.invalid(note)).toBeVisible();
        await expect(ui.invalid(outcome)).toBeVisible();
        await expect(ui.note, 'focus moves to the note').toBeFocused();
        expect(sent.length, 'no request was sent').toBe(0);
      });

      await test.step('a blank note is refused', async () => {
        await ui.note.fill('   ');
        await ui.outcome('VERIFIED').check();
        await ui.record.click();
        await expect(ui.invalid(note)).toBeVisible();
        await expect(ui.invalid(outcome)).toHaveCount(0);
        await expectDescribedBy(ui.note, note, 'the note is described by its error');
        expect(sent.length, 'no request was sent').toBe(0);
      });

      await test.step('a note over 500 characters is cut at the limit by the field', async () => {
        await expect(ui.note, 'the note field has the server limit').toHaveAttribute('maxlength', String(maxNoteLength));
        await ui.note.fill('n'.repeat(maxNoteLength + 1));
        expect((await ui.note.inputValue()).length, 'the field stops at the limit').toBe(maxNoteLength);
        expect(sent.length, 'no request was sent').toBe(0);
      });

      await test.step('Escape and Cancel close the dialog without a request', async () => {
        await page.keyboard.press('Escape');
        await expect(ui.dialog).toBeHidden();
        await ui.regenerate.click();
        await expect(ui.dialog).toBeVisible();
        await ui.cancel.click();
        await expect(ui.dialog).toBeHidden();
        expect(sent.length, 'no request was sent').toBe(0);
        expect(credentialVersion(g.trackingNumber), 'the version is unchanged').toBe(1);
        expect(regenerationAudit(g.orderId).rows, 'no audit row').toBe(0);
        expect(await guestLookupStatus(playwright, g.trackingNumber, g.password), 'the password still opens the Order').toBe(204);
      });

      await test.step('a valid form sends exactly one command (positive control)', async () => {
        const done = await regenerateInPage(page, { methods: ['PRODUCTS'], outcome: 'VERIFIED', note: syntheticNote });
        const answer = JSON.parse(await done.response.text()) as unknown;
        expectRegenerated(answer, { outcome: 'VERIFIED', replayed: false, version: 2, commandId: done.sent.commandId });
        expect(sent.length, 'one command was sent').toBe(1);
      });
    });
});

test.describe('E2E-45-15 failure states keep the dialog honest', () => {
  test('E2E-45-15 an in-flight dialog cannot close or resubmit; a failed send keeps the command id; a reload starts a new one',
    t6('@recovery'), async ({ page, actors, playwright }) => {
      test.setTimeout(480_000);
      const admin = await actors('admin');
      const product = await seedGuestOrdersProduct(admin);
      const [a, b, c, d, e] = [
        await placeRegenerationOrder(playwright, product, syntheticMobile()),
        await placeRegenerationOrder(playwright, product, syntheticMobile()),
        await placeRegenerationOrder(playwright, product, syntheticMobile()),
        await placeRegenerationOrder(playwright, product, syntheticMobile()),
        await placeRegenerationOrder(playwright, product, syntheticMobile()),
      ];
      await signedInModerator(page);
      const ui = guestPasswordUi(page);
      const sent = recordCommandBodies(page);
      const requestSeen = () => page.waitForRequest((request) => isRegenerateRequest(new URL(request.url()), request.method()));
      const diagnostic = `diagnostic-${token()}`;
      const failWith = async (status: number, code: string) => {
        let intercepted = 0;
        await page.route((url) => url.href.startsWith(apiUrl), async (route) => {
          if (intercepted > 0 || !isRegenerateRequest(new URL(route.request().url()), route.request().method())) {
            return route.fallback();
          }
          intercepted += 1;
          await route.fulfill({ status, contentType: 'application/json',
            json: { code, message: diagnostic, requestId: 'synthetic-regenerate-error' } });
        });
      };

      await test.step('A: while held, Cancel and Record are disabled, a double click sends one request, Escape stays open', async () => {
        await openStaffDetail(page, a.orderId, storedOrderOf(a.trackingNumber));
        const release = await holdNext(page, isRegenerateRequest);
        await fillDialog(page, { methods: ['PRODUCTS'], outcome: 'VERIFIED', note: syntheticNote });
        const requested = requestSeen();
        await ui.record.dblclick();
        await requested;
        await expect(ui.record, 'Record verification is disabled while pending').toBeDisabled();
        await expect(ui.cancel, 'Cancel is disabled while pending').toBeDisabled();
        await page.keyboard.press('Escape');
        await expect(ui.dialog, 'Escape leaves the dialog open').toBeVisible();
        expect(sent.length, 'one request while held').toBe(1);
        const answered = regenerateResponseWhere(page);
        release();
        const response = await answered;
        await expectRegenerationResponse(response, { outcome: 'VERIFIED', replayed: false, version: 2, commandId: sent[0].commandId });
        await expect(ui.password, 'after the release the password is shown').toHaveCount(1);
        expect(sent.length, 'still one request after the release').toBe(1);
        await page.unrouteAll({ behavior: 'wait' });
        // Done reloads A's detail; step B navigates only after that read is answered.
        const reloaded = staffDetailResponseWhere(page);
        await ui.done.click();
        await expect(ui.dialog).toBeHidden();
        await reloaded;
        expect(regenerationAudit(a.orderId).rows, 'one audit row').toBe(1);
      });

      await test.step('B: an aborted send shows the retry message, keeps the dialog and resends the same command id', async () => {
        sent.length = 0;
        await openStaffDetail(page, b.orderId, storedOrderOf(b.trackingNumber));
        const release = await holdNext(page, isRegenerateRequest);
        await fillDialog(page, { methods: ['PRODUCTS'], outcome: 'VERIFIED', note: syntheticNote });
        const requested = requestSeen();
        await ui.record.click();
        await requested;
        release(true);
        await expect(ui.uncertain).toBeVisible();
        await expect(ui.dialog).toBeVisible();
        await expect(ui.record, 'Record verification is offered again').toBeEnabled();
        await expect(ui.cancel, 'Cancel is offered again').toBeEnabled();
        expect(regenerationAudit(b.orderId).rows, 'the aborted command never reached the server').toBe(0);
        const answered = regenerateResponseWhere(page);
        await ui.record.click();
        await expectRegenerationResponse(await answered,
          { outcome: 'VERIFIED', replayed: false, version: 2, commandId: sent[0].commandId });
        expect(sent.length === 2 && sent[0].commandId === sent[1].commandId, 'the retry resends the same command id').toBe(true);
        await expect(ui.password).toHaveCount(1);
        await page.unrouteAll({ behavior: 'wait' });
        const reloaded = staffDetailResponseWhere(page);
        await ui.done.click();
        await expect(ui.dialog).toBeHidden();
        await reloaded;
      });

      await test.step('C: a 500 shows the retry message, keeps the dialog and the same command id', async () => {
        sent.length = 0;
        await openStaffDetail(page, c.orderId, storedOrderOf(c.trackingNumber));
        await failWith(500, 'INTERNAL_ERROR');
        await fillDialog(page, { methods: ['PRODUCTS'], outcome: 'VERIFIED', note: syntheticNote });
        await ui.record.click();
        await expect(ui.uncertain).toBeVisible();
        await expect(ui.dialog).toBeVisible();
        expect((await ui.dialog.innerText()).includes(diagnostic), 'the server diagnostic is not shown').toBe(false);
        expect(regenerationAudit(c.orderId).rows, 'the failed command wrote nothing').toBe(0);
        const answered = regenerateResponseWhere(page);
        await ui.record.click();
        await expectRegenerationResponse(await answered,
          { outcome: 'VERIFIED', replayed: false, version: 2, commandId: sent[0].commandId });
        expect(sent.length === 2 && sent[0].commandId === sent[1].commandId, 'the retry resends the same command id').toBe(true);
        await page.unrouteAll({ behavior: 'wait' });
        const reloaded = staffDetailResponseWhere(page);
        await ui.done.click();
        await expect(ui.dialog).toBeHidden();
        await reloaded;
      });

      await test.step('D: a 400 shows a generic message in the dialog, not the retry message or the server text', async () => {
        sent.length = 0;
        await openStaffDetail(page, d.orderId, storedOrderOf(d.trackingNumber));
        await failWith(400, 'INVALID_REQUEST');
        await fillDialog(page, { methods: ['PRODUCTS'], outcome: 'VERIFIED', note: syntheticNote });
        await ui.record.click();
        await expect(ui.dialog.getByRole('alert'), 'the dialog shows an alert').toBeVisible();
        await expect(ui.uncertain, 'a 400 is not an uncertain failure').toHaveCount(0);
        await expect(ui.dialog).toBeVisible();
        expect((await ui.dialog.innerText()).includes(diagnostic), 'the server text is not shown').toBe(false);
        await expect(ui.password).toHaveCount(0);
        expect(regenerationAudit(d.orderId).rows, 'nothing was written').toBe(0);
        expect(credentialVersion(d.trackingNumber), 'the version is unchanged').toBe(1);
        await page.unrouteAll({ behavior: 'wait' });
        // A Cancel after a sent command reloads D's detail; step E navigates only after that read is answered.
        const reloaded = staffDetailResponseWhere(page);
        await ui.cancel.click();
        await expect(ui.dialog).toBeHidden();
        await reloaded;
      });

      await test.step('E: a reload during a held request starts a new command id; the held one never reached the server', async () => {
        sent.length = 0;
        await openStaffDetail(page, e.orderId, storedOrderOf(e.trackingNumber));
        await holdNext(page, isRegenerateRequest);
        await fillDialog(page, { methods: ['PRODUCTS'], outcome: 'VERIFIED', note: syntheticNote });
        const requested = requestSeen();
        await ui.record.click();
        await requested;
        const heldId = sent[0].commandId;
        await page.reload();
        await page.unrouteAll({ behavior: 'ignoreErrors' });
        await expect(ui.sectionHeading).toBeVisible();
        expect(auditRowsOfCommand(heldId), 'the held command was never recorded').toBe(0);
        expect(regenerationAudit(e.orderId).rows, 'no audit row').toBe(0);
        expect(credentialVersion(e.trackingNumber), 'the version is still 1').toBe(1);
        const second = await regenerateInPage(page, { methods: ['PRODUCTS'], outcome: 'VERIFIED', note: syntheticNote });
        expect(second.sent.commandId === heldId, 'a new dialog uses a new command id').toBe(false);
        await expectRegenerationResponse(second.response,
          { outcome: 'VERIFIED', replayed: false, version: 2, commandId: second.sent.commandId });
        expect(regenerationAudit(e.orderId).rows, 'one audit row').toBe(1);
      });
    });
});
