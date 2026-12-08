import { apiCustomer, apiStaff } from './apiSession';
import { createCategory, expect, token } from './catalogSupport';
import { bodyLimitBytes, paddedJson, seedCartProduct, test } from './cartSupport';
import { secretForms, tablesContaining } from './checkoutSupport';
import {
  auditRowsOfCommand, commandAs, expectGuestAccess, expectRegenerated, expectRegenerationError,
  expectRegenerationResponse, guestLookupStatus, guestPasswordApi, guestPasswordRoutes, maxNoteLength,
  placeRegenerationOrder, regenerateBody, regenerateFresh, regenerationAudit, sendRaw, syntheticNote, withoutKey,
} from './guestPasswordSupport';
import { bumpCredentialVersion, credentialVersion } from './guestTrackingSupport';
import { expectSameNotFound } from './orderHistorySupport';
import { syntheticMobile } from './profileSupport';
import { word } from './searchSupport';
import { expectStaffDetailResponse, expectStaffJson, staffOrdersApi, storedOrderOf } from './staffOrdersSupport';
import { randomUUID } from 'node:crypto';

/**
 * Ticket 45 API specs (E2E-45-03, 05 and the API halves of E2E-45-11, 13 and 14): the guest password regeneration
 * command against the real jar and PostgreSQL, over `ApiSession`s. One Order per case step that changes a verifier. No
 * password, note, mobile or Tracking Number is written to a title or message; assertion messages name the step.
 *
 * Written test-first on 2026-12-08. Before the feature each test fails at its first positive control: the command route
 * answers the catch-all 401 (deny-by-default) instead of 200.
 */
const t5 = (...extra: string[]) => ({ tag: ['@t45', '@t45-T5', ...extra] });
const t6 = (...extra: string[]) => ({ tag: ['@t45', '@t45-T6', ...extra] });

/** A product of its own Category so no other test's lookup finds the case's Orders. */
async function seedProduct(admin: Parameters<typeof createCategory>[0], label: string) {
  const category = await createCategory(admin, `${label} ${token()}`);
  return seedCartProduct(admin, category.id, `${word()} ${label.toLowerCase()}`, '23.00');
}

