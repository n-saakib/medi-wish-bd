import {
  activeSessionCountById, auditCountById, awaitClosed, closureApi, closureStateById, expectClosedAnswer,
  expectClosureError, expectClosureView, expectCompleted, expectNoStoreCorrelated, finishingFixture, historyFixture,
  microInstant, outboxRowCount, removedAfterCompletion, removedData, requestedClosure, retainedEvidence, sessionStatesById,
  userIdOf,
} from './accountClosureSupport';
import { ApiSession, apiCustomer, apiStaff, expectRevoked } from './apiSession';
import { expect } from './catalogSupport';
import { test } from './cartSupport';
import { collectionApi, deliveredAt, minuteFloor, recordBody } from './codCollectionSupport';
import { signInByApi } from './profileSupport';
import { dhakaDay, refundApi, refundRecordBody, reviewBody, syntheticDecisionReason, syntheticRefundReference } from './refundSupport';
import { orderVersion, staffOrderRoutes, storedOrderOf } from './staffOrdersSupport';
import { syntheticCustomer } from './support';
import { closureSweepVariable } from './testApi';

/**
 * Ticket 47 T5 API specs (API-47-01 to 03): the completed closure through the packaged jar and PostgreSQL. Chrome
 * only: the browser engine is irrelevant to an API answer. No password, Tracking Number, mobile, email or id is written
 * to a title or message. After completion the username is `closed:<hex of the id>`, so every reader is keyed by the id
 * read before the request (`userIdOf`). API-47-01 and 02 run with the sweep off; API-47-03 needs the sweep (the
 * `@t47-sweep` invocation, e2e plan section 4) and is skipped without `MEDI_WISH_TEST_CLOSURE_SWEEP`.
 *
 * Written test-first on 2026-12-19. Before the feature they fail at their first positive control: E1 answers
 * `CLOSURE_REQUESTED` (never `CLOSED`) and a deferred completion never happens.
 */
const t5 = (...extra: string[]) => ({ tag: ['@t47', '@t47-T5', ...extra] });

/** The `Set-Cookie` header of an answer, or `undefined` when it has none. */
function setCookie(response: { headers(): Record<string, string> }): string | undefined {
  return response.headers()['set-cookie'];
}

test.describe('API-47-01 completed closure shapes', () => {
  test('API-47-01 the immediate answer is CLOSED with three keys, the waiting answers are unchanged and a closed token gets the 401 envelope',
    t5('@cross-46-47'), async ({ actors, api, playwright }, testInfo) => {
      test.skip(testInfo.project.name !== 'chrome', 'API only: the browser engine is irrelevant, so Chrome only.');
      test.setTimeout(360_000);

      await test.step('waiting accounts keep the Ticket 46 answers: E2 ACTIVE, E1 CLOSURE_REQUESTED with the stored time, E2 identical', async () => {
        const w = await finishingFixture({ api, actors, playwright });
        const closure = closureApi(w.session);
        await expectClosureView(await closure.progress(), { state: 'ACTIVE', openItems: w.openItems, requestedAt: null });
        const requestedAt = await requestedClosure(w);
        const first = await expectClosureView(await closure.progress(), {
          state: 'CLOSURE_REQUESTED', openItems: w.openItems, requestedAt,
        });
        expect(await expectClosureView(await closure.progress(), {
          state: 'CLOSURE_REQUESTED', openItems: w.openItems, requestedAt,
        }), 'the two reads are identical').toEqual(first);
        const stored = closureStateById(w.userId);
        expect(stored.accountState, 'a waiting account is not CLOSED').toBe('CLOSURE_REQUESTED');
        expect(stored.closedAt, 'a waiting account has no closed_at').toBeNull();
        expect(removedData(w.userId).hasMobile, 'a waiting account keeps its profile').toBe(true);
      });

      const h = await historyFixture({ api, actors, playwright }, { kinds: ['settled'] });
      const closure = closureApi(h.session);
      const outbox = outboxRowCount();
      let oldToken = '';

      await test.step('E1 with nothing open answers 200 CLOSED with exactly three keys, no-store, a request id and no cookie', async () => {
        await expectClosureView(await closure.progress(), { state: 'ACTIVE', openItems: 0, requestedAt: null });
        const answer = await closure.request(h.k.password);
        oldToken = h.session.accessToken;
        const view = await expectClosedAnswer(answer);
        expect(setCookie(answer), 'the closed answer sets no cookie').toBeUndefined();
        const stored = closureStateById(h.userId);
        expect(stored.accountState, 'the stored state').toBe('CLOSED');
        expect(stored.closedAt, 'requestedAt is the stored closed_at at microsecond precision')
          .toBe(microInstant(view.requestedAt!));
      });

      await test.step('the stored completion: C4 removals done, every session revoked as account-closed, one audit row, no outbox row', async () => {
        expectCompleted(h.userId);
        expect(removedData(h.userId)).toEqual(removedAfterCompletion);
        expect(activeSessionCountById(h.userId), 'no live session').toBe(0);
        expect(new Set(sessionStatesById(h.userId)), 'every session ended as account-closed').toEqual(new Set(['account-closed']));
        expect(auditCountById(h.userId).ACCOUNT_CLOSED, 'one ACCOUNT_CLOSED audit row').toBe(1);
        expect(outboxRowCount(), 'completion writes no outbox row').toBe(outbox);
      });

      await test.step('after completion the old token gets the bounded 401 on both routes, with no cookie', async () => {
        for (const answer of [await closure.progress(oldToken), await closure.request(h.k.password, oldToken)]) {
          await expectClosureError(answer, 401, 'AUTHENTICATION_REQUIRED');
          expectNoStoreCorrelated(answer, 'the 401 answer');
          expect(answer.headers()['set-cookie'], 'the 401 sets no cookie').toBeUndefined();
        }
        expect(closureStateById(h.userId).closedAt, 'a refused call leaves closed_at').not.toBeNull();
        expect(auditCountById(h.userId).ACCOUNT_CLOSED, 'still one audit row').toBe(1);
      });
    });
});

