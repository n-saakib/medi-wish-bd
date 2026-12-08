import { randomUUID } from 'node:crypto';
import type { APIRequestContext } from '@playwright/test';
import { apiCustomer, apiStaff, type ApiActor } from './apiSession';
import { expect } from './catalogSupport';
import { bodyLimitBytes, cartApi, paddedJson, type QuoteRequestLine } from './cartSupport';
import {
  checkoutRoutes, checkoutTotal, csrfToken, expectPlacementResponse, orderIdOf, placeAccountOrderThroughApi, recipientOf,
  syntheticRecipient,
} from './checkoutSupport';
import {
  captureDirectory, emailsToOthers, expectGuestEmailError, expectSendResult, expectSettingAnswer, guestEmailRoutes,
  guestEmailSettingApi, passwordEmailsTo, placeBoundGuestOrder, postPasswordEmail, readGuestEmailOption,
  seedGuestEmailProduct, sendCap, sendOutcomeRows, sendPasswordEmail, settingAdmin, syntheticCheckoutEmail, test,
  withGuestEmailOption, type BoundGuestOrder,
} from './guestPasswordEmailSupport';
import { expectSameRefusal, trackingApi, unknownTrackingNumber } from './guestTrackingSupport';
import { captureNames, newCaptures } from './staffOrdersSupport';
import { parseCapturedMessage } from './notificationStatus';
import { apiUrl } from './testApi';

/**
 * Ticket 32 API specs (E2E-32-03, 06 and the API halves of E2E-32-10, 14 and 15): the checkout options read, the guest
 * placement flag, the send command and the Admin setting against the real jar, PostgreSQL and the Ticket 26 `capture`
 * provider, over request contexts (one context is one browser session holding a guest binding). Every option change
 * runs inside `withGuestEmailOption`; the file's `test` turns the option off after each test. No password, Tracking
 * Number, mobile or email is written to a title or message.
 *
 * Limiter budget (Ticket 30, 5 per Tracking Number and client in 10 minutes): each case stays within it per Order;
 * `400` parse refusals and `403` CSRF or binding refusals come before the limiter and take no slot (plan D7).
 *
 * Written test-first on 2026-12-09. Before the feature each test fails at its first positive control: the setting
 * route does not answer `200`.
 */
const t5 = (...extra: string[]) => ({ tag: ['@t32', '@t32-T5', ...extra] });
const t6 = (...extra: string[]) => ({ tag: ['@t32', '@t32-T6', ...extra] });

/** A guest placement body for `lines` with a fresh placement id and recipient, and the optional checkout `email`. */
async function guestPlacementBody(http: APIRequestContext, lines: QuoteRequestLine[], email?: string) {
  const quote = await cartApi(http).quote(lines);
  return {
    placementId: randomUUID(), paymentMethod: 'COD', lines, address: recipientOf(syntheticRecipient()),
    expectedTotal: checkoutTotal(quote.summary.items), ...(email === undefined ? {} : { email }),
  };
}

/** Posts a raw guest placement `body` from `http` with the CSRF `token`. */
function postGuestPlacement(http: APIRequestContext, token: string, body: unknown) {
  return http.post(`${apiUrl}${checkoutRoutes.guestOrders}`, {
    data: JSON.stringify(body), failOnStatusCode: false,
    headers: { 'Content-Type': 'application/json', 'X-XSRF-TOKEN': token },
  });
}

/**
 * The new `EMAIL` capture files since `baseline` whose text holds `value`. Other channels are left out: the Ticket 26
 * ORDER_PLACED SMS of a guest Order holds its Tracking Number by design.
 */
function newEmailsHolding(baseline: Set<string>, value: string): number {
  return newCaptures(captureDirectory(), baseline).filter((file) => {
    const message = parseCapturedMessage(file);
    return message.channel === 'EMAIL' && message.text.includes(value);
  }).length;
}

/** Disposes every bound context and session the case opened. */
async function disposeAll(contexts: (BoundGuestOrder | { http: APIRequestContext } | null)[], actors: ApiActor[] = []) {
  for (const context of contexts) if (context) await context.http.dispose();
  for (const actor of actors) await actor.session.dispose();
}

