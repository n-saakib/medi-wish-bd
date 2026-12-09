import { randomUUID } from 'node:crypto';
import { apiCustomer, apiStaff } from './apiSession';
import { expect } from './catalogSupport';
import { test } from './cartSupport';
import { expectOpened, expectTrackedOrder, trackingApi } from './guestTrackingSupport';
import {
  contentsRevision, expectNoReviewLeak, expectRejectedOrder, expectReviewBlock, flaggedOrder, guestReviewOrder,
  moneyFingerprint, plainOrder, reviewApi, reviewRoutes, reviewRows, seedReviewProducts, syntheticReason,
} from './manualReviewSupport';
import { expectDetailResponse, expectHistoryResponse, expectSame, historyApi } from './orderHistorySupport';
import { ProfileApi } from './profileSupport';
import {
  acceptedSnapshot, expectQueueResponse, expectStaffDetailResponse, expectStaffError, expectStaleAnswer, findInQueue,
  orderEventCounts, orderVersion, queueHit, queueQuery, staffOrdersApi, statusEvents, storedOrderOf,
} from './staffOrdersSupport';
import { registerThroughApi } from './support';
import { apiUrl, tableFingerprints } from './testApi';

/**
 * Ticket 37 T5 API specs (API-37-01…03): the approve and reject contract, the Review queue, the Customer and guest
 * projections of a rejected Order and the refusal envelopes, against the packaged jar and PostgreSQL. Chrome only: the
 * browser engine is irrelevant to an API answer. No Tracking Number, Order id, password, reason or contact is written
 * to a title or message; assertion messages name the step.
 *
 * Written test-first on 2026-12-09. Before the feature each test fails at its first positive control: the Review queue
 * (`?review=PENDING`) answers 400 and the approve and reject routes answer 404 (or 403 through CSRF).
 */
const t5 = (...extra: string[]) => ({ tag: ['@t37', '@t37-T5', ...extra] });

/** Tables a staff read or a refused command never writes, without the session tables and Ticket 26's worker tables. */
const readOnlyExclusions = ['user_sessions', 'user_session_refresh_tokens', 'outbox_events', 'notification_deliveries'];

