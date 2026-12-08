import { randomUUID } from 'node:crypto';
import { ApiSession, errorMessages } from './apiSession';
import { createCategory, expect, token } from './catalogSupport';
import { seedCartProduct, test } from './cartSupport';
import { storedOrders } from './checkoutSupport';
import {
  expectDetailResponse, expectHistoryResponse, expectSameNotFound, historyApi, orderHistoryRoutes, orderSnapshot,
  seedAccountOrders,
} from './orderHistorySupport';
import { expectError, ProfileApi } from './profileSupport';
import { word } from './searchSupport';
import { registerThroughApi } from './support';
import { tableFingerprints } from './testApi';

/**
 * Ticket 33 T5 at the API (E2E-33-04): the list and detail contract of plan §4, the page bounds, the identical `404`
 * and read-only reads, called directly against the test API. Synthetic data per test; no Tracking Number, Order id or
 * recipient is printed, and assertion messages name the step. Written test-first on 2026-12-07: until T4 wires the
 * routes the first list read answers 404 and the test fails there.
 */
const t5 = (...extra: string[]) => ({ tag: ['@t33', '@t33-T5', ...extra] });

/** Tables a signed-in read may write: the session rows, and outbox rows processed by other tickets. */
const readWrites = ['user_sessions', 'user_session_refresh_tokens', 'outbox_events'];

test.describe('E2E-33-04 API contract, bounds and read-only reads', () => {
  test('E2E-33-04 list and details keep the exact contract; bad queries answer 400; tampered ids one 404; reads write nothing',
    t5('@security'), async ({ actors, api }) => {
      test.setTimeout(120_000);
      const admin = await actors('admin');
      const category = await createCategory(admin, `Contract ${token()}`);
      const p = await seedCartProduct(admin, category.id, `${word()} contract`, '17.00');
      const k = await registerThroughApi(api);
      const seeded = await seedAccountOrders(api, k, 3, p);
      const history = historyApi(ProfileApi.forUser(api, k));
      const stored = storedOrders({ trackingNumbers: seeded });
      const privateValues = stored.flatMap((order) => [order.recipientName, order.mobile, order.addressLine,
        ...order.lines.map((line) => line.name)]);

      const listed = await test.step('the list with page absent and page=0 is the same exact page of three', async () => {
        const absent = await expectHistoryResponse(await history.list(), { page: 0 });
        const response = await history.list('?page=0');
        const first = await expectHistoryResponse(response, { page: 0 });
        expect(absent, 'page absent reads page 0').toEqual(first);
        expect(first.totalItems, 'three Orders').toBe(3);
        expect(first.items.map((item) => item.trackingNumber), 'newest first').toEqual(seeded);
        const text = await response.text();
        expect(privateValues.some((value) => text.includes(value)), 'a list item holds no delivery or line data').toBe(false);
        return first;
      });

      await test.step('each detail is the stored snapshot with the exact keys', async () => {
        for (const item of listed.items) {
          const order = stored.find((entry) => entry.trackingNumber === item.trackingNumber)!;
          await expectDetailResponse(await history.detail(item.id), order, { id: item.id, placedAt: item.placedAt });
        }
      });

      await test.step('past the end answers 200 empty; a malformed page or another key answers 400', async () => {
        const past = await expectHistoryResponse(await history.list('?page=1'), { page: 1 });
        expect(past.items, 'page 1 is empty').toEqual([]);
        expect(past.totalItems, 'totalItems still counts three').toBe(3);
        for (const query of ['?page=abc', '?size=50']) {
          // The bounded message is fixed, so it echoes nothing of the query.
          const refused = await history.list(query);
          expect(refused.status(), 'a malformed query is refused').toBe(400);
          await expectError(refused, 400, 'INVALID_REQUEST', errorMessages.INVALID_REQUEST);
        }
      });

      await test.step('an upper-case real id and a random UUID answer one identical 404', async () => {
        const real = listed.items[0].id;
        expect(real.toUpperCase(), 'the id has letters to upper-case').not.toBe(real);
        await expectSameNotFound([await history.detail(real.toUpperCase()), await history.detail(randomUUID())],
          [...seeded, ...listed.items.map((item) => item.id), ...privateValues]);
        expect((await history.detail(real)).status(), 'the real id still reads (control)').toBe(200);
      });

      await test.step('a batch of list and detail reads changes no table', async () => {
        const session = await ApiSession.signIn(k);
        try {
          expect((await session.refresh()).status(), 'refresh before the fingerprint').toBe(200);
          const before = tableFingerprints(readWrites);
          const snapshot = orderSnapshot(seeded);
          const reads = [orderHistoryRoutes.list, `${orderHistoryRoutes.list}?page=0`, `${orderHistoryRoutes.list}?page=1`,
            ...listed.items.map((item) => orderHistoryRoutes.detail(item.id))];
          for (const path of reads) expect((await session.call('GET', path)).status(), 'a batch read').toBe(200);
          expect(tableFingerprints(readWrites), 'the reads changed no table').toEqual(before);
          expect(orderSnapshot(seeded), 'the Orders are unchanged').toEqual(snapshot);
        }
        finally {
          await session.dispose();
        }
      });
    });
});