test.describe('E2E-45-03 API contract and projection', () => {
  test('E2E-45-03 the command answers exact keys, a once-only password and a credential-free projection',
    t5('@security'), async ({ actors, api, playwright }) => {
      test.setTimeout(240_000);
      const admin = await actors('admin');
      const product = await seedProduct(admin, 'Regenerate contract');
      const g1 = await placeRegenerationOrder(playwright, product, syntheticMobile());
      const g2 = await placeRegenerationOrder(playwright, product, syntheticMobile());
      const adm = await apiStaff(api, 'ADMIN');
      const marker = token();
      const note = `${syntheticNote} ${marker}`;
      let password = '';
      try {
        await test.step('the detail of a guest Order carries guestAccess {credentialVersion: 1}', async () => {
          const detail = await expectStaffDetailResponse(await staffOrdersApi(adm.session).detail(g1.orderId),
            storedOrderOf(g1.trackingNumber), { id: g1.orderId });
          expectGuestAccess(detail, 'GUEST', 1);
        });

        let commandId = '';
        let recordedAt = '';
        await test.step('VERIFIED: exact keys, the display-form password, version + 1 and no-store', async () => {
          const body = regenerateBody(1, { methods: ['PRODUCTS', 'CALLBACK', 'ADDRESS'], note });
          commandId = body.commandId;
          const response = await commandAs(adm.session, g1.orderId, body);
          expect(response.headers()['cache-control'], 'Cache-Control on the success').toMatch(/(^|[\s,])no-store($|[\s,])/);
          const answered = await expectRegenerationResponse(response,
            { outcome: 'VERIFIED', replayed: false, version: 2, commandId });
          expect(answered.password !== null, 'a fresh verified answer carries a password').toBe(true);
          password = answered.password!;
          recordedAt = answered.answer.recordedAt;
          expect(password === g1.password, 'the new password differs from the placement password').toBe(false);
          expect(credentialVersion(g1.trackingNumber), 'the stored version').toBe(2);
        });

        await test.step('the replay: same keys, no password, the original recordedAt, no-store', async () => {
          const response = await commandAs(adm.session, g1.orderId, regenerateBody(1, { commandId, methods: ['PRODUCTS'], note }));
          expect(response.headers()['cache-control'], 'Cache-Control on the replay').toMatch(/(^|[\s,])no-store($|[\s,])/);
          const replay = await expectRegenerationResponse(response,
            { outcome: 'VERIFIED', replayed: true, version: 2, commandId, recordedAt });
          expect(replay.password === null, 'the replay carries no password').toBe(true);
          expect(credentialVersion(g1.trackingNumber), 'a replay does not rotate again').toBe(2);
        });

        await test.step('the staff detail afterwards: guestAccess is exactly {credentialVersion: 2}, nothing else', async () => {
          const response = await staffOrdersApi(adm.session).detail(g1.orderId);
          const text = await response.text();
          expect(secretForms(password).some((form) => text.includes(form)), 'the detail holds no password form').toBe(false);
          expect(text.includes(marker), 'the detail holds no note text').toBe(false);
          const detail = await expectStaffDetailResponse(response, storedOrderOf(g1.trackingNumber), { id: g1.orderId });
          expectGuestAccess(detail, 'GUEST', 2);
        });

        await test.step('the audit: one VERIFIED row, sorted methods, actor, version 1 to 2, no secret', async () => {
          const audit = regenerationAudit(g1.orderId, [password, g1.password]);
          expect(audit.rows, 'one audit row').toBe(1);
          expect(audit.entries[0], 'the audit row').toEqual({
            outcome: 'VERIFIED', methods: 'ADDRESS,CALLBACK,PRODUCTS', expectedVersion: 1, credentialVersion: 2,
            actor: adm.user.username, hasRequestId: true,
          });
          expect(audit.notesStored, 'the note is stored').toBe(true);
          expect(audit.holdsSecret, 'no audit row holds a password or a hash').toBe(false);
        });

        await test.step('no table holds the password in any case form; the note is only in the audit table', async () => {
          expect(tablesContaining(secretForms(password)), 'no table holds the new password').toEqual([]);
          expect(tablesContaining([g1.trackingNumber]), 'positive control: the Tracking Number is in orders')
            .toContain('orders');
          expect(tablesContaining([marker]), 'the note is stored in the audit table only')
            .toEqual(['guest_password_regenerations']);
        });

        await test.step('NOT_VERIFIED: null password, version unchanged, the old password still opens the Order', async () => {
          const body = regenerateBody(1, { outcome: 'NOT_VERIFIED', methods: ['OTHER'], note });
          const first = await expectRegenerationResponse(await commandAs(adm.session, g2.orderId, body),
            { outcome: 'NOT_VERIFIED', replayed: false, version: 1, commandId: body.commandId });
          expect(first.password === null, 'no password for a not-verified check').toBe(true);
          expect(credentialVersion(g2.trackingNumber), 'the version is unchanged').toBe(1);
          expect(await guestLookupStatus(playwright, g2.trackingNumber, g2.password), 'the old password still opens G2').toBe(204);

          const replay = await expectRegenerationResponse(await commandAs(adm.session, g2.orderId, body),
            { outcome: 'NOT_VERIFIED', replayed: true, version: 1, commandId: body.commandId, recordedAt: first.answer.recordedAt });
          expect(replay.password === null, 'the replay carries no password').toBe(true);

          const audit = regenerationAudit(g2.orderId, [g2.password]);
          expect(audit.rows, 'one audit row').toBe(1);
          expect(audit.entries[0], 'a not-verified row has no resulting version').toEqual({
            outcome: 'NOT_VERIFIED', methods: 'OTHER', expectedVersion: 1, credentialVersion: null,
            actor: adm.user.username, hasRequestId: true,
          });
          expect(audit.holdsSecret, 'no audit row holds a password or a hash').toBe(false);
        });

        await test.step('the pure answer check refuses a password on a replay or a not-verified answer', () => {
          expect(() => expectRegenerated({
            commandId, outcome: 'NOT_VERIFIED', recordedAt, credentialVersion: 1, password: 'ABCD-EFGH-JKMN', replayed: false,
          }, { outcome: 'NOT_VERIFIED', replayed: false, version: 1 })).toThrow();
        });
      } finally {
        await adm.session.dispose();
      }
    });
});

