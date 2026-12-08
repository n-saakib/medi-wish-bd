import { execFileSync } from 'node:child_process';
import { appendFileSync, mkdirSync, mkdtempSync } from 'node:fs';
import path from 'node:path';
import { ApiSession, apiCustomer } from './apiSession';
import { expect } from './catalogSupport';
import { test } from './cartSupport';
import {
  expectGuestPage, formatMobile, guestOrderRoutes, guestOrdersApi, guestOrdersLink, guestOrdersUi, placeAccountOrder,
  placeGuestOrder, seedGuestOrdersProduct,
} from './guestOrdersSupport';
import { syntheticMobile } from './profileSupport';
import { expectStaffError, staffDetailUi, staffOrderRoutes } from './staffOrdersSupport';
import { signIn, signedInModerator } from './support';

// Only this evidence-producing demo skips; the T5–T7 specs run without an evidence folder.
test.skip(!process.env.MEDI_WISH_DEMO_DIR, 'Set MEDI_WISH_DEMO_DIR to record the Ticket 44 demonstration');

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
 * Ticket 44 T8 demonstration (E2E-44-30): the plan's demo steps in the browser and API with synthetic values. Writes
 * `steps.txt` per browser project under `MEDI_WISH_DEMO_DIR` with the revision and one PASS line per step in fixed
 * phrases: never a Tracking Number, Order id, password, mobile or address.
 */
test('E2E-44-30 the guest Order lookup demo runs end to end', { tag: ['@t44', '@t44-T8'] },
  async ({ page, actors, api, playwright, browser }, testInfo) => {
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

    const admin = await actors('admin');
    const p = await seedGuestOrdersProduct(admin);
    const mobile = syntheticMobile();
    const customer = await apiCustomer(api);
    const ui = guestOrdersUi(page);
    const detail = staffDetailUi(page);
    try {
      // 1: two guest Orders and one account Order share a checkout mobile.
      const g1 = (await placeGuestOrder(playwright, p, mobile)).trackingNumber;
      const g2 = (await placeGuestOrder(playwright, p, mobile)).trackingNumber;
      const a = await placeAccountOrder(api, customer.user, p, mobile);
      record(1, 'two guest orders and one account order placed under the same checkout mobile');

      // 2: M follows Guest orders from /staff; the unfiltered page shows the notes.
      const m = await signedInModerator(page);
      const mSession = await ApiSession.signIn(m);
      try {
        await expect(guestOrdersLink(page)).toBeVisible();
        await ui.load(() => guestOrdersLink(page).click());
        await expect(page).toHaveURL(guestOrderRoutes.page);
        await expect(ui.notProof).toBeVisible();
        await expect(ui.noAccountOrders).toBeVisible();
        record(2, 'moderator opens the guest orders page from staff home with both notes shown');

        // 3: filter by the mobile in a formatted form; only the guest Orders, newest first.
        const byMobile = await ui.filterBy({ mobile: formatMobile(mobile) });
        expect(byMobile.items.map((item) => item.trackingNumber), 'newest first, guest Orders only').toEqual([g2, g1]);
        await expect(ui.rowLink(a)).toHaveCount(0);
        expectGuestPage(await (await guestOrdersApi(mSession).search({ mobile })).json(), { page: 0, mobile });
        record(3, 'mobile filter lists only the guest orders newest first and omits the account order');

        // 4: filter by one Tracking Number, then both filters together.
        const byTracking = await ui.filterBy({ trackingNumber: g1.toLowerCase() });
        expect(byTracking.items.map((item) => item.trackingNumber), 'the one Order').toEqual([g1]);
        const both = await ui.filterBy({ mobile, trackingNumber: g2 });
        expect(both.items.map((item) => item.trackingNumber), 'both filters narrow').toEqual([g2]);
        record(4, 'tracking number filter and combined filters narrow the list');

        // 5: an account Order's Tracking Number finds nothing.
        const accountOnly = await ui.filterBy({ trackingNumber: a });
        expect(accountOnly.items, 'account orders are never listed').toEqual([]);
        await expect(ui.empty).toBeVisible();
        record(5, 'account order tracking number finds no guest order');

        // 6: invalid input stops in the browser; Clear returns the unfiltered list.
        await ui.mobile.fill('0171');
        await ui.filter.click();
        await expect(ui.mobileError).toBeVisible();
        await ui.mobile.fill('');
        await ui.load(() => ui.clear.click());
        await expect(ui.mobile).toHaveValue('');
        record(6, 'invalid mobile refused inline and clear returns the unfiltered list');

        // 7: the row opens the staff Order detail.
        await ui.filterBy({ mobile });
        await ui.rowLink(g1).click();
        await expect(page).toHaveURL(new RegExp(`^.*${staffOrderRoutes.detailPage('[0-9a-f-]{36}').replace(/\//g, '\\/')}$`));
        await expect(detail.trackingHeading(g1)).toBeVisible();
        record(7, 'row link opens the staff order detail');

        // 8: a Customer is refused and a caller without a token is turned away.
        await expectStaffError(await guestOrdersApi(customer.session).search({ mobile }), 403, 'ACCESS_DENIED');
        await expectStaffError(await api.post(guestOrderRoutes.search, { data: { mobile } }), 401, 'AUTHENTICATION_REQUIRED');
        const customerPage = await (await browser.newContext()).newPage();
        try {
          await signIn(customerPage, customer.user.username, customer.user.password);
          await expect(customerPage).toHaveURL('/account');
          await customerPage.goto(guestOrderRoutes.page);
          await expect(customerPage, 'a Customer is sent to the account page').toHaveURL('/account');
        } finally {
          await customerPage.context().close();
        }
        record(8, 'customer turned away in the browser, refused with forbidden and anonymous caller refused as unauthenticated');
      } finally {
        await mSession.dispose();
      }
    } finally {
      await customer.session.dispose();
    }
  });
