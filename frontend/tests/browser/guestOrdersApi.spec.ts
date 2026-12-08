import { randomUUID } from 'node:crypto';
import { ApiSession, apiCustomer, apiStaff, apiSuperAdmin, changeRole, findUser, readUserRoles } from './apiSession';
import { expect } from './catalogSupport';
import { paddedJson, test } from './cartSupport';
import { orderIdOf, trackingNumberPattern } from './checkoutSupport';
import {
  expectGuestResponse, formatMobile, guestOrdersApi, guestOrdersPageSize, placeAccountOrder, placeGuestOrder,
  searchGuestOrders, seedGuestOrdersProduct,
} from './guestOrdersSupport';
import { expectSame } from './orderHistorySupport';
import { syntheticMobile } from './profileSupport';
import { expectStaffError, storedOrderOf } from './staffOrdersSupport';
import { registerThroughApi } from './support';
import { grantRole } from './testApi';

/**
 * Ticket 44 API specs (E2E-44-02, and the API halves of E2E-44-03, 11 and 12): the guest Order search contract, its
 * projection, pages, refusals and input bounds, against the real jar and PostgreSQL. The guest list is global across the
 * serial run, so every test gives its Orders a fresh unique mobile and asserts exact sets only under that mobile. No
 * Tracking Number, mobile or password is written to a title or message; messages name the step.
 *
 * Written test-first on 2026-12-08. Before the feature each test fails at its first positive control: the search route
 * answers 404 (or the catch-all 401).
 */
const t5 = (...extra: string[]) => ({ tag: ['@t44', '@t44-T5', ...extra] });
const t6 = (...extra: string[]) => ({ tag: ['@t44', '@t44-T6', ...extra] });

test.describe('E2E-44-02 API contract and projection', () => {
  test('E2E-44-02 the search answers exact projections for each filter, never an account Order or a credential',
    t5('@cross-25-44'), async ({ actors, api, playwright }) => {
      test.setTimeout(240_000);
      const admin = await actors('admin');
      const p = await seedGuestOrdersProduct(admin);
      const mobile = syntheticMobile();
      const k = await registerThroughApi(api);
      const a = await placeAccountOrder(api, k, p, mobile);
      const g1 = (await placeGuestOrder(playwright, p, mobile)).trackingNumber;
      const adm = await apiStaff(api, 'ADMIN');
      const mod = await apiStaff(api, 'MODERATOR');
      try {
        const search = guestOrdersApi(adm.session).search;
        await test.step('{}: page 0 is newest first and holds G1', async () => {
          const response = await search({});
          expect(response.headers()['cache-control'], 'Cache-Control').toMatch(/(^|[\s,])no-store($|[\s,])/);
          const all = await expectGuestResponse(response, { page: 0 });
          expect(all.items.some((entry) => entry.trackingNumber === g1), 'G1 is on page 0').toBe(true);
          expect(all.items.some((entry) => entry.trackingNumber === a), 'A is never listed').toBe(false);
        });

        await test.step('mobile, in several forms: only G1, with its stored values', async () => {
          const stored = storedOrderOf(g1);
          const forms = [mobile, `+88${mobile}`, `88${mobile}`, formatMobile(mobile)];
          for (const form of forms) {
            const found = await expectGuestResponse(await search({ mobile: form }), { page: 0, mobile });
            expect(found.items.map((entry) => entry.trackingNumber), 'only G1 holds the mobile').toEqual([g1]);
            expect(found.totalItems, 'totalItems').toBe(1);
            expectSame(found.items[0], {
              id: orderIdOf(g1), trackingNumber: g1, recipientName: stored.recipientName, mobile: stored.mobile,
              status: stored.status, total: stored.originalTotal, placedAt: found.items[0].placedAt,
            }, 'the item is the stored Order');
          }
        });

        await test.step('Tracking Number alone (lower case) and with the mobile: only G1', async () => {
          const alone = await expectGuestResponse(await search({ trackingNumber: g1.toLowerCase() }),
            { page: 0, trackingNumber: g1 });
          expect(alone.items.map((entry) => entry.trackingNumber), 'G1 alone').toEqual([g1]);
          const both = await expectGuestResponse(await search({ mobile, trackingNumber: g1, page: 0 }),
            { page: 0, mobile, trackingNumber: g1 });
          expect(both.items.map((entry) => entry.trackingNumber), 'both filters').toEqual([g1]);
        });

        await test.step('an account Order\'s Tracking Number alone answers 200 and empty', async () => {
          expect(trackingNumberPattern.test(a), 'A has a Tracking Number').toBe(true);
          const none = await expectGuestResponse(await search({ trackingNumber: a }), { page: 0, trackingNumber: a });
          expect(none.items, 'no items').toEqual([]);
          expect(none.totalItems, 'totalItems').toBe(0);
          const mismatch = await expectGuestResponse(await search({ mobile: syntheticMobile(), trackingNumber: g1 }),
            { page: 0 });
          expect(mismatch.totalItems, 'a mobile that is not G1\'s').toBe(0);
        });

        await test.step('a Moderator reads the same page as an Admin', async () => {
          const byAdmin = await expectGuestResponse(await search({ mobile }), { page: 0, mobile });
          const byModerator = await expectGuestResponse(await guestOrdersApi(mod.session).search({ mobile }),
            { page: 0, mobile });
          expectSame(byModerator, byAdmin, 'the Moderator and Admin answers are identical');
        });
      } finally {
        await adm.session.dispose();
        await mod.session.dispose();
      }
    });
});