test.describe('API-47-02 revoked credentials', () => {
  test('API-47-02 after completion both sessions, the refresh and every sign-in identifier are refused alike; a control account is untouched',
    t5('@security', '@cross-03-47'), async ({ api }, testInfo) => {
      test.skip(testInfo.project.name !== 'chrome', 'API only: the browser engine is irrelevant, so Chrome only.');
      test.setTimeout(360_000);
      const k = await apiCustomer(api);
      const control = await apiCustomer(api);
      const userId = userIdOf(k.user.username);
      const s2 = await ApiSession.signIn(k.user);
      const closure = closureApi(k.session);
      const controlClosure = closureApi(control.session);

      await test.step('positive controls: K reads ACTIVE and signs in; the control account signs in', async () => {
        await expectClosureView(await closure.progress(), { state: 'ACTIVE', openItems: 0, requestedAt: null });
        expect((await signInByApi(api, k.user.username, k.user.password)).status(), 'K signs in before closure').toBe(200);
        expect((await signInByApi(api, control.user.username, control.user.password)).status(), 'the control signs in').toBe(200);
      });

      let oldToken = '';
      await test.step('K closes with nothing open (200 CLOSED)', async () => {
        await expectClosedAnswer(await closure.request(k.user.password));
        oldToken = k.session.accessToken;
      });

      await test.step('S1\'s old access token is refused on progress, S2\'s token and refresh and S1\'s refresh are refused (revocation, not expiry)', async () => {
        await expectClosureError(await closure.progress(oldToken), 401, 'AUTHENTICATION_REQUIRED');
        await expectRevoked(s2);
        await expectRevoked(k.session);
        expect(activeSessionCountById(userId), 'no session of K is live').toBe(0);
      });

      await test.step('sign-in by username, mobile and email with the old password answers the unknown-user envelope', async () => {
        const unknown = syntheticCustomer();
        const known = [k.user.username, k.user.mobile, k.user.email];
        const strangers = [unknown.username, unknown.mobile, unknown.email];
        const messages: string[] = [];
        for (const [index, identifier] of [...known, ...strangers].entries()) {
          const answer = await signInByApi(api, identifier, index < known.length ? k.user.password : unknown.password);
          await expectClosureError(answer, 401, 'AUTHENTICATION_FAILED');
          expect(setCookie(answer), 'a refused sign-in sets no cookie').toBeUndefined();
          messages.push(((await answer.json()) as { message: string }).message);
        }
        expect(new Set(messages).size, 'a closed account and an unknown user get the same message').toBe(1);
        expect(activeSessionCountById(userId), 'a refused sign-in opens no session').toBe(0);
      });

      await test.step('the control account is untouched: progress 200 ACTIVE and a new sign-in 200', async () => {
        await expectClosureView(await controlClosure.progress(), { state: 'ACTIVE', openItems: 0, requestedAt: null });
        expect((await signInByApi(api, control.user.username, control.user.password)).status(), 'the control still signs in').toBe(200);
      });
      await s2.dispose();
    });
});