test.describe('E2E-45-05 replay after a lost response', () => {
  test('E2E-45-05 the same command answers a replay without a password; reused ids conflict; a new command rotates again',
    t5('@cross-30-45'), async ({ actors, api, playwright }) => {
      test.setTimeout(240_000);
      const admin = await actors('admin');
      const product = await seedProduct(admin, 'Regenerate replay');
      const g = await placeRegenerationOrder(playwright, product, syntheticMobile());
      const other = await placeRegenerationOrder(playwright, product, syntheticMobile());
      const mod = await apiStaff(api, 'MODERATOR');
      const adm = await apiStaff(api, 'ADMIN');
      try {
        const first = regenerateBody(1);
        let p1 = '';
        let recordedAt = '';
        await test.step('command K at version 1: a fresh answer with a password', async () => {
          const answered = await expectRegenerationResponse(await commandAs(mod.session, g.orderId, first),
            { outcome: 'VERIFIED', replayed: false, version: 2, commandId: first.commandId });
          p1 = answered.password!;
          recordedAt = answered.answer.recordedAt;
          expect(p1 !== null, 'a fresh answer carries a password').toBe(true);
        });

        await test.step('the same body again: 200, replayed, no password, the original time and version 2, one row', async () => {
          const replay = await expectRegenerationResponse(await commandAs(mod.session, g.orderId, first),
            { outcome: 'VERIFIED', replayed: true, version: 2, commandId: first.commandId, recordedAt });
          expect(replay.password === null, 'the replay carries no password').toBe(true);
          expect(regenerationAudit(g.orderId).rows, 'one audit row').toBe(1);
          expect(auditRowsOfCommand(first.commandId), 'the command id is recorded once').toBe(1);
          expect(credentialVersion(g.trackingNumber), 'the version moved once').toBe(2);
          expect(await guestLookupStatus(playwright, g.trackingNumber, p1), 'P1 still opens the Order').toBe(204);
          expect(await guestLookupStatus(playwright, g.trackingNumber, g.password), 'P0 is refused').toBe(401);
        });

        await test.step('K reused for another Order, with another outcome, or by the other staff role: 409 ID_CONFLICT', async () => {
          const conflicts: [string, () => ReturnType<typeof commandAs>][] = [
            ['another Order', () => commandAs(mod.session, other.orderId, { ...first, credentialVersion: 1 })],
            ['another outcome', () => commandAs(mod.session, g.orderId, { ...first, outcome: 'NOT_VERIFIED' })],
            ['the other staff role', () => commandAs(adm.session, g.orderId, first)],
          ];
          for (const [what, send] of conflicts) {
            const response = await send();
            expect(response.status(), `the conflict for ${what}`).toBe(409);
            await expectRegenerationError(response, 409, 'ID_CONFLICT', [p1, first.note]);
          }
          expect(regenerationAudit(g.orderId).rows, 'still one audit row on G').toBe(1);
          expect(regenerationAudit(other.orderId).rows, 'no audit row on the other Order').toBe(0);
          expect(credentialVersion(other.trackingNumber), 'the other Order is unchanged').toBe(1);
          expect(credentialVersion(g.trackingNumber), 'G is unchanged').toBe(2);
        });

        await test.step('a new command at version 2 is a second regeneration: a new password, P1 stops working', async () => {
          const second = await regenerateFresh(mod.session, g.orderId, 2);
          expect(second.password === p1, 'the second password differs from the first').toBe(false);
          expect(regenerationAudit(g.orderId).rows, 'two audit rows').toBe(2);
          expect(await guestLookupStatus(playwright, g.trackingNumber, p1), 'P1 is refused').toBe(401);
          expect(await guestLookupStatus(playwright, g.trackingNumber, second.password), 'P2 opens the Order').toBe(204);
        });
      } finally {
        await mod.session.dispose();
        await adm.session.dispose();
      }
    });
});

