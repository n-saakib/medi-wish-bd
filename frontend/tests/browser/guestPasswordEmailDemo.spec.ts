import { execFileSync } from 'node:child_process';
import { appendFileSync, mkdirSync, mkdtempSync } from 'node:fs';
import path from 'node:path';
import type { Page } from '@playwright/test';
import { expect } from './catalogSupport';
import { checkoutUi, syntheticRecipient } from './checkoutSupport';
import {
  adminOnlyPattern, captureDirectory, expectOptionsOff, expectPasswordEmail, expectSendResult, expectSettingAnswer, guestEmailRoutes,
  guestEmailSettingsUi, openGuestCheckoutAfterOptions, passwordEmailsTo, passwordEmailUi, pressSend, seedGuestEmailProduct,
  settingAdmin, syntheticCheckoutEmail, test, withGuestEmailOption,
} from './guestPasswordEmailSupport';
import { expectTracked, guestTrackingRoutes, placeGuestOrderInBrowser, trackOrder } from './guestTrackingSupport';
import { awaitDeliveryState } from './notificationStatus';
import { signInFor, storedOrderOf } from './staffOrdersSupport';
import { signedInAdmin, signedInModerator } from './support';
import { apiUrl, frontendUrl } from './testApi';

// Only this evidence-producing demo skips; the T5–T7 specs run without an evidence folder.
test.skip(!process.env.MEDI_WISH_DEMO_DIR, 'Set MEDI_WISH_DEMO_DIR to record the Ticket 32 demonstration');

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

/** Ticks or clears the option on the open settings page and saves it; the answer must echo `enabled`. */
async function saveOption(page: Page, enabled: boolean): Promise<void> {
  const ui = guestEmailSettingsUi(page);
  await ui.checkbox.setChecked(enabled);
  const written = page.waitForResponse((response) => response.request().method() === 'PUT'
    && response.url() === `${apiUrl}${guestEmailRoutes.setting}`);
  await ui.save.click();
  expect(await expectSettingAnswer(await written), 'the saved value').toBe(enabled);
  await expect(ui.saved).toBeVisible();
}

/**
 * Ticket 32 T8 demonstration (E2E-32-30): the plan's demo in the browser and API with synthetic values. Writes
 * `steps.txt` per browser project under `MEDI_WISH_DEMO_DIR` with the revision and one PASS line per step in fixed
 * phrases: never a Tracking Number, mobile, email or password. Every option change runs inside `withGuestEmailOption`.
 */
test('E2E-32-30 the guest password email demo runs end to end', { tag: ['@t32', '@t32-T8'] },
  async ({ page, actors, browser, playwright }, testInfo) => {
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
    const seeded = await seedGuestEmailProduct(admin);
    const setting = await settingAdmin(playwright);
    const guestContext = await browser.newContext({ baseURL: frontendUrl });
    const moderatorContext = await browser.newContext({ baseURL: frontendUrl });
    try {
      await withGuestEmailOption(setting.session, false, async () => {
        // 1: the Admin turns the option on from Store settings.
        await signedInAdmin(page);
        await guestEmailSettingsUi(page).staffHomeLink.click();
        await expect(guestEmailSettingsUi(page).heading).toBeVisible();
        await saveOption(page, true);
        record(1, 'admin turns the guest password email option on from store settings');

        // 2: a guest places an Order with an email and emails the password.
        const guest = await guestContext.newPage();
        const email = syntheticCheckoutEmail();
        const placed = await placeGuestOrderInBrowser(guest, seeded.categoryId, seeded.product, syntheticRecipient({ email }));
        await expectSendResult(await pressSend(guest), { outcome: 'SENT', replayed: false }, [placed.password, email]);
        await expect(passwordEmailUi(guest).sent).toBeVisible();
        record(2, 'guest places an order with an email and the email it to me action reports sent');

        // 3: the capture shows one email to the checkout address.
        const files = passwordEmailsTo(captureDirectory(), email);
        expect(files.length, 'one email to the checkout address').toBe(1);
        expectPasswordEmail(files[0], { recipient: email, password: placed.password, trackingNumber: placed.trackingNumber });
        record(3, 'the capture holds exactly one email to the checkout address with the password and tracking number');

        // 4: the guest tracks with the same password.
        await guest.goto(guestTrackingRoutes.formPage);
        await expectTracked(await trackOrder(guest, placed.trackingNumber, placed.password),
          storedOrderOf(placed.trackingNumber), placed.placedAt);
        record(4, 'the same password still opens the order on track');

        // 5: the Admin turns the option off; a new guest Order has no field or action, and its SMS is still sent.
        await page.reload();
        await saveOption(page, false);
        await expectOptionsOff(await openGuestCheckoutAfterOptions(guest, seeded));
        await expect(checkoutUi(guest).email).toHaveCount(0);
        const second = await placeGuestOrderInBrowser(guest, seeded.categoryId, seeded.product, syntheticRecipient());
        await expect(passwordEmailUi(guest).action).toHaveCount(0);
        await awaitDeliveryState(signInFor(admin.user), second.trackingNumber, 'SMS', 'SENT', 30_000);
        record(5, 'with the option off a new guest order shows no email field or action and its sms is still sent');

        // 6: a Moderator cannot open the settings page.
        const moderator = await moderatorContext.newPage();
        await signedInModerator(moderator);
        await expect(guestEmailSettingsUi(moderator).staffHomeLink).toHaveCount(0);
        await moderator.goto(guestEmailRoutes.settingsPage);
        await expect(guestEmailSettingsUi(moderator).alerts.filter({ hasText: adminOnlyPattern })).toBeVisible();
        await expect(guestEmailSettingsUi(moderator).checkbox).toHaveCount(0);
        record(6, 'a moderator has no store settings link and is refused on the settings page');
      });
    } finally {
      await moderatorContext.close();
      await guestContext.close();
      await setting.session.dispose();
      await setting.http.dispose();
    }
  });
