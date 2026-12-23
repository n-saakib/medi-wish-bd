import { randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { expect, test, type Locator, type Page } from '@playwright/test';
import {
  awayFromDhakaMidnight, copy, dhakaDate, encodedForms, expectKeyboardOrder, expectLayout, openProfile,
  recordProfileCalls, registerByApi, storedProfile, syntheticFullName, syntheticMobile, type ProfileCall, urlScanText,
} from './profileSupport';
import { register, signIn, syntheticCustomer } from './support';
import { apiLogPath } from './testApi';

/** Ticket 11 browser acceptance tests: the real frontend build against the real test API. Synthetic data only. */
const t5 = { tag: ['@t11', '@t11-T5'] };

const hex = () => randomBytes(3).toString('hex');

/** The page's controls, named exactly as plan §4.6 and §10 fix them. */
function profilePage(page: Page) {
  const main = page.getByRole('main');
  return {
    main,
    fullName: page.getByLabel('Full name'),
    email: page.getByRole('textbox', { name: 'Email' }),
    mobile: page.getByRole('textbox', { name: 'Mobile', exact: true }),
    currentPassword: page.getByLabel('Current password', { exact: true }),
    dateOfBirth: page.getByLabel('Date of birth'),
    save: page.getByRole('button', { name: 'Save changes', exact: true }),
    saved: page.getByRole('status').filter({ hasText: copy.profileSaved }),
  };
}

function only(calls: ProfileCall[], method: string): ProfileCall[] {
  return calls.filter((call) => call.method === method);
}

/** Asserts a field error: the message is shown, and the input is marked invalid and described by it. */
async function expectFieldError(input: Locator, message: string): Promise<void> {
  await expect(input).toHaveAttribute('aria-invalid', 'true');
  await expect(input).toHaveAccessibleDescription(message);
}

test('E2E-11-33 a Customer edits the profile, changes the mobile with the password and signs in again; values stay out of log, console, storage, URLs and history', {
  tag: ['@t11', '@t11-T5', '@smoke'],
}, async ({ page }) => {
  await awayFromDhakaMidnight(page);
  // Another User, whose mobile the Customer tries to take.
  const other = await registerByApi(page.request);
  const customer = syntheticCustomer();
  const fullName = syntheticFullName();
  const typedName = `  ${fullName.replaceAll(' ', '   ')} `;
  const typedEmail = `Demo.${hex()}@Example.test`;
  const savedEmail = typedEmail.toLowerCase();
  const dateOfBirth = '1987-03-14';
  const newMobile = syntheticMobile();
  const calls = recordProfileCalls(page);
  const urls: string[] = [];
  const consoleText: string[] = [];
  const storage: string[] = [];
  page.on('request', (request) => urls.push(request.url()));
  page.on('framenavigated', (frame) => urls.push(frame.url()));
  page.on('console', (message) => consoleText.push(message.text()));
  const snapshotStorage = async () => {
    storage.push(await page.evaluate(() => JSON.stringify({
      local: { ...localStorage }, session: { ...sessionStorage }, history: history.state, location: location.href,
    })));
  };
  const ui = profilePage(page);

  await test.step('registration (Ticket 02) lands on /account, whose Edit profile link opens /account/profile', async () => {
    await register(page, customer);
    await page.getByRole('link', { name: 'Edit profile', exact: true }).click();
    await expect(page).toHaveURL('/account/profile');
    await expect(page.getByRole('heading', { level: 1, name: 'Profile' })).toBeVisible();
  });

  await test.step('the page shows the registered values; the username is text, not a field; no status chips', async () => {
    await expect(ui.main.getByText(customer.username, { exact: true })).toBeVisible();
    await expect(page.getByRole('textbox', { name: 'Username' })).toHaveCount(0);
    await expect(ui.mobile).toHaveValue(customer.mobile);
    await expect(ui.mobile).toHaveAttribute('type', 'tel');
    for (const text of ['Verified', 'Not verified']) await expect(ui.main.getByText(text, { exact: true })).toHaveCount(0);
    for (const name of ['Change', 'Verify', 'Cancel change']) {
      await expect(page.getByRole('button', { name, exact: true })).toHaveCount(0);
    }
    await expect(ui.fullName).toHaveValue('');
    await expect(ui.email).toHaveValue(customer.email);
    await expect(ui.dateOfBirth).toHaveValue('');
    await expect(ui.currentPassword).toHaveCount(0);
    await expect(ui.save).toBeDisabled();
  });

  await test.step('E2E-11-47 a future date of birth is refused and nothing is sent', async () => {
    await ui.dateOfBirth.fill(dhakaDate(1));
    await ui.save.click();
    await expectFieldError(ui.dateOfBirth, copy.dateOfBirthInvalid);
    expect(only(calls, 'PUT')).toEqual([]);
  });

  await test.step('Save changes stores the normalized values and announces "Profile saved."', async () => {
    await ui.fullName.fill(typedName);
    await ui.email.fill(typedEmail);
    await expect(ui.currentPassword).toBeVisible();
    await ui.currentPassword.fill(customer.password);
    await snapshotStorage();
    await ui.dateOfBirth.fill(dateOfBirth);
    await snapshotStorage();
    await expect(ui.save).toBeEnabled();
    await ui.save.click();
    await expect(ui.saved).toBeFocused();
    await expect(ui.fullName).toHaveValue(fullName);
    await expect(ui.email).toHaveValue(savedEmail);
    await expect(ui.dateOfBirth).toHaveValue(dateOfBirth);
    await expect(ui.save).toBeDisabled();
    await expect(ui.currentPassword).toHaveCount(0);
    await snapshotStorage();

    const puts = only(calls, 'PUT');
    expect(puts.map(({ status }) => status)).toEqual([200]);
    const sent = JSON.parse(puts[0].body ?? '{}') as Record<string, unknown>;
    expect(Object.keys(sent).sort()).toEqual(['currentPassword', 'dateOfBirth', 'email', 'fullName', 'mobile', 'version']);
    expect(sent).toMatchObject({ currentPassword: customer.password, mobile: customer.mobile, version: 0 });
  });

  await test.step('a reload shows the persisted values', async () => {
    await page.reload();
    await expect(ui.fullName).toHaveValue(fullName);
    await expect(ui.email).toHaveValue(savedEmail);
    await expect(ui.dateOfBirth).toHaveValue(dateOfBirth);
    await expect(page.getByText(copy.profileSaved)).toHaveCount(0);
    expect(storedProfile(customer.username)).toMatchObject({
      fullName, email: savedEmail, dateOfBirth, profileVersion: 1,
    });
  });

  await test.step('a new mobile asks for the current password; a taken one is refused and a free one is saved at once', async () => {
    await ui.mobile.fill(other.mobile);
    await expect(ui.currentPassword).toBeVisible();
    await ui.currentPassword.fill(customer.password);
    await snapshotStorage();
    await ui.save.click();
    await expect(page.getByRole('alert').filter({ hasText: copy.duplicateUser })).toBeVisible();
    await ui.mobile.fill(newMobile);
    await ui.currentPassword.fill(customer.password);
    await snapshotStorage();
    await ui.save.click();
    await expect(ui.saved).toBeFocused();
    await expect(ui.mobile).toHaveValue(newMobile);
    await expect(ui.currentPassword).toHaveCount(0);

    const puts = only(calls, 'PUT');
    expect(puts.map(({ status }) => status)).toEqual([200, 409, 200]);
    const sent = JSON.parse(puts[2].body ?? '{}') as Record<string, unknown>;
    expect(sent).toMatchObject({ mobile: newMobile, currentPassword: customer.password, version: 1 });
    expect(storedProfile(customer.username)).toMatchObject({ mobile: newMobile, profileVersion: 2 });
    await page.reload();
    await expect(ui.mobile).toHaveValue(newMobile);
    await expect(ui.fullName).toHaveValue(fullName);
    await snapshotStorage();
  });

  await test.step('/account shows the new email and mobile, and the new email signs in (Ticket 03)', async () => {
    await page.goto('/account');
    await expect(page.getByText(savedEmail, { exact: true })).toBeVisible();
    await expect(page.getByText(newMobile, { exact: true })).toBeVisible();
    await page.getByRole('button', { name: 'Sign out', exact: true }).click();
    await expect(page).toHaveURL('/');
    await signIn(page, typedEmail, customer.password);
    await expect(page).toHaveURL('/account');
    await expect(page.getByText(newMobile, { exact: true })).toBeVisible();
    await snapshotStorage();
  });

  await test.step('E2E-11-46 the values stay out of the log, console, storage, URLs and history', async () => {
    const tracked = [fullName, typedEmail, savedEmail, dateOfBirth, customer.mobile, newMobile, other.mobile,
      customer.email, customer.password];
    const apiLog = readFileSync(apiLogPath, 'utf8');
    // Response-status events prove the scan read the request log, not an empty file.
    expect(apiLog).toContain('"message":"HTTP response status=');
    const surfaces = {
      'backend log': apiLog,
      console: consoleText.join('\n'),
      // Each URL also as decoded text, so an encoded value cannot hide in a path, query or fragment.
      'URLs and history': urls.map(urlScanText).join('\n'),
      'storage and history state': storage.join('\n'),
    };
    // Each value as typed, percent-encoded and form-encoded (`+` for a space).
    const forms = tracked.flatMap(encodedForms);
    for (const [surface, text] of Object.entries(surfaces)) {
      expect(forms.filter((value) => text.includes(value)).length, `profile values found in the ${surface}`).toBe(0);
    }
  });
});

test('E2E-11-41 an invalid date, a missing or wrong password and a taken mobile are each refused on the form and save nothing', {
  tag: ['@chrome-only', ...t5.tag],
}, async ({ page }) => {
  await awayFromDhakaMidnight(page);
  const other = await registerByApi(page.request);
  const customer = await registerByApi(page.request);
  const calls = recordProfileCalls(page);
  const ui = profilePage(page);
  await openProfile(page, customer);
  const newMobile = syntheticMobile();

  await test.step('E2E-11-37 a date of birth of tomorrow is refused under the field and nothing is sent', async () => {
    await ui.dateOfBirth.fill(dhakaDate(1));
    await ui.save.click();
    await expectFieldError(ui.dateOfBirth, copy.dateOfBirthInvalid);
    await expect(ui.dateOfBirth).toBeFocused();
    expect(only(calls, 'PUT')).toEqual([]);
    await ui.dateOfBirth.fill('');
  });

  await test.step('the Current password field appears only while the mobile differs from the saved one', async () => {
    await expect(ui.currentPassword).toHaveCount(0);
    await ui.mobile.fill(newMobile);
    await expect(ui.currentPassword).toBeVisible();
    await ui.mobile.fill(customer.mobile);
    await expect(ui.currentPassword).toHaveCount(0);
    await ui.mobile.fill(newMobile);
    await expect(ui.currentPassword).toBeVisible();
  });

  await test.step('no password: the field error is shown, focus moves to it and nothing is sent', async () => {
    await ui.save.click();
    await expectFieldError(ui.currentPassword, copy.currentPasswordRequired);
    await expect(ui.currentPassword).toBeFocused();
    expect(only(calls, 'PUT')).toEqual([]);
  });

  await test.step('a wrong password: the API refuses it and the same message is shown under the field', async () => {
    await ui.currentPassword.fill(`${customer.password}x`);
    await ui.save.click();
    await expectFieldError(ui.currentPassword, copy.currentPasswordRequired);
    await expect(ui.currentPassword).toBeFocused();
    expect(only(calls, 'PUT').map(({ status }) => status)).toEqual([400]);
    await expect(ui.mobile).toHaveValue(newMobile);
    expect(storedProfile(customer.username)).toMatchObject({ mobile: customer.mobile, profileVersion: 0 });
  });

  await test.step('E2E-11-39 a mobile another User holds shows the duplicate message and saves nothing', async () => {
    await ui.mobile.fill(other.mobile);
    await ui.currentPassword.fill(customer.password);
    await ui.save.click();
    await expect(page.getByRole('alert').filter({ hasText: copy.duplicateUser })).toBeVisible();
    expect(only(calls, 'PUT').map(({ status }) => status)).toEqual([400, 409]);
    expect(storedProfile(customer.username)).toMatchObject({ mobile: customer.mobile, profileVersion: 0 });
  });

  await test.step('the right password then saves a free number', async () => {
    await ui.mobile.fill(newMobile);
    await ui.currentPassword.fill(customer.password);
    await ui.save.click();
    await expect(ui.saved).toBeVisible();
    expect(only(calls, 'PUT').map(({ status }) => status)).toEqual([400, 409, 200]);
    expect(storedProfile(customer.username)).toMatchObject({ mobile: newMobile, profileVersion: 1 });
  });
});

for (const [id, width] of [['E2E-11-44', 375], ['E2E-11-45', 1280]] as const) {
  test.describe(`${width} px`, () => {
    test.use({ viewport: { width, height: 800 } });

    test(`${id} the profile page fits ${width} px and works by keyboard with labels and focus rings`, t5, async ({ page }) => {
      const customer = await registerByApi(page.request);
      const ui = profilePage(page);
      await openProfile(page, customer);
      await page.reload();
      await expect(ui.fullName).toBeVisible();

      await expectLayout(page, ui.main);
      await expectKeyboardOrder(page);

      // With a mobile edit the Current password field joins the form; the layout and the keyboard order still hold.
      await page.reload();
      await ui.mobile.fill(syntheticMobile());
      await expect(ui.currentPassword).toBeVisible();
      await expectLayout(page, ui.main);
      // Blurring alone would leave the browser's sequential-focus starting point on the mobile field, so focus the
      // document body to restart Tab from the top of the page.
      await page.evaluate(() => {
        document.body.tabIndex = -1;
        document.body.focus();
        document.body.removeAttribute('tabindex');
      });
      await expectKeyboardOrder(page);
    });
  });
}