test.describe('E2E-45-11 wrong actors and other methods (API half)', () => {
  test('E2E-45-11 anonymous, Customer and DeliveryPerson are refused; other methods and shapes stay denied; nothing changes',
    t6('@security', '@cross-08-45'), async ({ actors, api, playwright }) => {
      test.setTimeout(240_000);
      const admin = await actors('admin');
      const product = await seedProduct(admin, 'Regenerate actors');
      const g = await placeRegenerationOrder(playwright, product, syntheticMobile());
      const customer = await apiCustomer(api);
      const delivery = await apiStaff(api, 'DELIVERY_PERSON');
      const mod = await apiStaff(api, 'MODERATOR');
      const route = guestPasswordRoutes.regenerate(g.orderId);
      const body = regenerateBody(1);
      const json = JSON.stringify(body);
      const baseline = { version: credentialVersion(g.trackingNumber), audit: regenerationAudit(g.orderId).rows };
      try {
        await test.step('anonymous: 401 AUTHENTICATION_REQUIRED with WWW-Authenticate: Bearer', async () => {
          const response = await sendRaw(api, 'POST', route, { data: json, headers: { 'Content-Type': 'application/json' } });
          await expectRegenerationError(response, 401, 'AUTHENTICATION_REQUIRED', [g.password]);
          expect(response.headers()['www-authenticate'], 'WWW-Authenticate').toBe('Bearer');
        });

        await test.step('Customer and DeliveryPerson: 403 ACCESS_DENIED, also with an oversized body, never 400', async () => {
          for (const actor of [customer, delivery]) {
            await expectRegenerationError(await commandAs(actor.session, g.orderId, body), 403, 'ACCESS_DENIED');
            const oversized = await guestPasswordApi(actor.session).send(g.orderId, paddedJson(body, bodyLimitBytes + 1));
            expect(oversized.status(), 'an oversized body from a refused actor').toBe(403);
          }
        });

        await test.step('a Moderator sending non-JSON gets 415', async () => {
          const send = guestPasswordApi(mod.session).send;
          for (const type of ['text/plain', 'application/x-www-form-urlencoded']) {
            await expectRegenerationError(await send(g.orderId, json, type), 415, 'INVALID_REQUEST', [g.password]);
          }
        });

        await test.step('other methods and path shapes stay denied', async () => {
          const bearer = mod.session.accessToken;
          const headers = { 'Content-Type': 'application/json' };
          const denied: [string, 'GET' | 'HEAD' | 'POST' | 'PUT' | 'DELETE', string, number][] = [
            ['GET with a Bearer token', 'GET', route, 401],
            ['HEAD with a Bearer token', 'HEAD', route, 401],
            ['PUT', 'PUT', route, 403],
            ['DELETE', 'DELETE', route, 403],
            ['POST with a trailing slash', 'POST', `${route}/`, 403],
          ];
          for (const [what, method, path, status] of denied) {
            const response = await sendRaw(api, method, path, { token: bearer, data: method === 'GET' || method === 'HEAD' ? undefined : json, headers });
            expect(response.status(), what).toBe(status);
          }
          expect((await sendRaw(api, 'GET', route)).status(), 'anonymous GET').toBe(401);
          for (const [what, path] of [
            ['an encoded slash', `/api/staff/orders/a%2Fb/guest-password`], ['an encoded NUL', `/api/staff/orders/a%00/guest-password`],
          ] as const) {
            const response = await sendRaw(api, 'POST', path, { token: bearer, data: json, headers });
            expect(response.status(), what).toBe(400);
          }
        });

        await test.step('nothing changed: version, old password and audit count equal the baseline', async () => {
          expect(credentialVersion(g.trackingNumber), 'the version').toBe(baseline.version);
          expect(regenerationAudit(g.orderId).rows, 'the audit count').toBe(baseline.audit);
          expect(await guestLookupStatus(playwright, g.trackingNumber, g.password), 'the password still opens the Order').toBe(204);
        });

        await test.step('a Moderator\'s valid command still works (positive control)', async () => {
          await regenerateFresh(mod.session, g.orderId, 1);
        });
      } finally {
        for (const actor of [customer, delivery, mod]) await actor.session.dispose();
      }
    });
});