test.describe('API-37-01 approve: exact shapes and revision', () => {
  test('API-37-01 the Review queue and detail answer exact projections; an approval records revision 1 and leaves the queue',
    t5('@cross-34-37'), async ({ actors, api }, testInfo) => {
      test.skip(testInfo.project.name !== 'chrome', 'API only: the browser engine is irrelevant, so Chrome only.');
      test.setTimeout(240_000);
      const admin = await actors('admin');
      const products = await seedReviewProducts(admin, 'Approve contract');
      const k = await registerThroughApi(api);
      const a = await flaggedOrder(api, k, products);
      const n = await plainOrder(api, k, products);
      const adm = await apiStaff(api, 'ADMIN');
      const mod = await apiStaff(api, 'MODERATOR');
      const accepted = acceptedSnapshot([a.trackingNumber]);
      try {
        let version = -1;
        await test.step('A is pending in the Review queue and identical for Admin and Moderator; the reads write nothing', async () => {
          expect(storedOrderOf(a.trackingNumber).lines.every((line) => line.requireValidation),
            'positive control: A\'s line snapshot needs validation').toBe(true);
          expect((await adm.session.refresh()).status(), 'the Admin token is fresh').toBe(200);
          expect((await mod.session.refresh()).status(), 'the Moderator token is fresh').toBe(200);
          const before = tableFingerprints(readOnlyExclusions);
          await expectQueueResponse(await reviewApi(mod.session).queue(0), { page: 0, status: 'REVIEW' });
          const hit = await queueHit(mod.session, a.trackingNumber, 'REVIEW');
          expect(hit.item.review, 'A waits for review').toBe('PENDING');
          expect(hit.item.id === a.orderId, 'the item carries A\'s id').toBe(true);
          expect(await findInQueue(adm.session, n.trackingNumber, 'REVIEW'), 'N is not in the Review queue').toBeNull();
          const stored = storedOrderOf(a.trackingNumber);
          const expected = { id: a.orderId, review: 'PENDING' as const, version: orderVersion(a.trackingNumber) };
          const byAdmin = await expectStaffDetailResponse(await staffOrdersApi(adm.session).detail(a.orderId), stored, expected);
          const byModerator = await expectStaffDetailResponse(await staffOrdersApi(mod.session).detail(a.orderId), stored,
            expected);
          expectSame(byAdmin, byModerator, 'the Admin and Moderator details are identical');
          expectReviewBlock(byModerator, { review: 'PENDING', decisions: [] });
          version = byModerator.version;
          expect(tableFingerprints(readOnlyExclusions), 'no table changed during the reads').toEqual(before);
        });

        await test.step('the Moderator approves A: APPROVED, version + 1, one entry at revision 1, status Placed', async () => {
          const answer = await reviewApi(mod.session).approve(a.orderId, version);
          const body = await expectStaffDetailResponse(answer, storedOrderOf(a.trackingNumber),
            { id: a.orderId, review: 'APPROVED', version: orderVersion(a.trackingNumber) });
          expect(body.version, 'the version moved by one').toBe(version + 1);
          expect(body.status, 'status is unchanged').toBe('PLACED');
          expectReviewBlock(body, { review: 'APPROVED', decisions: [
            { decision: 'APPROVED', contentsRevision: 1, actor: mod.user.username, reason: null },
          ] });
          const reread = await expectStaffDetailResponse(await staffOrdersApi(adm.session).detail(a.orderId),
            storedOrderOf(a.trackingNumber), { id: a.orderId, review: 'APPROVED', version: body.version });
          expectSame(reread, body, 'the detail read equals the approve answer');
        });

        await test.step('the database holds one approval of the current revision and no new outbox row', async () => {
          const rows = reviewRows(a.trackingNumber);
          expect(rows.map(({ decision, contentsRevision: revision, orderVersion: at, reasonLength, hasRequestId }) =>
            ({ decision, revision, at, reasonLength, hasRequestId })), 'one approval row')
            .toEqual([{ decision: 'APPROVED', revision: 1, at: version + 1, reasonLength: null, hasRequestId: true }]);
          expect(rows[0].actor === mod.user.username, 'the row names the Moderator').toBe(true);
          expect(contentsRevision(a.trackingNumber), 'the contents revision is still 1').toBe(1);
          expect(statusEvents(a.trackingNumber), 'no status change').toEqual([]);
          expect(orderEventCounts(a.trackingNumber), 'no approval notice').toEqual({ ORDER_PLACED: 1 });
          expectSame(acceptedSnapshot([a.trackingNumber]), accepted, 'A\'s accepted values are unchanged');
        });

        await test.step('A leaves the Review queue; All and Placed list it as Approved; N reads Not required', async () => {
          expect(await findInQueue(mod.session, a.trackingNumber, 'REVIEW'), 'A has left the Review queue').toBeNull();
          for (const filter of ['ALL', 'PLACED'] as const) {
            const item = (await queueHit(mod.session, a.trackingNumber, filter)).item;
            expect([item.status, item.review], `${filter}: A reads Placed and Approved`).toEqual(['PLACED', 'APPROVED']);
          }
          const plain = await expectStaffDetailResponse(await staffOrdersApi(mod.session).detail(n.orderId),
            storedOrderOf(n.trackingNumber), { id: n.orderId, review: 'NOT_REQUIRED' });
          expectReviewBlock(plain, { review: 'NOT_REQUIRED', decisions: [] });
          expect((await queueHit(mod.session, n.trackingNumber, 'PLACED')).item.review, 'N reads NOT_REQUIRED')
            .toBe('NOT_REQUIRED');
        });
      } finally {
        await adm.session.dispose();
        await mod.session.dispose();
      }
    });
});

