import type { Browser, Page } from '@playwright/test';
import { loseFirstResponse } from './accountRecoverySupport';
import { expect, staffContext } from './catalogSupport';
import { test } from './cartSupport';
import {
  auditRowsOfCommand, expectGuestAccess, expectRegenerationResponse, guestLookupStatus, guestPasswordCopy,
  guestPasswordUi, isRegenerateRequest, placeRegenerationOrder, regenerateInPage, regenerateResponseWhere,
  regenerationAudit, syntheticNote, type RegenerationOrder,
} from './guestPasswordSupport';
import { seedGuestOrdersProduct } from './guestOrdersSupport';
import {
  accessCookie, credentialVersion, expectAccessNotice, expectRefusedTrack, expectTracked, guestTrackingRoutes,
  isCurrentRequest, trackingApi, trackingResponseWhere, trackOrder,
} from './guestTrackingSupport';
import { notificationRowCounts } from './notificationStatus';
import { expectSame } from './orderHistorySupport';
import { syntheticMobile } from './profileSupport';
import {
  acceptedSnapshot, expectStaffDetailResponse, isStaffDetailRequest, openStaffDetail, orderVersion,
  staffDetailResponseWhere, storedOrderOf,
} from './staffOrdersSupport';
import { frontendUrl } from './testApi';

/**
 * Ticket 45 T5 page specs (E2E-45-01, 02, 04 and the browser half of 05): staff regenerate one guest Order's password
 * from `/staff/orders/{id}` against the real jar, PostgreSQL and the built Next server, and the guest's Ticket 30
 * tracking follows. One Order per case, each on a fresh unique mobile, so no case reuses another's verifier or
 * version. No password, note, mobile or Tracking Number is written to a title or message: comparisons are booleans and
 * assertion messages name the step. The API halves are in `guestPasswordApi.spec.ts`.
 *
 * Written test-first on 2026-12-08. Before the feature each test fails at its first positive control: the staff detail
 * has no **Guest password** section.
 */
const t5 = (...extra: string[]) => ({ tag: ['@t45', '@t45-T5', ...extra] });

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

/** The number of `detail` events after the last `marker` in `events`. */
function detailsAfter(events: string[], marker: string): number {
  return events.slice(events.lastIndexOf(marker) + 1).filter((event) => event === 'detail').length;
}

/** Runs `check` on a guest page in a fresh browser context (no shared cookies), then closes the context. */
async function inFreshGuestContext(browser: Browser, check: (page: Page) => Promise<void>): Promise<void> {
  const context = await browser.newContext({ baseURL: frontendUrl });
  try {
    const page = await context.newPage();
    await page.goto(guestTrackingRoutes.formPage);
    await check(page);
  } finally {
    await context.close();
  }
}

/** Closes the dialog with **Done** and returns the reloaded detail (checked), which only **Done** may trigger. */
async function closeWithDone(page: Page, order: RegenerationOrder, events: string[]) {
  const ui = guestPasswordUi(page);
  const reloaded = staffDetailResponseWhere(page);
  events.push('done');
  await ui.done.click();
  const detail = await expectStaffDetailResponse(await reloaded, storedOrderOf(order.trackingNumber), { id: order.orderId });
  await expect(ui.dialog, 'the dialog is closed after Done').toBeHidden();
  return detail;
}

