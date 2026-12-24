import { randomUUID } from 'node:crypto';
import { expect, test, type Browser, type Locator, type Page } from '@playwright/test';
import { ApiSession, storedRoles } from './apiSession';
import { storedProfile } from './profileSupport';
import {
  register, registeredAdmin, registerThroughApi, signIn, signInStaff, syntheticCustomer, signedInAdmin,
  signedInModerator, type Customer,
} from './support';
import { apiUrl, grantRole, makeSuperAdmin } from './testApi';

/**
 * Ticket 08 in the browser: the Users and roles pages (`/admin/users`, `/admin/users/<id>`) and what a role change does
 * to the target's open browser. Every User holds exactly one role (DECISIONS S6), chosen with one radio group. Strings
 * come from the plan (§1, §4.6) and the fixed contract in plan §10. Tags: `@t08` plus the sub-ticket.
 */

const expiredMessage = 'Your session has expired. Please sign in again.';
const deniedMessage = 'Only Admins can manage users.';
const adminNote = 'Only the Super Admin can change the Admin role.';
const selfNote = /^You can[’']t change your own role\.$/;
const superAdminNote = /^The Super Admin[’']s role can[’']t be changed\.$/;
const footerNote = 'Saving signs this person out everywhere.';
/** The radios' accessible names, lowest role first. */
const optionNames = ['Customer', 'Delivery person', 'Moderator', 'Admin'];
type RoleOption = 'Customer' | 'Delivery person' | 'Moderator' | 'Admin';
const allOptions: RoleOption[] = ['Customer', 'Delivery person', 'Moderator', 'Admin'];

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/** A second browser for another person (a target who stays signed in, for example); close it when done. */
async function secondBrowser(browser: Browser): Promise<Page> {
  return (await browser.newContext()).newPage();
}

/** From `/staff`, follows the Admin-only link to the list. */
async function openUsersFromStaffHome(page: Page): Promise<void> {
  await page.goto('/staff');
  await page.getByRole('link', { name: 'Users and roles' }).click();
  await expect(page).toHaveURL('/admin/users');
  await expect(page.getByRole('heading', { level: 1, name: 'Users and roles' })).toBeVisible();
}

/** Types a username search and submits it with the Search button. */
async function search(page: Page, term: string): Promise<void> {
  await searchField(page).fill(term);
  await page.getByRole('button', { name: 'Search', exact: true }).click();
}

function searchField(page: Page): Locator {
  return page.getByLabel('Search users', { exact: true });
}

function usersTable(page: Page): Locator {
  return page.getByRole('table', { name: 'Users' });
}

function userRow(page: Page, username: string): Locator {
  return usersTable(page).getByRole('row').filter({ has: page.getByText(username, { exact: true }) });
}

/** Searches for `username` on the list and opens its detail page. */
async function openUser(page: Page, username: string): Promise<void> {
  if (!page.url().endsWith('/admin/users')) await page.goto('/admin/users');
  await search(page, username);
  await usersTable(page).getByRole('link', { name: `Open ${username}`, exact: true }).click();
  await expect(page).toHaveURL(/\/admin\/users\/[0-9a-f-]{36}$/);
  await expect(page.getByRole('heading', { level: 1, name: username, exact: true })).toBeVisible();
}

/** The detail page's **Role** card. */
function roleCard(page: Page): Locator {
  return page.getByRole('region', { name: 'Role' });
}

function roleGroup(page: Page): Locator {
  return roleCard(page).getByRole('radiogroup', { name: 'Role' });
}

/** One radio of the **Role** radio group. */
function roleOption(page: Page, role: RoleOption): Locator {
  return roleGroup(page).getByRole('radio', { name: role, exact: true });
}

function saveButton(page: Page): Locator {
  return roleCard(page).getByRole('button', { name: 'Save role' });
}

function savedStatus(page: Page, username: string): Locator {
  return page.getByRole('status').filter({ hasText: `Role saved. ${username} has been signed out everywhere.` });
}

/** Selects `role`, presses Save role and waits for the focused success status. */
async function saveRole(page: Page, username: string, role: RoleOption): Promise<void> {
  await roleOption(page, role).check();
  await saveButton(page).click();
  await expect(savedStatus(page, username)).toBeFocused();
  await expect(roleOption(page, role)).toBeChecked();
}

/** Every radio and Save role are disabled. */
async function expectLocked(page: Page): Promise<void> {
  for (const role of allOptions) await expect(roleOption(page, role)).toBeDisabled();
  await expect(saveButton(page)).toBeDisabled();
}

function historyItems(page: Page): Locator {
  return page.getByRole('list', { name: 'Change history' }).getByRole('listitem');
}

/** One Change history line: "Changed from Customer to Moderator by owner.admin · 27 Sep 2026, 9:02 am" (Asia/Dhaka). */
function historyLine(from: RoleOption, to: RoleOption, actor: string): RegExp {
  return new RegExp(`^Changed from ${from} to ${to} by ${escapeRegExp(actor)}`
    + ' · \\d{1,2} [A-Z][a-z]{2} \\d{4}, \\d{1,2}:\\d{2} [ap]m$');
}

/** The target's open browser: the next page load finds the session revoked and lands on sign-in. */
async function expectSignedOut(page: Page, path = '/account'): Promise<void> {
  await page.goto(path);
  await expect(page).toHaveURL('/sign-in');
  await expect(page.getByRole('status').filter({ hasText: expiredMessage })).toBeVisible();
}

/** The `/staff` summary line of roles: one role, such as "Moderator". */
async function expectStaffRole(page: Page, role: string): Promise<void> {
  await expect(page).toHaveURL('/staff');
  await expect(page.getByRole('region', { name: 'Staff access verified' }).getByText(role, { exact: true })).toBeVisible();
}

/** Every role API request the page sends, as `METHOD path?query` (the search sends its filter in the body). */
function recordRoleRequests(page: Page): string[] {
  const seen: string[] = [];
  page.on('request', (request) => {
    const url = new URL(request.url());
    if (url.href.startsWith(apiUrl) && url.pathname.startsWith('/api/admin/') && request.method() !== 'OPTIONS') {
      seen.push(`${request.method()} ${url.pathname}${url.search}`);
    }
  });
  return seen;
}

/**
 * The **Dashboard** link that Ticket 48 puts first in `/staff`'s staff pages, then **Orders** (Ticket 34, `@cross-08-34`),
 * for Admins and Moderators alike (`@cross-08-48`).
 */
async function expectOrdersLinkFirst(page: Page): Promise<void> {
  const links = page.getByRole('navigation', { name: 'Staff pages' }).getByRole('link');
  await expect(links.first()).toHaveAccessibleName('Dashboard');
  await expect(links.nth(1)).toHaveAccessibleName('Orders');
  await expect(page.getByRole('link', { name: 'Dashboard', exact: true })).toHaveAttribute('href', '/staff/dashboard');
  await expect(page.getByRole('link', { name: 'Orders', exact: true })).toHaveAttribute('href', '/staff/orders');
}

/** Ticket 44: **Guest orders** is a Moderator and Admin link to `/staff/guest-orders`, after **Orders**. */
async function expectGuestOrdersLink(page: Page): Promise<void> {
  await expect(page.getByRole('navigation', { name: 'Staff pages' }).getByRole('link', { name: 'Guest orders', exact: true }))
    .toHaveAttribute('href', '/staff/guest-orders');
}

test('E2E-08-30 an Admin sets Moderator, Customer, Moderator again and Delivery person; the target is signed out each time and gets only the new access',
  { tag: ['@t08', '@t08-T5', '@t08-T7', '@smoke'] }, async ({ page, browser }) => {
    test.setTimeout(180_000);
    const admin = await signedInAdmin(page);
    const target = syntheticCustomer();
    const targetPage = await secondBrowser(browser);
    await register(targetPage, target);
    const requests = recordRoleRequests(page);
    const saved: unknown[] = [];
    page.on('request', (request) => {
      if (request.method() === 'PUT' && request.url().endsWith('/roles')) saved.push(request.postDataJSON());
    });

    /** Saves `to` on the open detail page and checks the new first history line. */
    async function change(from: RoleOption, to: RoleOption, changes: number): Promise<void> {
      await saveRole(page, target.username, to);
      await expect(roleOption(page, from)).not.toBeChecked();
      await expect(saveButton(page)).toBeDisabled();
      await expect(historyItems(page)).toHaveCount(changes);
      await expect(historyItems(page).first()).toHaveText(historyLine(from, to, admin.username));
    }

    async function expectListedAs(role: RoleOption): Promise<void> {
      await page.goto('/admin/users');
      await search(page, target.username);
      await expect(userRow(page, target.username).getByText(role, { exact: true })).toBeVisible();
    }

    /** The target signs in again as someone without staff access: the account page works, `/staff` does not. */
    async function expectCustomerAccessOnly(): Promise<void> {
      await signIn(targetPage, target.username, target.password);
      await expect(targetPage).toHaveURL('/account');
      await targetPage.goto('/staff');
      await expect(targetPage).toHaveURL('/account');
    }

    await test.step('find the Customer and open their role', async () => {
      await openUsersFromStaffHome(page);
      const searched = page.waitForRequest((request) => request.method() === 'POST'
        && new URL(request.url()).pathname === '/api/admin/users/search');
      await search(page, target.username);
      // The username filter travels in the JSON body of the search, never in a URL.
      expect((await searched).postDataJSON()).toMatchObject({ username: target.username });
      const row = userRow(page, target.username);
      await expect(row).toHaveCount(1);
      await expect(row.getByText('Customer', { exact: true })).toBeVisible();
      await openUser(page, target.username);
      await expect(page.getByText(/^Joined [A-Z][a-z]{2} \d{4}$/)).toBeVisible();
      await expect(roleOption(page, 'Customer')).toBeChecked();
      // Nothing to save until another role is chosen.
      await expect(saveButton(page)).toBeDisabled();
      await expect(page.getByText('No role changes yet.')).toBeVisible();
    });

    await test.step('Moderator: the success status, the history row, a reload, and /staff after a password sign-in', async () => {
      await change('Customer', 'Moderator', 1);
      await page.reload();
      await expect(roleOption(page, 'Moderator')).toBeChecked();
      await expect(historyItems(page)).toHaveCount(1);
      await expectSignedOut(targetPage);
      await signInStaff(targetPage, target);
      await expectStaffRole(targetPage, 'Moderator');
    });

    await test.step('E2E-08-42 Customer: the Moderator is signed out and comes back without staff access', async () => {
      await change('Moderator', 'Customer', 2);
      await expectSignedOut(targetPage, '/staff');
      await expectCustomerAccessOnly();
    });

    await test.step('E2E-08-42 Moderator again: signed out, then the password alone opens /staff', async () => {
      await change('Customer', 'Moderator', 3);
      await expectSignedOut(targetPage);
      await signInStaff(targetPage, target);
      await expectStaffRole(targetPage, 'Moderator');
      await expectListedAs('Moderator');
    });

    await test.step('E2E-08-43 Delivery person: signed out, and no staff access is added', async () => {
      await openUser(page, target.username);
      await change('Moderator', 'Delivery person', 4);
      await expectListedAs('Delivery person');
      await expectSignedOut(targetPage);
      // A DeliveryPerson keeps every Customer permission (S6): the account page works; /staff does not.
      await expectCustomerAccessOnly();
    });

    await test.step('E2E-08-46 a Customer opening the Users page is kept out', async () => {
      const customerPage = await secondBrowser(browser);
      await register(customerPage, syntheticCustomer());
      await customerPage.goto('/admin/users');
      await expect(customerPage).toHaveURL('/account');
      await customerPage.context().close();
    });

    // Every save sent the chosen role and the version the page had read, once.
    expect(saved).toEqual([{ role: 'MODERATOR', rolesVersion: 0 }, { role: 'CUSTOMER', rolesVersion: 1 },
      { role: 'MODERATOR', rolesVersion: 2 }, { role: 'DELIVERY_PERSON', rolesVersion: 3 }]);
    expect(requests.filter((entry) => entry.startsWith('PUT '))).toHaveLength(4);
    // The search term is in no role API URL and not in the page URL.
    expect(requests.filter((entry) => entry.includes(target.username))).toEqual([]);
    expect(page.url()).not.toContain(target.username);
    await targetPage.context().close();
  });

test('E2E-08-31 / E2E-08-32 / E2E-13-05 signed-out visitors, Customers and Moderators get no user data; a fresh Admin gets in',
  {
    tag: ['@chrome-only', '@t08', '@t08-T5', '@t13', '@t13-T5', '@regression', '@cross-08-34', '@cross-08-44',
      '@cross-08-48'],
  }, async ({ page, browser }) => {
    const customer = syntheticCustomer();

    await test.step('signed-out visitors are sent to sign-in, Customers to their account', async () => {
      const paths = ['/admin/users', `/admin/users/${randomUUID()}`];
      for (const path of paths) {
        await page.goto(path);
        await expect(page).toHaveURL('/sign-in');
      }
      await register(page, customer);
      for (const path of paths) {
        await page.goto(path);
        await expect(page).toHaveURL('/account');
      }
    });

    await test.step('a Moderator has no link, and sees only the denial on both pages', async () => {
      const moderatorPage = await secondBrowser(browser);
      await signedInModerator(moderatorPage);
      await expect(moderatorPage.getByRole('region', { name: 'Staff access verified' })).toBeVisible();
      await expectOrdersLinkFirst(moderatorPage);
      await expectGuestOrdersLink(moderatorPage);
      await expect(moderatorPage.getByRole('link', { name: 'Users and roles' })).toHaveCount(0);
      for (const path of ['/admin/users', `/admin/users/${storedProfile(customer.username).id}`]) {
        await moderatorPage.goto(path);
        await expect(moderatorPage).toHaveURL(path);
        await expect(moderatorPage.getByRole('main').getByRole('alert')).toHaveText(deniedMessage);
        await expect(usersTable(moderatorPage)).toHaveCount(0);
        await expect(roleCard(moderatorPage)).toHaveCount(0);
        // Only the denial remains: no search form above it, no Profiles control and no Profile region.
        await expect(searchField(moderatorPage)).toHaveCount(0);
        await expect(moderatorPage.getByRole('button', { name: 'Profiles', exact: true })).toHaveCount(0);
        await expect(moderatorPage.getByRole('region', { name: 'Profile', exact: true })).toHaveCount(0);
        await expect(moderatorPage.getByText(customer.username)).toHaveCount(0);
      }
      await moderatorPage.context().close();
    });

    await test.step('a fresh Admin follows the StaffHome link to the list', async () => {
      const adminPage = await secondBrowser(browser);
      const admin = await registeredAdmin(adminPage);
      await signInStaff(adminPage, admin);
      await expectOrdersLinkFirst(adminPage);
      await expectGuestOrdersLink(adminPage);
      await openUsersFromStaffHome(adminPage);
      await expect(usersTable(adminPage)).toBeVisible();
      await adminPage.context().close();
    });
  });

test('E2E-08-34 / E2E-08-35 an ordinary Admin sees why Admin options are locked; the Super Admin makes an Admin and undoes it',
  { tag: ['@chrome-only', '@t08', '@t08-T5'] }, async ({ page, browser, request }) => {
    const customer = await registerThroughApi(request);
    const otherAdmin = await registerThroughApi(request);
    grantRole(otherAdmin.username, 'ADMIN');
    const owner: Customer = await registerThroughApi(request);
    makeSuperAdmin(owner.username);
    const admin = await signedInAdmin(page);

    await test.step('a Customer: four radios, lowest first; Admin disabled with the reason as text and description', async () => {
      await openUser(page, customer.username);
      await expect(roleGroup(page).getByRole('radio')).toHaveCount(4);
      for (const [index, name] of optionNames.entries()) {
        await expect(roleGroup(page).getByRole('radio').nth(index)).toHaveAccessibleName(name);
      }
      await expect(roleOption(page, 'Customer')).toBeChecked();
      for (const role of ['Customer', 'Delivery person', 'Moderator'] as const) {
        await expect(roleOption(page, role)).toBeEnabled();
      }
      await expect(roleOption(page, 'Admin')).toBeDisabled();
      await expect(roleOption(page, 'Admin')).toHaveAccessibleDescription(adminNote);
      await expect(roleCard(page).getByText(adminNote, { exact: true })).toBeVisible();
      await expect(roleCard(page).getByText(footerNote, { exact: true })).toBeVisible();
      await expect(page.getByText('Super Admin', { exact: true })).toHaveCount(0);
    });

    await test.step('another Admin: every option locked, with the same reason', async () => {
      await openUser(page, otherAdmin.username);
      await expect(roleOption(page, 'Admin')).toBeChecked();
      await expectLocked(page);
      await expect(roleCard(page).getByText(adminNote, { exact: true })).toBeVisible();
    });

    await test.step('their own row: every option and Save are disabled, with the self note', async () => {
      await openUser(page, admin.username);
      await expect(roleCard(page).getByText(selfNote)).toBeVisible();
      await expect(roleOption(page, 'Admin')).toBeChecked();
      await expectLocked(page);
    });

    await test.step('the Super Admin’s row: the Super Admin chip, locked, with its own note', async () => {
      await openUser(page, owner.username);
      await expect(page.getByText('Super Admin', { exact: true })).toBeVisible();
      await expect(roleOption(page, 'Admin')).toBeChecked();
      await expectLocked(page);
      await expect(roleCard(page).getByText(superAdminNote)).toBeVisible();
    });

    await test.step('E2E-08-35 the Super Admin makes the Customer an Admin and back through the page', async () => {
      const ownerPage = await secondBrowser(browser);
      await signInStaff(ownerPage, owner);
      await openUser(ownerPage, owner.username);
      await expect(ownerPage.getByText('Super Admin', { exact: true })).toBeVisible();
      await expect(roleCard(ownerPage).getByText(selfNote)).toBeVisible();
      await expectLocked(ownerPage);

      await openUser(ownerPage, customer.username);
      for (const role of allOptions) await expect(roleOption(ownerPage, role)).toBeEnabled();
      await expect(ownerPage.getByText(adminNote)).toHaveCount(0);
      await saveRole(ownerPage, customer.username, 'Admin');
      await expect(historyItems(ownerPage).first()).toHaveText(historyLine('Customer', 'Admin', owner.username));
      expect(storedRoles(customer.username)).toEqual(['ADMIN']);
      const promoted = await ApiSession.signIn(customer);
      expect((await promoted.call('GET', '/api/staff/me')).status()).toBe(200);
      await promoted.dispose();

      await saveRole(ownerPage, customer.username, 'Customer');
      await expect(historyItems(ownerPage)).toHaveCount(2);
      await expect(historyItems(ownerPage).first()).toHaveText(historyLine('Admin', 'Customer', owner.username));
      await expect(roleOption(ownerPage, 'Admin')).not.toBeChecked();
      expect(storedRoles(customer.username)).toEqual(['CUSTOMER']);
      await ownerPage.context().close();
    });
  });

/**
 * From a ready page, deliberately reloaded and awaited again: no horizontal scroll; every input and select labelled;
 * every control in `main` a target of at least 44 px (a radio through its label row); and Tab visiting each tab stop
 * in page order with a focus ring. A radio group is one tab stop: its checked radio. A `<summary>` (Ticket 07's
 * "Previous checks" disclosure on the detail page) is a tab stop too.
 */
async function expectAccessiblePage(page: Page, ready: Locator): Promise<void> {
  // Let session restoration finish before deliberately replacing the document.
  await expect(ready).toBeVisible();
  await page.reload();
  await expect(ready).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBe(0);
  expect(await page.locator('input, select').evaluateAll((inputs) =>
    inputs.filter((input) => (input as HTMLInputElement).labels?.length === 0).length)).toBe(0);
  const small = await page.locator('main').evaluate((main) => [...main.querySelectorAll('a[href], button, input, select, summary')]
    .filter((element) => element.getClientRects().length > 0)
    .map((element) => {
      const target = element instanceof HTMLInputElement && element.type === 'radio' ? element.closest('label') ?? element : element;
      const box = target.getBoundingClientRect();
      return { control: element.outerHTML.slice(0, 80), height: box.height, width: box.width };
    })
    .filter(({ height, width }) => height < 44 || width < 44));
  expect(small).toEqual([]);

  const controls = await page.locator('a[href], button:not([disabled]), input:not([disabled]):not([type="radio"]),'
    + ' input[type="radio"]:checked:not([disabled]), select, summary').evaluateAll(
    (elements) => elements.filter((element) => element.getClientRects().length > 0).map((element) => element.outerHTML));
  for (const control of controls) {
    await page.keyboard.press('Tab');
    expect(await page.evaluate(() => {
      const focused = document.activeElement as HTMLElement;
      const style = getComputedStyle(focused);
      return { control: focused.outerHTML, ring: style.outlineStyle !== 'none' && parseFloat(style.outlineWidth) > 0 };
    })).toEqual({ control, ring: true });
  }
}

for (const [id, width] of [['47', 375], ['48', 1280]] as const) {
  test(`E2E-08-${id} the pages work by keyboard with labels, text reasons, focus rings and 44 px targets at ${width} px`,
    { tag: ['@t08', '@t08-T7'] }, async ({ page, request }) => {
      await page.setViewportSize({ width, height: 800 });
      const customer = await registerThroughApi(request);
      await signedInAdmin(page);

      await page.goto('/admin/users');
      await expectAccessiblePage(page, usersTable(page));

      await test.step('keyboard only: search, open, choose with the arrow keys and save', async () => {
        await searchField(page).focus();
        await page.keyboard.type(customer.username);
        await page.keyboard.press('Enter');
        const open = usersTable(page).getByRole('link', { name: `Open ${customer.username}`, exact: true });
        await open.focus();
        await page.keyboard.press('Enter');
        await expect(page.getByRole('heading', { level: 1, name: customer.username })).toBeVisible();
        // Ticket 07: the Account recovery card loads after the Role card; its button is the page's last control to appear.
        await expectAccessiblePage(page, page.getByRole('button', { name: 'Start recovery check', exact: true }));
        await expect(roleCard(page)).toBeVisible();
        await expect(roleOption(page, 'Admin')).toHaveAccessibleDescription(adminNote);
        // The checked radio is the group's tab stop; the arrow keys move through the enabled options in order.
        await roleOption(page, 'Customer').focus();
        await page.keyboard.press('ArrowDown');
        await expect(roleOption(page, 'Delivery person')).toBeChecked();
        await page.keyboard.press('ArrowDown');
        await expect(roleOption(page, 'Moderator')).toBeChecked();
        await saveButton(page).focus();
        await page.keyboard.press('Enter');
        await expect(savedStatus(page, customer.username)).toBeFocused();
      });
    });
}
