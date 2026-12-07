import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { appendFileSync, mkdirSync, mkdtempSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { AddressApi, addressEdit, syntheticAddress } from './addressSupport';
import { createCategory, expect, getProduct, token, updateProduct } from './catalogSupport';
import {
  accountCartApi, cartApi, loadWithAccountCart, repriceProduct, seedCartProduct, signInWithCart, signOutOfAccount, test,
} from './cartSupport';
import {
  checkoutPath, checkoutTotal, checkoutUi, expectCheckoutError, expectPlacementResponse, fillRecipient, orderIdOf,
  placeAccountOrderThroughApi, placeGuestOrderThroughApi, placementResponseWhere, ready, seedDiscountedProduct,
  storedOrders, syntheticRecipient,
} from './checkoutSupport';
import { allDiscounts, discountApi } from './discountSupport';
import {
  detailResponseWhere, detailUi, expectHistoryResponse, expectSame, expectSameNotFound, historyApi, historyPageSize,
  historyResponseWhere, historyUi, holdsAny, openOrdersFromAccount, orderHistoryCopy,
  rawAccountPlacement, seedAccountOrders,
} from './orderHistorySupport';
import { ProfileApi, setAccountState } from './profileSupport';
import { word } from './searchSupport';
import { completeLogLines, hasStatusLog } from './storefrontSupport';
import { register, registerThroughApi, syntheticCustomer } from './support';
import { apiLogPath, grantRole } from './testApi';

// Only this evidence-producing demo skips; the T5–T7 specs run without an evidence folder.
test.skip(!process.env.MEDI_WISH_DEMO_DIR, 'Set MEDI_WISH_DEMO_DIR to record the Ticket 33 demonstration');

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
 * Ticket 33 T8 demonstration (E2E-33-30): plan section 1's demo steps 1–10 in the browser and API with synthetic
 * values. Writes `steps.txt` per browser project under `MEDI_WISH_DEMO_DIR` with the revision and one PASS line per step
 * in fixed phrases: never a Tracking Number, Order id, password, mobile or address.
 */
test('E2E-33-30 the plan §1 demo script runs end to end', { tag: ['@t33', '@t33-T8'] },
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
    const { product: a, discountId } = await seedDiscountedProduct(admin, category.id, `${word()} demo`);
    const b = await seedCartProduct(admin, category.id, `${word()} demo strips`, '135.00');
    const ui = checkoutUi(page);
    const history = historyUi(page);
    const details = detailUi(page);
    // K's mobile is the demo mobile M that G1 also uses.
    const k = syntheticCustomer();
    const recipients: string[] = [];

    // 1: a guest places G1 with mobile M.
    const g1 = (await placeGuestOrderThroughApi(playwright, [{ productId: b.id, quantity: 1 }],
      syntheticRecipient({ mobile: k.mobile }))).trackingNumber;
    record(1, 'guest order placed with the demo mobile');

    // 2: K registers with M and places K1 (saved address) and K2 (typed address) through /checkout.
    await register(page, k);
    const book = AddressApi.forUser(api, k);
    const s = syntheticAddress({ isDefault: true });
    expect((await book.create(s)).status(), 'the saved address').toBe(201);
    recipients.push(s.recipientName, s.mobile, s.addressLine);
    const placeInBrowser = async (lines: { productId: string; quantity: number }[], typed: boolean) => {
      await accountCartApi(api, k).seed(lines);
      await loadWithAccountCart(page, () => page.goto(checkoutPath));
      await ready(ui, { account: true });
      if (typed) {
        await ui.newAddress.check();
        const recipient = syntheticRecipient();
        recipients.push(recipient.recipientName, recipient.mobile, recipient.addressLine);
        await fillRecipient(ui, recipient);
      }
      const answered = placementResponseWhere(page);
      await ui.placeOrder.click();
      const placed = await expectPlacementResponse(await answered, { status: 201, guest: false });
      await expect(ui.placedHeading).toBeVisible();
      return placed.order;
    };
    const k1Order = await placeInBrowser([{ productId: a.id, quantity: 2 }], false);
    const k1 = k1Order.trackingNumber;
    const k2 = (await placeInBrowser([{ productId: b.id, quantity: 1 }], true)).trackingNumber;
    record(2, 'account with the demo mobile placed two orders, saved and typed address');

    // 3: My orders shows K2, K1 only; K1's details and disclosure.
    const listed = await expectHistoryResponse(await openOrdersFromAccount(page), { page: 0 });
    expect(listed.items.map((item) => item.trackingNumber), 'K2 then K1 only').toEqual([k2, k1]);
    await expect.poll(() => history.trackingNumbers()).toEqual([k2, k1]);
    const k1Id = listed.items[1].id;
    const opened = detailResponseWhere(page);
    await history.rowLink(k1).click();
    expect((await opened).status(), 'K1 details').toBe(200);
    await expect(details.trackingHeading(k1)).toBeVisible();
    const k1Text = await details.main.innerText();
    const openDelivery = async () => {
      await details.disclosureSummary.click();
      await expect(details.disclosure).toContainText(`${s.recipientName} · ${s.mobile}`);
      await expect(details.disclosure).toContainText(`${s.addressLine}, ${s.city}`);
    };
    await openDelivery();
    await expect(details.disclosure).toContainText(orderHistoryCopy.placedEvent);
    record(3, 'my orders lists the two account orders newest first without the guest order; details and disclosure shown');

    // 4: catalog, Discount and saved-address changes leave K1 unchanged.
    await repriceProduct(admin, a.id, '50.00', '60.00');
    await updateProduct(admin, await getProduct(admin, a.id), { name: `${a.name} renamed` });
    const discount = (await allDiscounts(admin, 'ACTIVE')).find((item) => item.id === discountId);
    expect(discount, 'the Discount is active').toBeDefined();
    await discountApi(admin).end(discount!);
    const saved = (await book.book()).items.find((item) => item.id === s.id)!;
    expect((await book.update(s.id, addressEdit(saved, { addressLine: `Edited ${word()}, Road 3` }))).status()).toBe(200);
    const reread = detailResponseWhere(page);
    await page.reload();
    expect((await reread).status(), 'K1 details after the changes').toBe(200);
    await expect(details.trackingHeading(k1)).toBeVisible();
    expect(await details.main.innerText() === k1Text, 'K1 is unchanged').toBe(true);
    // A closed disclosure is not in innerText, so the delivery snapshot is checked once opened.
    await openDelivery();
    record(4, 'order details unchanged after reprice, rename, discount end and saved-address edit');

    // 5: four identical 404s for L's id, G1's id, a random UUID and not-a-uuid.
    const l = await registerThroughApi(api);
    const [l1] = await seedAccountOrders(api, l, 1, b);
    const l1Id = (await expectHistoryResponse(await historyApi(ProfileApi.forUser(api, l)).list(), { page: 0 })).items[0].id;
    const g1Id = orderIdOf(g1);
    const kAuth = ProfileApi.forUser(api, k);
    const kHistory = historyApi(kAuth);
    await expectSameNotFound([await kHistory.detail(l1Id), await kHistory.detail(g1Id), await kHistory.detail(randomUUID()),
      await kHistory.detail('not-a-uuid')], [l1, g1, l1Id, g1Id]);
    record(5, 'four identical not-found answers for another account, a guest, an unknown and a malformed id');

    // 6: K's email change leaves the history unchanged.
    const before = await (await kHistory.list()).text();
    await kAuth.save({ email: `${randomUUID().slice(0, 8)}@example.test` });
    expectSame(JSON.parse(await (await kHistory.list()).text()), JSON.parse(before), 'the API history is unchanged');
    await signInWithCart(page, k);
    await expectHistoryResponse(await openOrdersFromAccount(page), { page: 0 });
    await expect.poll(() => history.trackingNumbers()).toEqual([k2, k1]);
    record(6, 'email change leaves the history unchanged');

    // 7: 21 more Orders page as 20 and 3; page 99 is empty.
    await seedAccountOrders(api, k, 21, b);
    const listedAgain = historyResponseWhere(page);
    await page.reload();
    const first = await expectHistoryResponse(await listedAgain, { page: 0 });
    expect(first.totalItems, '23 Orders').toBe(23);
    await expect(history.rows).toHaveCount(historyPageSize);
    const nextPage = historyResponseWhere(page);
    await history.next.click();
    await expectHistoryResponse(await nextPage, { page: 1 });
    await expect(history.rows).toHaveCount(3);
    await expect(history.pageStatus).toHaveText(orderHistoryCopy.pageStatus(2, 2));
    const past = await expectHistoryResponse(await kHistory.list('?page=99'), { page: 99 });
    expect(past.items, 'page 99 is empty').toEqual([]);
    record(7, 'twenty-three orders page as twenty and three; a page past the end is empty');

    // 8: a closing account still reads its history; checkout refuses with 409.
    const lines = [{ productId: b.id, quantity: 1 }];
    await accountCartApi(api, k).seed(lines);
    const quote = await cartApi(api).quote(lines);
    setAccountState(k.username, 'CLOSURE_REQUESTED');
    try {
      expect((await kHistory.list()).status(), 'the closing account lists').toBe(200);
      expect((await kHistory.detail(k1Id)).status(), 'the closing account reads K1').toBe(200);
      const closing = historyResponseWhere(page);
      await page.reload();
      await expectHistoryResponse(await closing, { page: 0 });
      await expect(history.rows).toHaveCount(historyPageSize);
      await expectCheckoutError(await rawAccountPlacement(api, kAuth, lines, syntheticRecipient(),
        checkoutTotal(quote.summary.items)), 409, 'ACCOUNT_CLOSING');
    }
    finally {
      setAccountState(k.username, 'ACTIVE');
    }
    record(8, 'closing account reads history and details; checkout refused with account closing');

    // 9: a Moderator who placed an Order sees only it.
    const moderator = await registerThroughApi(api);
    grantRole(moderator.username, 'MODERATOR');
    const own = (await placeAccountOrderThroughApi(api, moderator, lines, syntheticRecipient())).order.trackingNumber;
    const staffList = await expectHistoryResponse(await historyApi(ProfileApi.forUser(api, moderator)).list(), { page: 0 });
    expect(staffList.items.map((item) => item.trackingNumber), 'the Moderator sees only their Order').toEqual([own]);
    record(9, 'a moderator sees only their own order');

    // 10: the API log holds no Order id, Tracking Number, name, address or mobile.
    const signedOut = page.waitForResponse((answer) => new URL(answer.url()).pathname === '/api/auth/logout');
    await signOutOfAccount(page);
    const signOutId = (await signedOut).headers()['x-request-id'] ?? '';
    expect(signOutId, 'the sign-out carried an X-Request-ID').not.toBe('');
    let slice = '';
    await expect.poll(() => {
      const log = readFileSync(apiLogPath);
      slice = completeLogLines(log.subarray(logOffset).toString('utf8'));
      return hasStatusLog(log.toString('utf8'), signOutId, 204);
    }, { message: 'the API log has the sign-out\'s correlated status line', timeout: 10_000 }).toBe(true);
    expect(hasStatusLog(slice, signOutId, 204), 'positive control: the slice holds the sign-out status line').toBe(true);
    const orders = storedOrders({ customer: k.username });
    const values = [g1, l1, own, g1Id, l1Id, ...listed.items.map((item) => item.id), ...first.items.map((item) => item.id),
      ...recipients,
      ...orders.flatMap((order) => [order.trackingNumber, order.recipientName, order.mobile, order.addressLine])];
    expect(holdsAny(slice, values), 'the log holds no Order value').toBe(false);
    record(10, 'api log holds no order id, tracking number, name, address or mobile');
  });