test.describe('E2E-45-01 Admin and Moderator regenerate; the new password works on /track, the old one fails', () => {
  test('E2E-45-01 each staff role regenerates a guest Order: the password is shown once, the detail reloads after Done, /track follows',
    t5('@cross-30-45', '@cross-34-45', '@cross-25-45'), async ({ browser, actors, playwright }) => {
      test.setTimeout(480_000);
      const admin = await actors('admin');
      const product = await seedGuestOrdersProduct(admin);

      for (const role of ['moderator', 'admin'] as const) {
        await test.step(`the ${role} regenerates one guest Order and sees the password once`, async () => {
          const mobile = syntheticMobile();
          const g = await placeRegenerationOrder(playwright, product, mobile);
          const sibling = await placeRegenerationOrder(playwright, product, mobile);
          const orderBefore = { version: orderVersion(g.trackingNumber), notifications: notificationRowCounts(g.trackingNumber) };
          const accepted = acceptedSnapshot([g.trackingNumber, sibling.trackingNumber]);
          const staff = await staffContext(browser, role);
          try {
            const page = staff.page;
            const ui = guestPasswordUi(page);
            const events = recordSequence(page);

            const opened = await openStaffDetail(page, g.orderId, storedOrderOf(g.trackingNumber));
            expect(opened.guestAccess?.credentialVersion, 'the detail carries version 1').toBe(1);
            await expect(ui.sectionHeading, 'the Guest password section is shown').toBeVisible();
            await expect(ui.regenerate).toBeVisible();
            await expect(ui.dialog, 'no dialog before the press').toHaveCount(0);

            const note = `${syntheticNote} role check`;
            const { response, sent, password } = await regenerateInPage(page, {
              methods: ['PRODUCTS', 'ADDRESS'], outcome: 'VERIFIED', note,
            });
            const answered = await expectRegenerationResponse(response,
              { outcome: 'VERIFIED', replayed: false, version: 2, commandId: sent.commandId });
            expect(password !== null && password === answered.password, 'the panel shows the answered password').toBe(true);
            expect(password === g.password, 'the new password differs from the placement password').toBe(false);
            expect([...sent.methods].sort(), 'the command carries the two ticked methods').toEqual(['ADDRESS', 'PRODUCTS']);
            expect(sent.credentialVersion, 'the command carries the loaded version').toBe(1);
            expect(sent.outcome, 'the command carries the chosen outcome').toBe('VERIFIED');
            expect(sent.note === note, 'the command carries the typed note').toBe(true);

            // The once-only panel: the statement, the selectable password element, Copy and Done.
            await expect(ui.shownOnce).toBeVisible();
            await expect(ui.password).toHaveCount(1);
            await expect(ui.password).toHaveAttribute('translate', 'no');
            await expect(ui.copy).toBeVisible();
            await expect(ui.done).toBeVisible();

            // D12: the detail is not reloaded on the 200, so the reload cannot unmount the shown password.
            await page.waitForTimeout(1_000);
            expect(detailsAfter(events, 'command'), 'no detail read between the command answer and Done').toBe(0);
            await expect(ui.password, 'the password is still shown').toHaveCount(1);

            const reloaded = await closeWithDone(page, g, events);
            expectGuestAccess(reloaded, 'GUEST', 2);
            await expect.poll(() => detailsAfter(events, 'done'), 'the reload follows Done').toBe(1);
            await page.waitForTimeout(500);
            expect(detailsAfter(events, 'done'), 'exactly one detail read after Done').toBe(1);
            await expect(ui.anyPassword(ui.main), 'no password text remains on the page').toHaveCount(0);
            const text = await ui.main.innerText();
            expect(text.includes(password!), 'the page text holds no password after Done').toBe(false);

            // Stored state: one audit row, the new version, nothing else of the Order moved.
            expect(credentialVersion(g.trackingNumber), 'the stored version is 2').toBe(2);
            expect(orderVersion(g.trackingNumber), 'the Order version is unchanged').toBe(orderBefore.version);
            // Deliveries come only from outbox events; the worker may still deliver the placement event meanwhile.
            expect(notificationRowCounts(g.trackingNumber).outbox === orderBefore.notifications.outbox,
              'the Order has no new outbox event (no SMS or email)').toBe(true);
            const audit = regenerationAudit(g.orderId, [password!, g.password]);
            expect(audit.rows, 'one audit row').toBe(1);
            expect(audit.entries[0].outcome, 'the audit outcome').toBe('VERIFIED');
            expect(audit.entries[0].methods, 'the audit methods are sorted').toBe('ADDRESS,PRODUCTS');
            expect([audit.entries[0].expectedVersion, audit.entries[0].credentialVersion], 'the audit versions').toEqual([1, 2]);
            expect(audit.entries[0].actor === staff.user.username, 'the audit names the signed-in actor').toBe(true);
            expect(audit.entries[0].hasRequestId, 'the audit keeps the request id').toBe(true);
            expect(audit.notesStored, 'the note is stored').toBe(true);
            expect(audit.holdsSecret, 'no audit row holds a password or a hash').toBe(false);

            // The sibling under the same mobile and the Order's own contents are untouched.
            expectSame(acceptedSnapshot([g.trackingNumber, sibling.trackingNumber]), accepted,
              'both Orders\' lines, totals, contacts and status are unchanged');
            expect(credentialVersion(sibling.trackingNumber), 'the sibling keeps version 1').toBe(1);
            expect(regenerationAudit(sibling.orderId).rows, 'the sibling has no audit row').toBe(0);

            // The guest's side (Ticket 30): the old password is refused, the new one opens the Order.
            const stored = storedOrderOf(g.trackingNumber);
            await inFreshGuestContext(browser, async (guest) => {
              await expectRefusedTrack(await trackOrder(guest, g.trackingNumber, g.password), 401);
              await expectTracked(await trackOrder(guest, g.trackingNumber, password!), stored, g.placedAt);
            });
            expect(await guestLookupStatus(playwright, sibling.trackingNumber, sibling.password),
              'the sibling\'s own password still opens the sibling').toBe(204);
          } finally {
            await staff.context.close();
          }
        });
      }
    });
});