test.describe('E2E-32-03 options, placement flag and send contract', () => {
  test('E2E-32-03 the options read, the passwordEmail matrix and the send answer are exact and private', t5(),
    async ({ actors, api, playwright }) => {
      test.setTimeout(300_000);
      const admin = await actors('admin');
      const seeded = await seedGuestEmailProduct(admin);
      const setting = await settingAdmin(playwright);
      const opened: (BoundGuestOrder | { http: APIRequestContext })[] = [];
      const customer = await apiCustomer(api);
      try {
        for (const enabled of [false, true]) {
          await test.step(`options: exactly {passwordEmail: ${enabled}} with no-store, anonymously`, async () => {
            await withGuestEmailOption(setting.session, enabled, async () => {
              const response = await api.get(`${apiUrl}${guestEmailRoutes.options}`, { failOnStatusCode: false });
              expect(response.status(), 'the options status').toBe(200);
              expect(response.headers()['cache-control'] ?? '', 'Cache-Control').toMatch(/(^|[\s,])no-store($|[\s,])/);
              expect(JSON.parse(await response.text()), 'the options body').toEqual({ passwordEmail: enabled });
            });
          });
        }

        await test.step('the guest 201 passwordEmail matrix', async () => {
          const cases = [{ enabled: true, email: true, flag: true }, { enabled: true, email: false, flag: false },
            { enabled: false, email: true, flag: false }];
          for (const [index, item] of cases.entries()) {
            await withGuestEmailOption(setting.session, item.enabled, async () => {
              const bound = await placeBoundGuestOrder(playwright, seeded.lines, syntheticRecipient(),
                item.email ? { email: syntheticCheckoutEmail() } : {});
              opened.push(bound);
              expect(bound.body.passwordEmail, `matrix case ${index}`).toBe(item.flag);
            });
          }
        });

        await withGuestEmailOption(setting.session, true, async () => {
          const email = syntheticCheckoutEmail();
          const http = await playwright.request.newContext({ baseURL: apiUrl });
          opened.push({ http });
          const token = await csrfToken(http);
          expect((await http.post(`${apiUrl}${checkoutRoutes.guestBinding}`, { headers: { 'X-XSRF-TOKEN': token } })).status(),
            'the guest binding').toBe(204);
          const body = await guestPlacementBody(http, seeded.lines, email);
          const placed = await expectPlacementResponse(await postGuestPlacement(http, token, body),
            { status: 201, guest: true, passwordEmail: true });
          const password = placed.guestPassword!;
          const trackingNumber = placed.order.trackingNumber;

          await test.step('a placement replay has no passwordEmail, no password and no email', async () => {
            await expectPlacementResponse(await postGuestPlacement(http, token, body),
              { status: 200, guest: true, absent: [password, email] });
          });

          await test.step('an account 201 has no passwordEmail; an account body with email is 400', async () => {
            await placeAccountOrderThroughApi(api, customer.user, seeded.lines, syntheticRecipient());
            const response = await customer.session.call('POST', checkoutRoutes.accountOrders, {
              headers: { 'Content-Type': 'application/json' },
              data: JSON.stringify({ ...await guestPlacementBody(api, seeded.lines), email: syntheticCheckoutEmail() }),
            });
            await expectGuestEmailError(response, 400, 'INVALID_REQUEST');
          });

          await test.step('a send from the own context: exact keys, SENT, nothing private, no-store', async () => {
            const commandId = randomUUID();
            await expectSendResult(await sendPasswordEmail(http, token, { commandId, trackingNumber, password }),
              { outcome: 'SENT', replayed: false, commandId }, [password, email, trackingNumber]);
          });

          await test.step('an error answer is bounded with no-store', async () => {
            await expectGuestEmailError(await sendPasswordEmail(http, token,
              { trackingNumber: unknownTrackingNumber(), password }), 401, 'AUTHENTICATION_FAILED', [password, email]);
          });

          await test.step('/api/guest-orders/current never holds the email', async () => {
            const tracking = trackingApi(http);
            expect((await tracking.lookup({ trackingNumber, password })).status(), 'the lookup opens the Order').toBe(204);
            const current = await tracking.current();
            expect(current.status(), 'GET current').toBe(200);
            expect((await current.text()).toLowerCase().includes(email), 'the tracked Order holds no email').toBe(false);
          });
        });
      } finally {
        await disposeAll([...opened, setting], [customer]);
      }
    });
});