test.describe('E2E-44-03 pagination (API)', () => {
  test('E2E-44-03 22 guest Orders page 20 then 2, newest first, and a page past the end is empty with the real total',
    t5('@cross-25-44'), async ({ actors, api, playwright }) => {
      test.setTimeout(420_000);
      const admin = await actors('admin');
      const p = await seedGuestOrdersProduct(admin);
      const mobile = syntheticMobile();
      const placed: string[] = [];
      for (let index = 0; index < 22; index += 1) placed.push((await placeGuestOrder(playwright, p, mobile)).trackingNumber);
      const newestFirst = [...placed].reverse();
      const mod = await apiStaff(api, 'MODERATOR');
      try {
        const search = guestOrdersApi(mod.session).search;
        const first = await expectGuestResponse(await search({ mobile, page: 0 }), { page: 0, mobile });
        const second = await expectGuestResponse(await search({ mobile, page: 1 }), { page: 1, mobile });
        expect(first.items.length, 'page 0').toBe(guestOrdersPageSize);
        expect(second.items.length, 'page 1').toBe(2);
        expect([first.totalItems, second.totalItems], 'the total on both pages').toEqual([22, 22]);
        expect([...first.items, ...second.items].map((entry) => entry.trackingNumber),
          'newest first across pages, no overlap').toEqual(newestFirst);
        const past = await expectGuestResponse(await search({ mobile, page: 9 }), { page: 9, mobile });
        expect(past.items, 'no items past the end').toEqual([]);
        expect(past.totalItems, 'the real total past the end').toBe(22);
      } finally {
        await mod.session.dispose();
      }
    });
});

test.describe('E2E-44-11 wrong actors and a revoked staff session (API)', () => {
  test('E2E-44-11 a DeliveryPerson gets 403; a demoted Moderator\'s old token answers 401 and a fresh sign-in 403',
    t6('@security', '@cross-08-44'), async ({ api }) => {
      test.setTimeout(240_000);
      const d = await apiStaff(api, 'DELIVERY_PERSON');
      const m = await registerThroughApi(api);
      grantRole(m.username, 'MODERATOR');
      const mSession = await ApiSession.signIn(m);
      const owner = await apiSuperAdmin(api);
      try {
        await test.step('a DeliveryPerson is refused with 403 ACCESS_DENIED', async () => {
          await expectStaffError(await guestOrdersApi(d.session).search({}), 403, 'ACCESS_DENIED');
          await expectStaffError(await guestOrdersApi(d.session).search({ mobile: syntheticMobile() }), 403, 'ACCESS_DENIED');
        });

        let oldToken = '';
        await test.step('the Moderator reads, is demoted by the Super Admin, and the old token answers 401', async () => {
          await expectGuestResponse(await guestOrdersApi(mSession).search({}), { page: 0 });
          oldToken = mSession.accessToken;
          const id = (await findUser(owner.session, m.username)).id;
          await changeRole(owner.session, id, 'CUSTOMER', (await readUserRoles(owner.session, id)).rolesVersion);
          await expectStaffError(await guestOrdersApi(mSession).search({}, { token: oldToken }), 401,
            'AUTHENTICATION_REQUIRED');
        });

        await test.step('a fresh sign-in as the demoted user answers 403 ACCESS_DENIED', async () => {
          const fresh = await ApiSession.signIn(m);
          try {
            await expectStaffError(await guestOrdersApi(fresh).search({}), 403, 'ACCESS_DENIED');
          } finally {
            await fresh.dispose();
          }
        });
      } finally {
        await d.session.dispose();
        await mSession.dispose();
        await owner.session.dispose();
      }
    });
});