test.describe('E2E-45-02 a tracking session opened before is revoked', () => {
  test('E2E-45-02 an open /track/order session is refused on its next read after regeneration; the new password opens a new session',
    t5('@cross-30-45'), async ({ browser, actors, playwright }) => {
      test.setTimeout(300_000);
      const admin = await actors('admin');
      const product = await seedGuestOrdersProduct(admin);
      const g = await placeRegenerationOrder(playwright, product, syntheticMobile());
      const stored = storedOrderOf(g.trackingNumber);
      const guestContext = await browser.newContext({ baseURL: frontendUrl });
      const staff = await staffContext(browser, 'moderator');
      try {
        const guest = await guestContext.newPage();
        await guest.goto(guestTrackingRoutes.formPage);
        await expectTracked(await trackOrder(guest, g.trackingNumber, g.password), stored, g.placedAt);
        expect(await accessCookie(guestContext) !== null, 'the guest holds an access cookie').toBe(true);
        const read = await trackingApi(guestContext.request).current();
        expect(read.status(), 'the session reads the Order before the regeneration').toBe(200);

        let p1: string | null = null;
        await test.step('staff regenerate the Order in their own context', async () => {
          await openStaffDetail(staff.page, g.orderId, stored);
          const done = await regenerateInPage(staff.page, { methods: ['CALLBACK'], outcome: 'VERIFIED', note: syntheticNote });
          await expectRegenerationResponse(done.response, { outcome: 'VERIFIED', replayed: false, version: 2 });
          p1 = done.password;
          expect(p1 !== null, 'staff see a password').toBe(true);
          await staff.page.getByRole('button', { name: guestPasswordCopy.done, exact: true }).click();
          await expect(guestPasswordUi(staff.page).dialog).toBeHidden();
        });

        await test.step('the guest\'s next read is refused and shows the access notice; the old cookie answers 401', async () => {
          const reread = trackingResponseWhere(guest, isCurrentRequest);
          await guest.reload();
          expect((await reread).status(), 'the read with the stale version').toBe(401);
          await expectAccessNotice(guest);
          const stale = await trackingApi(guestContext.request).current();
          expect(stale.status(), 'GET current with the old cookie').toBe(401);
        });

        await test.step('the new password opens a new session; the old one is refused', async () => {
          await guest.goto(guestTrackingRoutes.formPage);
          await expectRefusedTrack(await trackOrder(guest, g.trackingNumber, g.password), 401);
          await expectTracked(await trackOrder(guest, g.trackingNumber, p1!), stored, g.placedAt);
          const fresh = await trackingApi(guestContext.request).current();
          expect(fresh.status(), 'the new session reads the Order').toBe(200);
        });
      } finally {
        await staff.context.close();
        await guestContext.close();
      }
    });
});