test.describe('API-37-02 reject: shapes and customer and guest projections', () => {
  test('API-37-02 an Admin rejects a guest and an account Order; the staff detail holds the reason, the owners see Cancelled only',
    t5('@cross-30-37', '@cross-33-37'), async ({ actors, api, playwright }, testInfo) => {
      test.skip(testInfo.project.name !== 'chrome', 'API only: the browser engine is irrelevant, so Chrome only.');
      test.setTimeout(240_000);
      const admin = await actors('admin');
      const products = await seedReviewProducts(admin, 'Reject contract');
      const g = await guestReviewOrder(playwright, 'flagged', products);
      const k = await registerThroughApi(api);
      const b = await flaggedOrder(api, k, products);
      const [reasonG, reasonB] = [syntheticReason(), syntheticReason()];
      const reasons = [reasonG, reasonB];
      const money = { g: moneyFingerprint(g.trackingNumber), b: moneyFingerprint(b.trackingNumber) };
      const adm = await apiStaff(api, 'ADMIN');
      try {
        await test.step('the Admin rejects G (reason padded with spaces) and B: REJECTED, Cancelled, the stripped reason', async () => {
          for (const [order, reason, padded] of [[g, reasonG, `  ${reasonG}  `], [b, reasonB, reasonB]] as const) {
            const stored = storedOrderOf(order.trackingNumber);
            const before = await expectStaffDetailResponse(await staffOrdersApi(adm.session).detail(order.orderId), stored,
              { id: order.orderId, review: 'PENDING', version: orderVersion(order.trackingNumber) });
            const answer = await reviewApi(adm.session).reject(order.orderId, before.version, padded);
            const body = await expectStaffDetailResponse(answer, storedOrderOf(order.trackingNumber),
              { id: order.orderId, review: 'REJECTED', version: orderVersion(order.trackingNumber) });
            expect(body.version, 'one version step for the decision and its cancellation').toBe(before.version + 1);
            expectRejectedOrder(body, before);
            expectReviewBlock(body, { review: 'REJECTED', decisions: [
              { decision: 'REJECTED', contentsRevision: 1, actor: adm.user.username, reason },
            ] });
            expect(statusEvents(order.trackingNumber).map(({ fromStatus, toStatus }) => ({ fromStatus, toStatus })),
              'one PLACED to CANCELLED change').toEqual([{ fromStatus: 'PLACED', toStatus: 'CANCELLED' }]);
            expect(orderEventCounts(order.trackingNumber), 'one rejection notice')
              .toEqual({ ORDER_PLACED: 1, ORDER_REJECTED: 1 });
            expect(reviewRows(order.trackingNumber).map((row) => row.reasonLength), 'the stored reason is stripped')
              .toEqual([reason.length]);
          }
        });

        await test.step('the guest\'s current read shows G Cancelled with Ticket 30\'s keys and no review text', async () => {
          const http = await playwright.request.newContext({ baseURL: apiUrl });
          try {
            const tracking = trackingApi(http);
            await expectOpened(await tracking.lookup({ trackingNumber: g.trackingNumber, password: g.password }));
            const current = await tracking.current();
            expect(current.status(), 'the guest current read').toBe(200);
            const text = await current.text();
            const body = expectTrackedOrder(JSON.parse(text), storedOrderOf(g.trackingNumber), { placedAt: g.placedAt });
            expect(body.status, 'the guest sees Cancelled').toBe('CANCELLED');
            expectNoReviewLeak(text, reasons, 'the guest current read');
          } finally {
            await http.dispose();
          }
        });

        await test.step('K\'s history list and detail show B Cancelled with Ticket 33\'s keys and no review text', async () => {
          const reads = historyApi(ProfileApi.forUser(api, k));
          const listed = await reads.list();
          const listText = await listed.text();
          const page = await expectHistoryResponse(listed, { page: 0 });
          const item = page.items.find((entry) => entry.trackingNumber === b.trackingNumber);
          expect(item?.status, 'B is Cancelled in K\'s history').toBe('CANCELLED');
          expectNoReviewLeak(listText, reasons, 'K\'s history list');
          const shown = await reads.detail(b.orderId);
          const detailText = await shown.text();
          const detail = await expectDetailResponse(shown, storedOrderOf(b.trackingNumber),
            { id: b.orderId, placedAt: b.placedAt });
          expect(detail.status, 'B\'s detail is Cancelled').toBe('CANCELLED');
          expectNoReviewLeak(detailText, reasons, 'K\'s Order detail');
        });

        await test.step('no money moved: the accepted values and money tables are unchanged', async () => {
          expectSame(moneyFingerprint(g.trackingNumber), money.g, 'G\'s money fingerprint is unchanged');
          expectSame(moneyFingerprint(b.trackingNumber), money.b, 'B\'s money fingerprint is unchanged');
        });
      } finally {
        await adm.session.dispose();
      }
    });
});