test.describe('E2E-32-06 no checkout email, and no arbitrary address', () => {
  test('E2E-32-06 an Order without email cannot send; extra address keys are refused; mail reaches only the stored address',
    t5('@regression', '@security'), async ({ actors, playwright }) => {
      test.setTimeout(240_000);
      const admin = await actors('admin');
      const seeded = await seedGuestEmailProduct(admin);
      const setting = await settingAdmin(playwright);
      const opened: BoundGuestOrder[] = [];
      try {
        await withGuestEmailOption(setting.session, true, async () => {
          const directory = captureDirectory();
          const baseline = captureNames(directory);

          await test.step('an Order placed without an email: passwordEmail false and the send is unavailable', async () => {
            const bound = await placeBoundGuestOrder(playwright, seeded.lines, syntheticRecipient());
            opened.push(bound);
            expect(bound.body.passwordEmail, 'passwordEmail without an email').toBe(false);
            await expectGuestEmailError(await sendPasswordEmail(bound.http, bound.token,
              { trackingNumber: bound.trackingNumber, password: bound.password }), 409, 'PASSWORD_EMAIL_UNAVAILABLE',
            [bound.password, bound.trackingNumber]);
            expect(sendOutcomeRows(orderIdOf(bound.trackingNumber)).count, 'no outcome row').toBe(0);
          });

          const email = syntheticCheckoutEmail();
          const bound = await placeBoundGuestOrder(playwright, seeded.lines, syntheticRecipient(), { email });
          opened.push(bound);
          const other = syntheticCheckoutEmail();
          await test.step('a body adding an address key is 400 and sends nothing', async () => {
            for (const key of ['email', 'to', 'recipient', 'cc', 'extra']) {
              await expectGuestEmailError(await sendPasswordEmail(bound.http, bound.token,
                { trackingNumber: bound.trackingNumber, password: bound.password, [key]: other }), 400, 'INVALID_REQUEST',
              [bound.password, bound.trackingNumber, other]);
            }
            expect(passwordEmailsTo(directory, other).length, 'nothing to the other address').toBe(0);
            expect(sendOutcomeRows(orderIdOf(bound.trackingNumber)).count, 'no outcome row').toBe(0);
          });

          await test.step('a valid send reaches only the stored address', async () => {
            await expectSendResult(await sendPasswordEmail(bound.http, bound.token,
              { trackingNumber: bound.trackingNumber, password: bound.password }), { outcome: 'SENT', replayed: false });
            expect(passwordEmailsTo(directory, email).length, 'one email to the checkout address').toBe(1);
            expect(emailsToOthers(directory, baseline, [email]), 'no EMAIL capture to any other address').toEqual([]);
            expect(newEmailsHolding(baseline, opened[0].trackingNumber), 'no email captured for the Order without email')
              .toBe(0);
          });
        });
      } finally {
        await disposeAll([...opened, setting]);
      }
    });
});

test.describe('E2E-32-10 wrong password, wrong Order and foreign bindings (API half)', () => {
  test('E2E-32-10 wrong or foreign credentials get one 401 body; no binding is 403; nothing is sent',
    t6('@security', '@cross-45-32', '@cross-30-32'), async ({ actors, api, playwright }) => {
      test.setTimeout(240_000);
      const admin = await actors('admin');
      const seeded = await seedGuestEmailProduct(admin);
      const setting = await settingAdmin(playwright);
      const opened: (BoundGuestOrder | { http: APIRequestContext })[] = [];
      const customer = await apiCustomer(api);
      try {
        await withGuestEmailOption(setting.session, true, async () => {
          const directory = captureDirectory();
          const emailA = syntheticCheckoutEmail();
          const a = await placeBoundGuestOrder(playwright, seeded.lines, syntheticRecipient(), { email: emailA });
          opened.push(a);
          const b = await placeBoundGuestOrder(playwright, seeded.lines, syntheticRecipient(), { email: syntheticCheckoutEmail() });
          opened.push(b);
          const account = (await placeAccountOrderThroughApi(api, customer.user, seeded.lines, syntheticRecipient()))
            .order.trackingNumber;
          const secrets = [a.password, b.password, a.trackingNumber, b.trackingNumber, emailA];

          await test.step('in A\'s context: wrong password, unknown, B\'s and an account Tracking Number are one 401', async () => {
            const send = (trackingNumber: string, password: string) => sendPasswordEmail(a.http, a.token, { trackingNumber, password });
            await expectSameRefusal([
              await send(a.trackingNumber, b.password),
              await send(unknownTrackingNumber(), a.password),
              await send(b.trackingNumber, a.password),
              await send(account, a.password),
            ], { status: 401, code: 'AUTHENTICATION_FAILED' }, secrets);
          });

          await test.step('a fresh context with CSRF but no binding is 403 ACCESS_DENIED', async () => {
            const fresh = await playwright.request.newContext({ baseURL: apiUrl });
            opened.push({ http: fresh });
            await expectGuestEmailError(await sendPasswordEmail(fresh, await csrfToken(fresh),
              { trackingNumber: a.trackingNumber, password: a.password }), 403, 'ACCESS_DENIED', secrets);
          });

          await test.step('B\'s context with A\'s correct credentials is the same 401 as a wrong password', async () => {
            await expectSameRefusal([
              await sendPasswordEmail(b.http, b.token, { trackingNumber: a.trackingNumber, password: a.password }),
              await sendPasswordEmail(a.http, a.token, { trackingNumber: a.trackingNumber, password: b.password }),
            ], { status: 401, code: 'AUTHENTICATION_FAILED' }, secrets);
          });

          expect(passwordEmailsTo(directory, emailA).length, 'nothing captured to A').toBe(0);
          expect(sendOutcomeRows(orderIdOf(a.trackingNumber)).count, 'no outcome row on A').toBe(0);
          expect(sendOutcomeRows(orderIdOf(b.trackingNumber)).count, 'no outcome row on B').toBe(0);
        });
      } finally {
        await disposeAll([...opened, setting], [customer]);
      }
    });
});