test.describe('API-47-03 waiting account completed on the packaged build', () => {
  test('API-47-03 K waits on one uncollected Order, M records the collection and the sweep completes the account, keeping the settled Order unchanged',
    t5('@regression', '@t47-sweep', '@cross-35-47', '@cross-42-47'), async ({ actors, api, playwright }, testInfo) => {
      test.skip(testInfo.project.name !== 'chrome', 'API only: the browser engine is irrelevant, so Chrome only.');
      test.skip(!process.env[closureSweepVariable], 'The sweep opt-in is off: run the @t47-sweep group with MEDI_WISH_TEST_CLOSURE_SWEEP=PT1S');
      test.setTimeout(360_000);
      // The fixture's two open items are `refundable` (refund request pending) and `uncollected`; resolving `refundable`
      // through staff first (approve, then record) leaves the single open item this case waits on, so `finishingFixture`
      // serves both this case and E2E-47-02 and no local fixture is needed.
      const f = await finishingFixture({ api, actors, playwright });
      const admin = await apiStaff(api, 'ADMIN');
      const day = dhakaDay();
      try {
        await test.step('staff approve and record the refundable refund: the open count falls to 1', async () => {
          const payable = storedOrderOf(f.refundable.trackingNumber).originalTotal;
          const approved = await refundApi(f.mod.session).review(f.refundable.orderId, reviewBody({
            version: orderVersion(f.refundable.trackingNumber), outcome: 'APPROVE', amount: payable,
            reason: syntheticDecisionReason(),
          }));
          expect(approved.status(), 'the approval').toBe(200);
          const recorded = await refundApi(admin.session).record(f.refundable.orderId, refundRecordBody({
            version: orderVersion(f.refundable.trackingNumber), amount: payable, refundedOn: day.today,
            reference: syntheticRefundReference(), note: null,
          }));
          expect(recorded.status(), 'the refund record').toBe(200);
          await expectClosureView(await closureApi(f.session).progress(), { state: 'ACTIVE', openItems: 1, requestedAt: null });
        });

        await test.step('K requests closure: 200 CLOSURE_REQUESTED with one open item', async () => {
          await requestedClosure({ k: f.k, session: f.session, openItems: 1 });
        });

        // Read ahead of the resolving staff action, without delivery rows and with the resolving Order skipped
        // (e2e plan section 5): the notification worker writes delivery rows every 0.5 s, and the collection itself
        // changes `uncollected`'s evidence.
        const skip = [f.uncollected.trackingNumber];
        const before = retainedEvidence(f.userId, { skip });
        expect(before[f.settled.trackingNumber], 'the retained settled Order is read before the collection').toBeDefined();
        expect(Object.keys(before as Record<string, unknown>), 'the resolving Order is skipped')
          .not.toContain(f.uncollected.trackingNumber);

        await test.step('M records the collection on the uncollected Order, and the sweep completes the account', async () => {
          const payable = storedOrderOf(f.uncollected.trackingNumber).originalTotal;
          const recorded = await collectionApi(f.mod.session).record(f.uncollected.orderId, recordBody({
            version: orderVersion(f.uncollected.trackingNumber), amount: payable,
            collectedAt: minuteFloor(deliveredAt(f.uncollected.trackingNumber)), note: null,
          }));
          expect(recorded.status(), 'the collection record').toBe(200);
          await awaitClosed(f.userId);
        });

        await test.step('the completion removed the personal data, and the settled Order is unchanged', async () => {
          expectCompleted(f.userId);
          expect(removedData(f.userId), 'every C4 removal is done').toEqual(removedAfterCompletion);
          const after = retainedEvidence(f.userId, { skip });
          expect(after[f.settled.trackingNumber], 'the retained settled Order is non-empty').toBeDefined();
          expect(after[f.settled.trackingNumber], 'the retained settled Order is unchanged by the completion')
            .toEqual(before[f.settled.trackingNumber]);
        });

        await test.step('M still opens both Orders in the staff detail (200)', async () => {
          for (const order of [f.uncollected, f.settled]) {
            const answer = await f.mod.session.call('GET', staffOrderRoutes.detail(order.orderId));
            expect(answer.status(), 'the staff detail of a retained Order').toBe(200);
          }
        });
      } finally {
        day.assertSameDay();
      }
    });
});