test.describe('E2E-45-13 stale credential version (API half)', () => {
  test('E2E-45-13 a stale version is 409 STALE_UPDATE and writes nothing; a second attempt at the new version succeeds',
    t6('@cross-30-45'), async ({ actors, api, playwright }) => {
      test.setTimeout(240_000);
      const admin = await actors('admin');
      const product = await seedProduct(admin, 'Regenerate stale');
      const g = await placeRegenerationOrder(playwright, product, syntheticMobile());
      const mod = await apiStaff(api, 'MODERATOR');
      try {
        expect(bumpCredentialVersion(g.trackingNumber), 'the credential version moved behind staff\'s back').toBe(2);
        await test.step('VERIFIED and NOT_VERIFIED at the old version: 409 STALE_UPDATE, nothing written', async () => {
          for (const outcome of ['VERIFIED', 'NOT_VERIFIED'] as const) {
            const stale = regenerateBody(1, { outcome });
            const response = await commandAs(mod.session, g.orderId, stale);
            await expectRegenerationError(response, 409, 'STALE_UPDATE', [g.password, stale.note]);
            expect(auditRowsOfCommand(stale.commandId), `no audit row for the stale ${outcome} command`).toBe(0);
          }
          expect(regenerationAudit(g.orderId).rows, 'no audit row').toBe(0);
          expect(credentialVersion(g.trackingNumber), 'the version is the bumped one').toBe(2);
          expect(await guestLookupStatus(playwright, g.trackingNumber, g.password), 'the verifier is unchanged').toBe(204);
        });

        await test.step('a deliberate second attempt at the new version succeeds', async () => {
          await regenerateFresh(mod.session, g.orderId, 2);
          expect(credentialVersion(g.trackingNumber), 'the version moved once more').toBe(3);
          expect(regenerationAudit(g.orderId).rows, 'one audit row').toBe(1);
        });
      } finally {
        await mod.session.dispose();
      }
    });
});