test.describe('E2E-45-04 not verified records only', () => {
  test('E2E-45-04 Not verified shows the notice and no password, reloads only after Done, changes nothing but the audit',
    t5('@cross-30-45'), async ({ browser, actors, playwright }) => {
      test.setTimeout(300_000);
      const admin = await actors('admin');
      const product = await seedGuestOrdersProduct(admin);
      const g = await placeRegenerationOrder(playwright, product, syntheticMobile());
      const stored = storedOrderOf(g.trackingNumber);
      const accepted = acceptedSnapshot([g.trackingNumber]);
      const staff = await staffContext(browser, 'moderator');
      try {
        const page = staff.page;
        const ui = guestPasswordUi(page);
        const events = recordSequence(page);
        await openStaffDetail(page, g.orderId, stored);

        const { response, sent, password } = await regenerateInPage(page, {
          methods: ['CALLBACK', 'OTHER'], outcome: 'NOT_VERIFIED', note: syntheticNote,
        });
        const answered = await expectRegenerationResponse(response,
          { outcome: 'NOT_VERIFIED', replayed: false, version: 1, commandId: sent.commandId });
        expect(answered.password === null && password === null, 'no password for a not-verified check').toBe(true);

        await test.step('the dialog shows the notice and Done, no secret panel, and does not reload yet', async () => {
          await expect(ui.notVerified).toBeVisible();
          await expect(ui.done).toBeVisible();
          await expect(ui.shownOnce, 'no Shown once panel').toHaveCount(0);
          await expect(ui.password, 'no password element').toHaveCount(0);
          await expect(ui.copy, 'no Copy control').toHaveCount(0);
          await page.waitForTimeout(1_000);
          expect(detailsAfter(events, 'command'), 'no detail read before Done').toBe(0);
        });

        await test.step('Done closes the dialog and reloads the detail once, at the unchanged version', async () => {
          const reloaded = await closeWithDone(page, g, events);
          expectGuestAccess(reloaded, 'GUEST', 1);
          await expect.poll(() => detailsAfter(events, 'done'), 'the reload follows Done').toBe(1);
          await page.waitForTimeout(500);
          expect(detailsAfter(events, 'done'), 'exactly one detail read after Done').toBe(1);
          await expect(ui.notVerified, 'the notice is gone with the dialog').toHaveCount(0);
          await expect(ui.sectionHeading, 'the section stays').toBeVisible();
        });

        await test.step('the audit row exists, the version and the Order are unchanged, the old password still opens it', async () => {
          const audit = regenerationAudit(g.orderId, [g.password]);
          expect(audit.rows, 'one audit row').toBe(1);
          expect(audit.entries[0], 'a not-verified row has no resulting version').toEqual({
            outcome: 'NOT_VERIFIED', methods: 'CALLBACK,OTHER', expectedVersion: 1, credentialVersion: null,
            actor: staff.user.username, hasRequestId: true,
          });
          expect(audit.holdsSecret, 'no audit row holds a password or a hash').toBe(false);
          expect(credentialVersion(g.trackingNumber), 'the credential version is unchanged').toBe(1);
          expectSame(acceptedSnapshot([g.trackingNumber]), accepted, 'the Order is unchanged');
          await inFreshGuestContext(browser, async (guest) => {
            await expectTracked(await trackOrder(guest, g.trackingNumber, g.password), stored, g.placedAt);
          });
        });
      } finally {
        await staff.context.close();
      }
    });
});