test.describe('E2E-44-12 invalid and oversized input (API)', () => {
  test('E2E-44-12 bad bodies, filters and pages answer a bounded 400, other types 415, big bodies a bounded 400 only after authorization',
    t6('@security'), async ({ api }) => {
      test.setTimeout(240_000);
      const marker = `probe${randomUUID().slice(0, 8)}`;
      const mod = await apiStaff(api, 'MODERATOR');
      const customer = await apiCustomer(api);
      const search = guestOrdersApi(mod.session).search;
      const valid = syntheticMobile();
      try {
        await expectGuestResponse(await search({}), { page: 0 });

        await test.step('each bad body answers 400 INVALID_REQUEST and echoes nothing', async () => {
          const bad: (Record<string, unknown> | string)[] = [
            { [marker]: 1 }, { mobile: valid, size: 5 }, { page: -1 }, { page: '1' }, { page: 1.5 }, { page: 1_000_000_000 },
            { mobile: '0171' }, { mobile: '০১৭১১০০০০০০০' }, { mobile: '0'.repeat(33) }, { mobile: '  ' }, { mobile: '' },
            { trackingNumber: 'MW-IIII-0000' }, { trackingNumber: '  ' }, { trackingNumber: 'M'.repeat(33) }, { trackingNumber: `${marker}` },
            { mobile: '0171.1000000' }, { mobile: '(01711)000000' }, { mobile: '01711+000000' }, { mobile: `${marker}` },
            { mobile: 1711000000 }, { mobile: [valid] }, { mobile: { value: valid } }, { mobile: true },
            { trackingNumber: 5 }, { trackingNumber: ['MW-7K3Q-92XD'] }, { trackingNumber: { value: 'x' } },
            '', 'null', '[]', '[0]', '"text"', `{"mobile":"${marker}"`, '{"mobile":',
          ];
          for (const [index, body] of bad.entries()) {
            const response = await search(body);
            expect((await response.text()).includes(marker), `bad body ${index} echoes nothing`).toBe(false);
            await expectStaffError(response, 400, 'INVALID_REQUEST');
          }
        });

        await test.step('an explicit null filter is no filter: 200, the same page as {}', async () => {
          const plain = await expectGuestResponse(await search({}), { page: 0 });
          const nulls = await expectGuestResponse(await search({ mobile: null, trackingNumber: null }), { page: 0 });
          expectSame(nulls, plain, 'null filters answer like {}');
        });

        await test.step('a non-JSON type answers 415 and a body over the limit answers a bounded 400 for a staff token', async () => {
          await expectStaffError(await search('{}', { contentType: 'text/plain' }), 415, 'INVALID_REQUEST', false);
          await expectStaffError(await search('mobile=1', { contentType: 'application/x-www-form-urlencoded' }), 415,
            'INVALID_REQUEST', false);
          const oversized = paddedJson({}, 17_000);
          await expectStaffError(await search(oversized), 400, 'INVALID_REQUEST');
        });

        await test.step('authorization runs before the body limit: anonymous 401 and Customer 403, not 400', async () => {
          const oversized = paddedJson({}, 17_000);
          await expectStaffError(await searchGuestOrders(api, null, oversized), 401, 'AUTHENTICATION_REQUIRED');
          await expectStaffError(await guestOrdersApi(customer.session).search(oversized), 403, 'ACCESS_DENIED');
          await expectStaffError(await searchGuestOrders(api, 'not-a-token', oversized), 401, 'AUTHENTICATION_REQUIRED');
        });
      } finally {
        await mod.session.dispose();
        await customer.session.dispose();
      }
    });
});