test.describe('E2E-45-14 invalid and oversized input (API half)', () => {
  test('E2E-45-14 every malformed command is a bounded 400 that echoes nothing and writes nothing; the bounds hold',
    t6('@security'), async ({ actors, api, playwright }) => {
      test.setTimeout(300_000);
      const admin = await actors('admin');
      const product = await seedProduct(admin, 'Regenerate input');
      const g = await placeRegenerationOrder(playwright, product, syntheticMobile());
      const accepted = await placeRegenerationOrder(playwright, product, syntheticMobile());
      const mod = await apiStaff(api, 'MODERATOR');
      const marker = `zz${token()}`;
      const valid = regenerateBody(1);
      try {
        await test.step('each invalid body answers 400 INVALID_REQUEST, echoing nothing', async () => {
          const bodies: [string, string][] = [
            ['an unknown key', JSON.stringify({ ...valid, [marker]: 1 })],
            ['a missing commandId', JSON.stringify(withoutKey(valid, 'commandId'))],
            ['a missing credentialVersion', JSON.stringify(withoutKey(valid, 'credentialVersion'))],
            ['a missing methods', JSON.stringify(withoutKey(valid, 'methods'))],
            ['a missing outcome', JSON.stringify(withoutKey(valid, 'outcome'))],
            ['a missing note', JSON.stringify(withoutKey(valid, 'note'))],
            ['a commandId that is not a UUID', JSON.stringify({ ...valid, commandId: marker })],
            ['a numeric commandId', JSON.stringify({ ...valid, commandId: 1 })],
            ['credentialVersion 0', JSON.stringify({ ...valid, credentialVersion: 0 })],
            ['credentialVersion -1', JSON.stringify({ ...valid, credentialVersion: -1 })],
            ['credentialVersion 1.5', JSON.stringify({ ...valid, credentialVersion: 1.5 })],
            ['credentialVersion as a string', JSON.stringify({ ...valid, credentialVersion: '1' })],
            ['credentialVersion above 2^31-1', JSON.stringify({ ...valid, credentialVersion: 2_147_483_648 })],
            ['credentialVersion null', JSON.stringify({ ...valid, credentialVersion: null })],
            ['empty methods', JSON.stringify({ ...valid, methods: [] })],
            ['five methods', JSON.stringify({ ...valid, methods: ['PRODUCTS', 'ADDRESS', 'CALLBACK', 'OTHER', 'OTHER'] })],
            ['a duplicate method', JSON.stringify({ ...valid, methods: ['PRODUCTS', 'PRODUCTS'] })],
            ['an unknown method', JSON.stringify({ ...valid, methods: [marker] })],
            ['a lower-case method', JSON.stringify({ ...valid, methods: ['products'] })],
            ['methods that is not an array', JSON.stringify({ ...valid, methods: 'PRODUCTS' })],
            ['a non-string method', JSON.stringify({ ...valid, methods: [1] })],
            ['a lower-case outcome', JSON.stringify({ ...valid, outcome: 'verified' })],
            ['an unknown outcome', JSON.stringify({ ...valid, outcome: marker })],
            ['a blank note', JSON.stringify({ ...valid, note: '   ' })],
            ['an empty note', JSON.stringify({ ...valid, note: '' })],
            [`a note of ${maxNoteLength + 1} characters`, JSON.stringify({ ...valid, note: 'n'.repeat(maxNoteLength + 1) })],
            ['a control character in the note', JSON.stringify({ ...valid, note: `a\u0001${marker}` })],
            ['a non-string note', JSON.stringify({ ...valid, note: 7 })],
            ['a non-object body', '[]'],
            ['a null body', 'null'],
            ['an empty body', ''],
            ['truncated JSON', '{"commandId":'],
            ['a mobile key', JSON.stringify({ ...valid, mobile: marker })],
            ['an orderIds key', JSON.stringify({ ...valid, orderIds: [marker] })],
          ];
          const send = guestPasswordApi(mod.session).send;
          for (const [what, text] of bodies) {
            const response = await send(g.orderId, text);
            expect(response.status(), what).toBe(400);
            await expectRegenerationError(response, 400, 'INVALID_REQUEST', [marker, g.password]);
          }
        });

        await test.step('a body over the limit with a staff token is a bounded 400', async () => {
          const response = await guestPasswordApi(mod.session).send(g.orderId, paddedJson(valid, bodyLimitBytes + 1));
          await expectRegenerationError(response, 400, 'INVALID_REQUEST');
        });

        await test.step('a malformed or unknown orderId answers the same 404', async () => {
          const send = (orderId: string) => commandAs(mod.session, orderId, regenerateBody(1));
          await expectSameNotFound([await send(randomUUID()), await send(g.orderId.toUpperCase()), await send('not-a-uuid')],
            [g.trackingNumber, g.password]);
        });

        await test.step('nothing was written: version, audit and the old password', async () => {
          expect(credentialVersion(g.trackingNumber), 'the version').toBe(1);
          expect(regenerationAudit(g.orderId).rows, 'no audit row').toBe(0);
          expect(await guestLookupStatus(playwright, g.trackingNumber, g.password), 'the password still opens the Order').toBe(204);
        });

        await test.step('the bounds are accepted: a newline in the note, a 500-character note, an upper-case commandId', async () => {
          const checked = [
            regenerateBody(1, { outcome: 'NOT_VERIFIED', note: `first line\nsecond line ${token()}` }),
            regenerateBody(1, { outcome: 'NOT_VERIFIED', note: 'n'.repeat(maxNoteLength) }),
          ];
          for (const body of checked) {
            await expectRegenerationResponse(await commandAs(mod.session, accepted.orderId, body),
              { outcome: 'NOT_VERIFIED', replayed: false, version: 1, commandId: body.commandId });
          }
          const upper = regenerateBody(1, { outcome: 'NOT_VERIFIED' });
          const sent = { ...upper, commandId: upper.commandId.toUpperCase() };
          const answer = await expectStaffJson(await commandAs(mod.session, accepted.orderId, sent), 200);
          expectRegenerated(answer, { outcome: 'NOT_VERIFIED', replayed: false, version: 1, commandId: upper.commandId });
          const again = await expectStaffJson(await commandAs(mod.session, accepted.orderId, upper), 200);
          expectRegenerated(again, { outcome: 'NOT_VERIFIED', replayed: true, version: 1, commandId: upper.commandId });
          expect(regenerationAudit(accepted.orderId).rows, 'three audit rows').toBe(3);
        });
      } finally {
        await mod.session.dispose();
      }
    });
});