test.describe('API-37-03 refusal matrix on the packaged build', () => {
  test('API-37-03 approve and reject refuse without a token, for a Customer, an unknown id, a blank reason, text/plain and a stale version',
    t5('@security'), async ({ actors, api }, testInfo) => {
      test.skip(testInfo.project.name !== 'chrome', 'API only: the browser engine is irrelevant, so Chrome only.');
      test.setTimeout(240_000);
      const admin = await actors('admin');
      const products = await seedReviewProducts(admin, 'Refusals');
      const k = await registerThroughApi(api);
      const a = await flaggedOrder(api, k, products);
      const mod = await apiStaff(api, 'MODERATOR');
      const customer = await apiCustomer(api);
      const json = { 'Content-Type': 'application/json' };
      try {
        const version = orderVersion(a.trackingNumber);
        expect((await mod.session.refresh()).status(), 'the Moderator token is fresh').toBe(200);
        expect((await customer.session.refresh()).status(), 'the Customer token is fresh').toBe(200);
        const before = tableFingerprints(readOnlyExclusions);
        const modApi = reviewApi(mod.session);

        await test.step('each refusal is the bounded envelope with its code', async () => {
          await expectStaffError(await api.post(`${apiUrl}${reviewRoutes.approve(a.orderId)}`,
            { headers: json, data: JSON.stringify({ version }) }), 401, 'AUTHENTICATION_REQUIRED');
          await expectStaffError(await api.post(`${apiUrl}${reviewRoutes.reject(a.orderId)}`,
            { headers: json, data: JSON.stringify({ version, reason: syntheticReason() }) }), 401, 'AUTHENTICATION_REQUIRED');
          await expectStaffError(await reviewApi(customer.session).approve(a.orderId, version), 403, 'ACCESS_DENIED');
          await expectStaffError(await reviewApi(customer.session).reject(a.orderId, version, syntheticReason()), 403,
            'ACCESS_DENIED');
          await expectStaffError(await modApi.approve(randomUUID(), version), 404, 'NOT_FOUND');
          await expectStaffError(await modApi.reject(a.orderId, version, '   '), 400, 'INVALID_REQUEST');
          await expectStaffError(await modApi.raw('POST', reviewRoutes.approve(a.orderId), JSON.stringify({ version }),
            { 'Content-Type': 'text/plain' }), 415, 'INVALID_REQUEST');
          await expectStaleAnswer(await modApi.approve(a.orderId, version + 5));
          await expectStaleAnswer(await modApi.reject(a.orderId, version + 5, syntheticReason()));
        });

        await test.step('no refusal wrote anything', async () => {
          expect(tableFingerprints(readOnlyExclusions), 'no table changed during the refusals').toEqual(before);
          expect(reviewRows(a.trackingNumber), 'no review row').toEqual([]);
        });

        await test.step('positive control: the Moderator approves A once', async () => {
          const body = await expectStaffDetailResponse(await modApi.approve(a.orderId, version),
            storedOrderOf(a.trackingNumber), { id: a.orderId, review: 'APPROVED', version: orderVersion(a.trackingNumber) });
          expect(body.review, 'A is approved').toBe('APPROVED');
          expect(reviewRows(a.trackingNumber), 'one review row').toHaveLength(1);
          await expectQueueResponse(await staffOrdersApi(mod.session).queue(queueQuery('REVIEW')), { page: 0, status: 'REVIEW' });
        });
      } finally {
        await mod.session.dispose();
        await customer.session.dispose();
      }
    });
});