test.describe('E2E-32-14 only Admins change the setting (API half)', () => {
  test('E2E-32-14 anonymous 401, other roles 403, non-JSON 415, malformed 400; the value never moves', t6('@security', '@cross-08-32'),
    async ({ api, playwright }) => {
      test.setTimeout(180_000);
      const setting = await settingAdmin(playwright);
      const others: ApiActor[] = [await apiCustomer(api), await apiStaff(api, 'DELIVERY_PERSON'), await apiStaff(api, 'MODERATOR')];
      try {
        await withGuestEmailOption(setting.session, true, async () => {
          const unchanged = async (what: string) => expect(await readGuestEmailOption(setting.session), what).toBe(true);

          await test.step('anonymous GET and PUT: 401 AUTHENTICATION_REQUIRED with WWW-Authenticate: Bearer', async () => {
            for (const response of [
              await api.get(`${apiUrl}${guestEmailRoutes.setting}`, { failOnStatusCode: false }),
              await api.put(`${apiUrl}${guestEmailRoutes.setting}`, {
                data: JSON.stringify({ enabled: false }), headers: { 'Content-Type': 'application/json' }, failOnStatusCode: false,
              }),
            ]) {
              expect(response.headers()['www-authenticate'], 'WWW-Authenticate').toBe('Bearer');
              await expectGuestEmailError(response, 401, 'AUTHENTICATION_REQUIRED');
            }
            await unchanged('anonymous changed nothing');
          });

          await test.step('Customer, DeliveryPerson and Moderator: 403 ACCESS_DENIED on GET and PUT', async () => {
            for (const [index, actor] of others.entries()) {
              const route = guestEmailSettingApi(actor.session);
              await expectGuestEmailError(await route.read(), 403, 'ACCESS_DENIED');
              await expectGuestEmailError(await route.write(false), 403, 'ACCESS_DENIED');
              await unchanged(`role ${index} changed nothing`);
            }
          });

          await test.step('Admin: non-JSON is 415 and a malformed body is 400', async () => {
            const route = guestEmailSettingApi(setting.session);
            await expectGuestEmailError(await route.send(JSON.stringify({ enabled: false }), 'text/plain'), 415, 'INVALID_REQUEST');
            for (const body of ['{"enabled":"no"}', '{}', '{"enabled":false,"extra":1}', 'not json', 'null', '[]']) {
              await expectGuestEmailError(await route.send(body), 400, 'INVALID_REQUEST');
            }
            await unchanged('refused writes changed nothing');
            expect(await expectSettingAnswer(await route.read()), 'the Admin read').toBe(true);
          });
        });
      } finally {
        await disposeAll([setting], others);
      }
    });
});