test.describe('E2E-45-05 replay after a lost response (browser half)', () => {
  test('E2E-45-05 a lost answer keeps the dialog and the command id; the retry shows the replay message without a password',
    t5('@cross-30-45'), async ({ browser, actors, playwright }) => {
      test.setTimeout(300_000);
      const admin = await actors('admin');
      const product = await seedGuestOrdersProduct(admin);
      const g = await placeRegenerationOrder(playwright, product, syntheticMobile());
      const stored = storedOrderOf(g.trackingNumber);
      const staff = await staffContext(browser, 'moderator');
      try {
        const page = staff.page;
        const ui = guestPasswordUi(page);
        const events = recordSequence(page);
        const sentBodies: string[] = [];
        page.on('request', (request) => {
          if (isRegenerateRequest(new URL(request.url()), request.method())) sentBodies.push(request.postData() ?? '');
        });
        const commandIds = () => [...new Set(sentBodies.map((text) => (JSON.parse(text) as { commandId: string }).commandId))];
        await openStaffDetail(page, g.orderId, stored);
        const lost = await loseFirstResponse(page, isRegenerateRequest);

        await test.step('the first answer is lost: the dialog stays open with the retry message and no password', async () => {
          await ui.regenerate.click();
          await ui.method('PRODUCTS').check();
          await ui.note.fill(syntheticNote);
          await ui.outcome('VERIFIED').check();
          // The aborted answer fires no response event, so the test marks the send itself.
          events.push('command');
          await ui.record.click();
          await expect(ui.uncertain).toBeVisible();
          await expect(ui.dialog).toBeVisible();
          await expect(ui.record, 'Record verification is offered again').toBeEnabled();
          await expect(ui.password, 'no password is shown').toHaveCount(0);
          expect(lost.length, 'the server answered the first command').toBe(1);
          expect(lost[0].status, 'the lost answer was a 200').toBe(200);
          expect(detailsAfter(events, 'command'), 'no detail read while the dialog is open').toBe(0);
        });

        let recordedAt = '';
        let lostPassword: string | null = null;
        await test.step('Record verification again resends the same command id and shows the replay message', async () => {
          const answered = regenerateResponseWhere(page);
          await ui.record.click();
          const response = await answered;
          expect(commandIds().length, 'every resend carries the same command id').toBe(1);
          const first = JSON.parse(lost[0].text) as { recordedAt: string; password: string | null };
          recordedAt = first.recordedAt;
          lostPassword = first.password;
          const replay = await expectRegenerationResponse(response,
            { outcome: 'VERIFIED', replayed: true, version: 2, commandId: commandIds()[0], recordedAt });
          expect(replay.password === null, 'the replay carries no password').toBe(true);
          await expect(ui.replayed).toBeVisible();
          await expect(ui.password, 'the replay message shows no password').toHaveCount(0);
          await expect(ui.done).toBeVisible();
          expect(detailsAfter(events, 'command'), 'still no detail read before Done').toBe(0);
        });

        await test.step('one audit row; the lost password works and the placement one does not', async () => {
          expect(regenerationAudit(g.orderId).rows, 'one audit row').toBe(1);
          expect(auditRowsOfCommand(commandIds()[0]), 'the command id is recorded once').toBe(1);
          expect(credentialVersion(g.trackingNumber), 'the version moved once').toBe(2);
          expect(lostPassword !== null, 'the lost answer carried the password').toBe(true);
          expect(await guestLookupStatus(playwright, g.trackingNumber, lostPassword!), 'the lost password opens the Order')
            .toBe(204);
          expect(await guestLookupStatus(playwright, g.trackingNumber, g.password), 'the placement password is refused')
            .toBe(401);
        });

        await test.step('Done reloads the detail at version 2', async () => {
          const reloaded = await closeWithDone(page, g, events);
          expectGuestAccess(reloaded, 'GUEST', 2);
        });

        await test.step('a deliberate new regeneration issues a new command id and a new password', async () => {
          const second = await regenerateInPage(page, { methods: ['PRODUCTS'], outcome: 'VERIFIED', note: syntheticNote });
          expect(second.sent.commandId === commandIds()[0], 'the new dialog uses a new command id').toBe(false);
          expect(second.sent.credentialVersion, 'the command carries the reloaded version').toBe(2);
          await expectRegenerationResponse(second.response,
            { outcome: 'VERIFIED', replayed: false, version: 3, commandId: second.sent.commandId });
          expect(second.password !== null && second.password !== lostPassword, 'a different password is shown').toBe(true);
          await closeWithDone(page, g, events);
          expect(regenerationAudit(g.orderId).rows, 'two audit rows').toBe(2);
          expect(await guestLookupStatus(playwright, g.trackingNumber, lostPassword!), 'the first new password is refused')
            .toBe(401);
          expect(await guestLookupStatus(playwright, g.trackingNumber, second.password!), 'the second opens the Order')
            .toBe(204);
        });
      } finally {
        await staff.context.close();
      }
    });
});
