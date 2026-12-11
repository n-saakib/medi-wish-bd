import { execFileSync } from 'node:child_process';
import { appendFileSync, mkdirSync, mkdtempSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { ApiSession } from './apiSession';
import { expect, staffContext } from './catalogSupport';
import { test } from './cartSupport';
import {
  customerMessagesCopy, deliveryRowFingerprint, expectMessageResponse, followUpResponseWhere, itemOf, looseText, messageUi,
  messagesApi, openOrderWithMessages, stateOrders,
} from './notificationFailuresSupport';
import { holdsAny } from './orderHistorySupport';
import { expectStaffError, findInQueue, queueHit, queueUi, storedOrderOf } from './staffOrdersSupport';
import { completeLogLines } from './storefrontSupport';
import { apiLogPath } from './testApi';

// Only this evidence-producing demo skips; the T5-T7 specs run without an evidence folder.
test.skip(!process.env.MEDI_WISH_DEMO_DIR, 'Set MEDI_WISH_DEMO_DIR to record the Ticket 52 demonstration');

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
 * Ticket 52 T8 demonstration (E2E-52-30): an affected Order in each state, the Moderator and Admin views, **Mark
 * followed up** and the Order leaving the tab, a Customer refusal, and the unchanged Order after reload, with synthetic
 * users. Browser adaptations (one schema is shared by Chrome and Edge): usernames are random per run and the tab is
 * checked by inclusion and exclusion. Writes `steps.txt` per browser project under `MEDI_WISH_DEMO_DIR` with the
 * revision and one PASS line per step in fixed phrases: never a Tracking Number, id, password, mobile, email or name.
 *
 * Written test-first on 2026-12-10. Before the feature it fails at step 2: the staff queue has no **Failed messages**
 * tab.
 */
test('E2E-52-30 the failed customer message demo runs end to end', { tag: ['@t52', '@t52-T8'] },
  async ({ browser, actors, api, playwright }, testInfo) => {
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

    const m = await staffContext(browser, 'moderator');
    const a = await staffContext(browser, 'admin');
    const mSession = await ApiSession.signIn(m.user);
    const states = await stateOrders({ actors, api, playwright }, 'Message demo', { user: m.user, session: mSession });
    const { r, u, n, p, o, x, k } = states;
    const seededRows = [r, u, n, p, o, x].map((order) => deliveryRowFingerprint(order.trackingNumber));
    const mUi = messageUi(m.page);
    const aUi = messageUi(a.page);
    const queue = queueUi(m.page);
    try {
      // 1: an affected Order in each state exists: one retrying, one uncertain, one without email, refused, local failure.
      record(1, 'orders-in-each-message-state-created');

      // 2: M opens Failed messages: the affected Orders are listed, the retrying one is not.
      await queue.open();
      await queue.selectTab('MESSAGES');
      await expect(queue.caption).toHaveText(customerMessagesCopy.caption);
      for (const order of [u, n, p, o, x]) await queueHit(mSession, order.trackingNumber, 'MESSAGES');
      expect(await findInQueue(mSession, r.trackingNumber, 'MESSAGES'), 'the retrying Order is not listed').toBeNull();
      record(2, 'failed-messages-tab-lists-affected-orders-only');

      // 3: M opens P: the alert names the message and the phone, and the row reads the reason.
      const body = await openOrderWithMessages(m.page, p);
      await expect(mUi.alertMessage).toHaveText(looseText(customerMessagesCopy.singleAlert('ORDER_PLACED', 'SMS', p.mobile)));
      await mUi.open();
      await mUi.expectRow(itemOf(body, 'ORDER_PLACED', 'SMS'));
      expect(await mUi.rowText('ORDER_PLACED', 'SMS'), 'the reason is shown').toContain('Refused by the provider');
      record(3, 'alert-and-failed-row-shown');

      // 4: A reads the same Order and sees the same alert.
      await openOrderWithMessages(a.page, p);
      await expect(aUi.alertMessage).toHaveText(looseText(customerMessagesCopy.singleAlert('ORDER_PLACED', 'SMS', p.mobile)));
      record(4, 'admin-sees-the-same-alert');

      // 5: M presses Mark followed up: the alert goes, who and when show, and the Order leaves the tab.
      const answered = followUpResponseWhere(m.page);
      await mUi.markFollowedUp.click();
      const followed = await expectMessageResponse(await answered);
      await expect(mUi.alert).toHaveCount(0);
      await mUi.open();
      await expect(mUi.followedUpLine.first()).toHaveText(looseText(customerMessagesCopy.followedUp(m.user.username,
        customerMessagesCopy.time(itemOf(followed, 'ORDER_PLACED', 'SMS').followedUp!.at))));
      expect(await findInQueue(mSession, p.trackingNumber, 'MESSAGES'), 'the Order left the tab').toBeNull();
      await queueHit(mSession, u.trackingNumber, 'MESSAGES');
      record(5, 'follow-up-recorded-and-order-left-the-tab');

      // 6: the Customer is refused the staff read, and the DeliveryPerson too.
      const customer = await ApiSession.signIn(k);
      try {
        await expectStaffError(await messagesApi(customer).messages(p.orderId), 403, 'ACCESS_DENIED');
      } finally {
        await customer.dispose();
      }
      await expectStaffError(await messagesApi(states.d.session).messages(p.orderId), 403, 'ACCESS_DENIED');
      record(6, 'customer-and-delivery-person-refused');

      // 7: after a reload the Order is unchanged and the follow-up persists; no row except P's SMS changed; the log is clean.
      await openOrderWithMessages(m.page, p, true);
      await expect(mUi.alert).toHaveCount(0);
      expect(storedOrderOf(p.trackingNumber).status, 'the Order status is unchanged').toBe('PLACED');
      const after = [r, u, n, p, o, x].map((order) => deliveryRowFingerprint(order.trackingNumber));
      expect(after.filter((rows, index) => JSON.stringify(rows) !== JSON.stringify(seededRows[index])).length,
        'the follow-up changed no delivery state, attempt or outcome').toBe(0);
      const slice = completeLogLines(readFileSync(apiLogPath).subarray(logOffset).toString('utf8'));
      const stored = [r, u, n, p, o, x].map((order) => storedOrderOf(order.trackingNumber));
      expect(holdsAny(slice, stored.flatMap((order) => [order.recipientName, order.mobile, order.addressLine])),
        'the API log holds no recipient, mobile or address').toBe(false);
      record(7, 'order-unchanged-after-reload-log-clean');
    } finally {
      await a.context.close();
      await m.context.close();
    }
  });