test.describe('E2E-32-15 send input abuse and repeats (API half)', () => {
  test('E2E-32-15 malformed sends are bounded; the cap of 3 and the shared limiter answer 429; a reused id conflicts',
    t6('@security'), async ({ actors, playwright }) => {
      test.setTimeout(300_000);
      const admin = await actors('admin');
      const seeded = await seedGuestEmailProduct(admin);
      const setting = await settingAdmin(playwright);
      const opened: BoundGuestOrder[] = [];
      try {
        await withGuestEmailOption(setting.session, true, async () => {
          const directory = captureDirectory();
          const email = syntheticCheckoutEmail();
          const bound = await placeBoundGuestOrder(playwright, seeded.lines, syntheticRecipient(), { email });
          opened.push(bound);
          const { trackingNumber, password } = bound;
          const secrets = [password, trackingNumber, email];

          await test.step('malformed input: bounded 400, 415 and 403 with no echoed value and no capture', async () => {
            const valid = { commandId: randomUUID(), trackingNumber, password };
            const bodies: string[] = [
              JSON.stringify({ commandId: valid.commandId, password }),
              JSON.stringify({ ...valid, trackingNumber: `${trackingNumber}X` }),
              JSON.stringify({ commandId: valid.commandId, trackingNumber }),
              JSON.stringify({ ...valid, password: 'not-a-password' }),
              JSON.stringify({ ...valid, trackingNumber: 123 }),
              JSON.stringify({ ...valid, password: [password] }),
              JSON.stringify({ ...valid, commandId: 'not-a-uuid' }),
              'null', '[]', '"text"', '{',
              paddedJson(valid, bodyLimitBytes + 1),
            ];
            for (const body of bodies) {
              await expectGuestEmailError(await postPasswordEmail(bound.http, bound.token, body), 400, 'INVALID_REQUEST', secrets);
            }
            await expectGuestEmailError(await postPasswordEmail(bound.http, bound.token, JSON.stringify(valid), 'text/plain'),
              415, 'INVALID_REQUEST', secrets);
            await expectGuestEmailError(await postPasswordEmail(bound.http, null, JSON.stringify(valid)), 403, 'ACCESS_DENIED',
              secrets);
            expect(passwordEmailsTo(directory, email).length, 'nothing captured').toBe(0);
          });

          await test.step('the cap: sends 1 to 3 are 200, the 4th is 429 with no 4th capture', async () => {
            for (let send = 1; send <= sendCap; send += 1) {
              await expectSendResult(await sendPasswordEmail(bound.http, bound.token, { trackingNumber, password }),
                { outcome: 'SENT', replayed: false }, secrets);
            }
            await expectGuestEmailError(await sendPasswordEmail(bound.http, bound.token, { trackingNumber, password }),
              429, 'TOO_MANY_ATTEMPTS', secrets);
            expect(passwordEmailsTo(directory, email).length, 'exactly three captures').toBe(sendCap);
            expect(sendOutcomeRows(orderIdOf(trackingNumber)), 'three SENT rows')
              .toEqual({ count: sendCap, states: ['SENT', 'SENT', 'SENT'] });
          });

          await test.step('the 429 came from the cap: a /track lookup (slot 5) still opens the Order', async () => {
            expect((await trackingApi(bound.http).lookup({ trackingNumber, password })).status(), 'the lookup opens').toBe(204);
          });

          await test.step('shared bucket: wrong-password sends reach 429, then the lookup is 429 too', async () => {
            const second = await placeBoundGuestOrder(playwright, seeded.lines, syntheticRecipient(),
              { email: syntheticCheckoutEmail() });
            opened.push(second);
            const statuses: number[] = [];
            for (let attempt = 0; attempt < 6; attempt += 1) {
              statuses.push((await sendPasswordEmail(second.http, second.token,
                { trackingNumber: second.trackingNumber, password })).status());
            }
            expect(statuses.slice(0, 5), 'five refused attempts').toEqual([401, 401, 401, 401, 401]);
            expect(statuses[5], 'the sixth attempt is limited').toBe(429);
            const lookup = await trackingApi(second.http).lookup({ trackingNumber: second.trackingNumber, password: second.password });
            await expectGuestEmailError(lookup, 429, 'TOO_MANY_ATTEMPTS', secrets);
            expect(sendOutcomeRows(orderIdOf(second.trackingNumber)).count, 'no outcome row on the second Order').toBe(0);
          });

          await test.step('ID conflict: a command id used on one Order is 409 on another', async () => {
            const firstEmail = syntheticCheckoutEmail();
            const first = await placeBoundGuestOrder(playwright, seeded.lines, syntheticRecipient(), { email: firstEmail });
            opened.push(first);
            const sibling = await placeBoundGuestOrder(playwright, seeded.lines, syntheticRecipient(),
              { email: syntheticCheckoutEmail(), http: first.http, token: first.token });
            const commandId = randomUUID();
            await expectSendResult(await sendPasswordEmail(first.http, first.token,
              { commandId, trackingNumber: first.trackingNumber, password: first.password }),
            { outcome: 'SENT', replayed: false, commandId });
            await expectGuestEmailError(await sendPasswordEmail(first.http, first.token,
              { commandId, trackingNumber: sibling.trackingNumber, password: sibling.password }), 409, 'ID_CONFLICT');
            expect(passwordEmailsTo(directory, firstEmail).length, 'one capture for the first Order').toBe(1);
            expect(sendOutcomeRows(orderIdOf(sibling.trackingNumber)).count, 'no outcome row on the sibling').toBe(0);
          });
        });
      } finally {
        await disposeAll([...opened, setting]);
      }
    });
});
