import { execFileSync } from 'node:child_process';
import { appendFileSync, mkdirSync, mkdtempSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { otherCode, recordPage } from './accountRecoverySupport';
import { createCategory, expect, getProduct, token, updateProduct } from './catalogSupport';
import { repriceProduct, seedCartProduct, test } from './cartSupport';
import {
  orderIdOf, placeAccountOrderThroughApi, placeGuestOrderThroughApi, secretForms, storedOrders, syntheticRecipient,
} from './checkoutSupport';
import {
  accessCookie, browserStoreText, bumpCredentialVersion, endTracking, expectAccessNotice, expectRefusedTrack,
  expectSameRefusal, expectTracked, expectTrackedView, guestPromptLink, guestTrackingCopy, guestTrackingRoutes,
  isCurrentRequest, lookupAttemptLimit, mainTrackingLinks, placeGuestOrderInBrowser, trackingApi, trackingResponseWhere,
  trackingUi, trackOrder, unknownTrackingNumber, expectEmptyValue, expectTextHolds,
} from './guestTrackingSupport';
import { expectHistoryResponse, historyUi, holdsAny, openOrdersFromAccount } from './orderHistorySupport';
import { syntheticMobile, urlScanText } from './profileSupport';
import { word } from './searchSupport';
import { completeLogLines, hasStatusLog } from './storefrontSupport';
import { register, registerThroughApi, syntheticCustomer } from './support';
import { apiLogPath, apiUrl } from './testApi';

// Only this evidence-producing demo skips; the T5–T7 specs run without an evidence folder.
test.skip(!process.env.MEDI_WISH_DEMO_DIR, 'Set MEDI_WISH_DEMO_DIR to record the Ticket 30 demonstration');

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
 * Ticket 30 T8 demonstration (E2E-30-30): plan section 1's demo steps 1–10 in the browser and API with synthetic
 * values. Each Order gets at most 5 lookups; the lockout uses its own Order C as the last API step. Writes `steps.txt`
 * per browser project under `MEDI_WISH_DEMO_DIR` with the revision and one PASS line per step in fixed phrases: never a
 * Tracking Number, password, mobile, address or Order id.
 */
test('E2E-30-30 the plan §1 demo script runs end to end', { tag: ['@t30', '@t30-T8'] },
  async ({ page, actors, api, playwright }, testInfo) => {
    test.setTimeout(600_000);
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
    const admin = await actors('admin');
    const category = await createCategory(admin, `Demo ${token()}`);
    const p = await seedCartProduct(admin, category.id, `${word()} demo`, '22.00');
    const q = await seedCartProduct(admin, category.id, `${word()} demo other`, '9.00');
    const mobile = syntheticMobile();
    const recorded = recordPage(page);
    const ui = trackingUi(page);
    const http = await playwright.request.newContext({ baseURL: apiUrl });

    try {
      // 1: A (browser checkout) and B (API) share one mobile; the guest Order placed view has no tracking link.
      const a = await placeGuestOrderInBrowser(page, category.id, p, syntheticRecipient({ mobile }));
      await expect(mainTrackingLinks(page)).toHaveCount(0);
      const b = await placeGuestOrderThroughApi(playwright, [{ productId: q.id, quantity: 2 }], syntheticRecipient({ mobile }));
      const [storedA] = storedOrders({ trackingNumbers: [a.trackingNumber] });
      const [storedB] = storedOrders({ trackingNumbers: [b.trackingNumber] });
      record(1, 'two guest orders placed with one mobile; no tracking link on the order placed view');

      // 2: the header link; A's Tracking Number with B's password is the generic failure.
      await ui.headerLink.click();
      await expect(page).toHaveURL(guestTrackingRoutes.formPage);
      await expectRefusedTrack(await trackOrder(page, a.trackingNumber, b.password), 401);
      await expect(ui.alertWith(guestTrackingCopy.mismatch)).toBeVisible();
      expect(await ui.trackingNumber.inputValue() === a.trackingNumber, 'the Tracking Number is kept').toBe(true);
      await expectEmptyValue(ui.password, 'the password is cleared');
      record(2, 'crossed pair shows the generic mismatch; tracking number kept, password cleared');

      // 3: A's pair opens A with its line, Delivery and Total; the disclosure opens.
      await expectTracked(await trackOrder(page, a.trackingNumber, a.password), storedA, a.placedAt);
      await expectTrackedView(page, storedA, a.placedAt);
      await ui.disclosureSummary.click();
      await expectTextHolds(ui.disclosure, storedA.addressLine, 'A\'s address');
      record(3, 'the right pair shows the order with its line, delivery and total; the disclosure opens');

      // 4: a reload keeps A; Track another order ends access; B's pair shows only B.
      const reread = trackingResponseWhere(page, isCurrentRequest);
      await page.reload();
      expect((await reread).status(), 'the reload read').toBe(200);
      await expectTrackedView(page, storedA, a.placedAt);
      await endTracking(page);
      await expectTracked(await trackOrder(page, b.trackingNumber, b.password), storedB, b.placedAt);
      await expectTrackedView(page, storedB, b.placedAt);
      expect((await ui.main.innerText()).includes(p.name), 'only B shows').toBe(false);
      record(4, 'reload keeps the order; track another order ends access; the other pair shows only its order');

      // 5: the Admin renames and reprices P; A's view is unchanged after a reload.
      await endTracking(page);
      await expectTracked(await trackOrder(page, a.trackingNumber, a.password), storedA, a.placedAt);
      await repriceProduct(admin, p.id, '40.00');
      await updateProduct(admin, await getProduct(admin, p.id), { name: `${p.name} renamed` });
      const after = trackingResponseWhere(page, isCurrentRequest);
      await page.reload();
      expect((await after).status(), 'the read after the catalog change').toBe(200);
      await expectTrackedView(page, storedA, a.placedAt);
      await expect(ui.main).not.toContainText(`${p.name} renamed`);
      record(5, 'catalog rename and reprice leave the tracked order unchanged');

      // 6: unknown, account-Order and wrong-password lookups are three identical 401s with no cookie; no CSRF is 403.
      const j = await registerThroughApi(api);
      const accountOrder = (await placeAccountOrderThroughApi(api, j, [{ productId: q.id, quantity: 1 }],
        syntheticRecipient())).order.trackingNumber;
      const demoApi = trackingApi(http);
      const refusals = [
        await demoApi.lookup({ trackingNumber: unknownTrackingNumber(), password: a.password }),
        await demoApi.lookup({ trackingNumber: accountOrder, password: a.password }),
        await demoApi.lookup({ trackingNumber: a.trackingNumber, password: otherCode(a.password) }),
      ];
      await expectSameRefusal(refusals, { status: 401, code: 'AUTHENTICATION_FAILED' },
        [a.trackingNumber, accountOrder, ...secretForms(a.password)]);
      await expectSameRefusal([await demoApi.lookup({ trackingNumber: a.trackingNumber, password: a.password },
        { csrf: false })], { status: 403, code: 'ACCESS_DENIED' }, [a.trackingNumber]);
      record(6, 'unknown, account order and wrong password give three identical 401s without a cookie; no csrf is 403');

      // 7: a version bump on A; the reload shows the notice in place; A's pair opens A again.
      bumpCredentialVersion(a.trackingNumber);
      const stale = trackingResponseWhere(page, isCurrentRequest);
      await page.reload();
      expect((await stale).status(), 'the stale read').toBe(401);
      await expectAccessNotice(page);
      await expectTracked(await trackOrder(page, a.trackingNumber, a.password), storedA, a.placedAt);
      await expectTrackedView(page, storedA, a.placedAt);
      record(7, 'a credential version bump shows the notice in place; the pair opens the order again');

      // 8: K registers with the same mobile: My orders is empty with the guest prompt.
      const k = { ...syntheticCustomer(), mobile };
      await register(page, k);
      const listed = await expectHistoryResponse(await openOrdersFromAccount(page), { page: 0 });
      expect(listed.totalItems, 'K has no Orders').toBe(0);
      await expect(historyUi(page).empty).toBeVisible();
      await expect(guestPromptLink(page)).toHaveAttribute('href', guestTrackingRoutes.formPage);
      record(8, 'a later account with the same mobile has no orders and the guest prompt');

      // 9: Order C: the attempt after the limit is 429 even with the right pair.
      const c = await placeGuestOrderThroughApi(playwright, [{ productId: q.id, quantity: 1 }], syntheticRecipient());
      const limitApi = trackingApi(http);
      for (let attempt = 0; attempt < lookupAttemptLimit; attempt += 1) {
        expect((await limitApi.lookup({ trackingNumber: c.trackingNumber, password: otherCode(c.password) })).status(),
          `wrong attempt ${attempt + 1}`).toBe(401);
      }
      const limited = await limitApi.lookup({ trackingNumber: c.trackingNumber, password: c.password });
      await expectSameRefusal([limited], { status: 429, code: 'TOO_MANY_ATTEMPTS' },
        [c.trackingNumber, ...secretForms(c.password)]);
      const limitedId = limited.headers()['x-request-id'] ?? '';
      record(9, 'the sixth lookup is 429 even with the right pair');

      // 10: nothing private in URLs, browser stores or the API log; the access cookie is HttpOnly, Strict, session-only.
      await page.goto(guestTrackingRoutes.orderPage);
      const cookie = await accessCookie(page.context());
      expect(cookie !== null && cookie.httpOnly && cookie.sameSite === 'Strict' && cookie.expires === -1,
        'the access cookie is HttpOnly, Strict and session-only').toBe(true);
      const credentials = [a.trackingNumber, b.trackingNumber, c.trackingNumber, ...[a, b, c].flatMap((o) => secretForms(o.password))];
      await recorded.settled();
      expect(recorded.urls.some((url) => holdsAny(urlScanText(url), credentials)), 'no URL holds a credential').toBe(false);
      expect(holdsAny(await browserStoreText(page), credentials), 'no browser store holds a credential').toBe(false);
      let slice = '';
      await expect.poll(() => {
        const log = readFileSync(apiLogPath);
        slice = completeLogLines(log.subarray(logOffset).toString('utf8'));
        return hasStatusLog(slice, limitedId, 429);
      }, { message: 'the API log has the limited lookup\'s status line', timeout: 15_000 }).toBe(true);
      const ids = [a, b, c].map((order) => orderIdOf(order.trackingNumber));
      expect(holdsAny(slice, [...credentials, cookie!.value, ...ids]), 'the API log holds no credential, cookie or id').toBe(false);
      record(10, 'urls, browser stores and the api log hold no tracking number, password, cookie value or order id');
    } finally {
      await http.dispose();
    }
  });
