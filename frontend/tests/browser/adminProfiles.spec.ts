import { randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { expect, test, type APIRequestContext, type Locator, type Page } from '@playwright/test';
import { profileAccessRowIds } from './adminProfileSupport';
import { apiStaff, readUserRoles, storedRoles } from './apiSession';
import { AddressApi, expectAddressBook, syntheticAddress } from './addressSupport';
import { ProfileApi, storedProfile, syntheticFullName } from './profileSupport';
import { registerThroughApi, syntheticCustomer, signedInAdmin, signedInSuperAdmin } from './support';
import { apiLogPath } from './testApi';

const results = (page: Page) => page.getByRole('table', { name: 'Profile search results', exact: true });
const profile = (page: Page) => page.getByRole('region', { name: 'Profile', exact: true });
const addresses = (page: Page) => page.getByRole('region', { name: 'Addresses', exact: true });
async function openProfiles(page: Page) {
  await page.goto('/staff');
  await page.getByRole('link', { name: 'Users and roles', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Users and roles', exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Profiles', exact: true }).click();
  await expect(page.locator('#admin-profile-search')).toBeVisible();
}
async function search(page: Page, text: string) {
  await page.getByLabel('Search users', { exact: true }).fill(text);
  await page.getByRole('button', { name: 'Search', exact: true }).click();
}
async function ownerFixture(request: APIRequestContext, count = 3) {
  const owner = await ProfileApi.register(request);
  const fullName = syntheticFullName();
  const dateOfBirth = '1987-03-14';
  await owner.save({ fullName, dateOfBirth });
  const book = AddressApi.forUser(request, owner.user);
  for (let index = 0; index < count; index++) await expectAddressBook(await book.create(syntheticAddress({
    label: `Private Label ${owner.user.username} ${index}`, city: `Private City ${owner.user.username}`, isDefault: index === 1,
  })), 201);
  return { owner, fullName, dateOfBirth, book: await book.book() };
}
function percentDecoded(text: string): string {
  let decoded = text;
  for (let round = 0; round < 3; round++) {
    const next = decoded.replace(/\+/g, ' ').replace(/(?:%[0-9A-Fa-f]{2})+/g, (run) => {
      try { return decodeURIComponent(run); } catch { return run; }
    });
    if (next === decoded) break;
    decoded = next;
  }
  return decoded;
}
async function expectKeyboardTarget(target: Locator) {
  await expect(target).toBeVisible();
  await expect(target).toBeFocused();
  const box = await target.boundingBox();
  expect(box, 'the keyboard control has a target box').not.toBeNull();
  expect(box!.width, 'target width').toBeGreaterThanOrEqual(44);
  expect(box!.height, 'target height').toBeGreaterThanOrEqual(44);
  expect(await target.evaluate((element) => {
    const style = getComputedStyle(element);
    return style.outlineStyle !== 'none' && parseFloat(style.outlineWidth) > 0;
  }), 'keyboard focus has a visible ring').toBe(true);
}
async function tabTo(page: Page, target: Locator) {
  await expect(target).toBeVisible();
  for (let index = 0; index < 80; index++) {
    if (await target.evaluate((element) => document.activeElement === element)) {
      await expectKeyboardTarget(target);
      return;
    }
    await page.keyboard.press('Tab');
  }
  await expect(target, 'the labelled control is reachable with Tab').toBeFocused();
}

test('E2E-13-01 the Admin searches by username, mobile and email and reads the complete profile and addresses',
  { tag: ['@t13', '@t13-T5', '@cross-11-13', '@cross-12-13', '@smoke'] }, async ({ page, request }) => {
    const fixture = await ownerFixture(request);
    const { owner, fullName, book } = fixture;
    await signedInSuperAdmin(page);
    const calls: string[] = [];
    page.on('request', (outgoing) => { if (new URL(outgoing.url()).pathname === '/api/admin/users/profile-search') calls.push(outgoing.method()); });
    await openProfiles(page);
    expect(calls.filter((method) => method !== 'OPTIONS')).toHaveLength(0);
    for (const term of [owner.user.username, owner.user.mobile, owner.user.email]) {
      await search(page, term);
      await expect(results(page).getByRole('link', { name: `Open ${owner.user.username}`, exact: true })).toBeVisible();
      await expect(results(page).getByText(fullName, { exact: true })).toBeVisible();
      const text = await results(page).innerText();
      for (const [kind, value] of [['mobile', owner.user.mobile], ['email', owner.user.email], ['birth date', fixture.dateOfBirth]])
        expect(text.includes(value), `the ${kind} in the results`).toBe(false);
    }
    await results(page).getByRole('link', { name: `Open ${owner.user.username}`, exact: true }).click();
    await expect(profile(page)).toContainText(fullName);
    for (const value of [owner.user.mobile, owner.user.email, '14 Mar 1987', 'Active']) await expect(profile(page)).toContainText(value);
    await expect(addresses(page).locator('.address-card')).toHaveCount(3);
    for (const [index, saved] of book.items.entries()) {
      const card = addresses(page).locator('.address-card').nth(index);
      for (const value of [saved.label!, saved.recipientName, saved.mobile, saved.addressLine, saved.city]) await expect(card).toContainText(value);
      await expect(card.getByText('Default', { exact: true })).toHaveCount(saved.isDefault ? 1 : 0);
    }
    await page.reload();
    await expect(profile(page)).toContainText(fullName);
    await expect(profile(page)).toContainText(owner.user.mobile);
    await expect(addresses(page).locator('.address-card')).toHaveCount(3);
    expect(profileAccessRowIds(storedProfile(owner.user.username).id)).toHaveLength(2);
  });

test('E2E-13-03 searches, profiles, contacts and credentials stay out of URLs, storage, console and API log on the Users pages',
  { tag: ['@t13', '@t13-T5', '@t08', '@t08-T6', '@cross-08-13'] }, async ({ page, request }) => {
    const prefix = `privacy.${randomBytes(4).toString('hex')}`;
    const users = [await registerThroughApi(request, syntheticCustomer(`${prefix}.one`)),
      await registerThroughApi(request, syntheticCustomer(`${prefix}.two`))];
    const fixture = await ownerFixture(request, 1);
    const { owner } = fixture;
    const pageUrls: string[] = [], requestUrls: string[] = [], consoleText: string[] = [], storage: string[] = [];
    const tokens = new Set<string>();
    page.on('framenavigated', (frame) => { if (frame === page.mainFrame()) pageUrls.push(frame.url()); });
    // Every outgoing request of the page, to any host: documents, scripts, data and API calls.
    page.on('request', (outgoing) => {
      requestUrls.push(outgoing.url());
      const bearer = outgoing.headers().authorization;
      if (bearer?.startsWith('Bearer ')) tokens.add(bearer.slice(7));
    });
    page.on('console', (message) => consoleText.push(message.text()));
    const snapshotStorage = async () => storage.push(await page.evaluate(() => JSON.stringify({
      local: Object.entries(localStorage), session: Object.entries(sessionStorage), history: history.state })));
    const admin = await signedInSuperAdmin(page);
    const terms = [owner.user.mobile, owner.user.email.toUpperCase(), owner.user.username.slice(0, -2)];
    let roleListText = '', roleDetailText = '', profileListText = '', profileDetailText = '';

    await test.step('E2E-08-45 the Roles tab: search by username prefix, open a User, go back and forward', async () => {
      await page.getByRole('link', { name: 'Users and roles', exact: true }).click();
      await expect(page).toHaveURL('/admin/users');
      await search(page, prefix);
      const table = page.getByRole('table', { name: 'Users' });
      await expect(table.getByRole('link', { name: /^Open / })).toHaveCount(2);
      roleListText = await page.locator('body').innerText();
      await table.getByRole('link', { name: `Open ${users[0].username}`, exact: true }).click();
      await expect(page.getByRole('heading', { level: 1, name: users[0].username, exact: true })).toBeVisible();
      await page.goBack();
      await expect(page).toHaveURL('/admin/users');
      await page.goForward();
      await expect(page.getByRole('region', { name: 'Role' })).toBeVisible();
      await expect(profile(page)).toContainText(users[0].mobile);
      await expect(profile(page)).toContainText(users[0].email);
      roleDetailText = await page.locator('body').innerText();
      await snapshotStorage();
    });

    await test.step('the Profiles tab: search by mobile, email and username, open the owner, go back and forward', async () => {
      await openProfiles(page);
      for (const term of terms) {
        await search(page, term);
        await expect(results(page).getByRole('link', { name: `Open ${owner.user.username}`, exact: true })).toBeVisible();
      }
      profileListText = await results(page).innerText();
      await snapshotStorage();
      await results(page).getByRole('link', { name: `Open ${owner.user.username}`, exact: true }).click();
      await expect(profile(page)).toContainText(fixture.fullName);
      await page.goBack();
      await expect(page).toHaveURL('/admin/users');
      await expect(page.getByRole('heading', { name: 'Users and roles', exact: true })).toBeVisible();
      await page.goForward();
      await expect(profile(page)).toContainText(fixture.fullName);
      await expect(addresses(page).locator('.address-card')).toHaveCount(1);
      profileDetailText = await page.locator('body').innerText();
      await snapshotStorage();
    });

    const people = [['first User', users[0]], ['second User', users[1]], ['owner', owner.user], ['Admin', admin]] as const;
    const secrets: [string, string][] = [
      ['full name', fixture.fullName], ['birth date', fixture.dateOfBirth],
      ...people.flatMap(([who, person]) => (['username', 'mobile', 'email', 'password'] as const)
        .map((kind): [string, string] => [`${who} ${kind}`, person[kind]])),
      ['owner token', await owner.bearer()],
      ...[...tokens].map((token): [string, string] => ['access token', token]),
      ...[...terms, prefix].map((term): [string, string] => ['search text', term]),
      ...fixture.book.items.flatMap((saved) => (['label', 'recipientName', 'mobile', 'addressLine', 'city'] as const)
        .map((kind): [string, string] => [`address ${kind}`, saved[kind]!])),
    ];
    const apiLog = readFileSync(apiLogPath, 'utf8');
    // Positive controls: the scans read a real log and recorded requests and a token.
    expect(apiLog).toContain('"message":"HTTP response status=');
    expect(requestUrls.length, 'requests were recorded').toBeGreaterThan(0);
    expect(tokens.size, 'a token to scan for').toBeGreaterThan(0);
    const surfaces = { 'request URLs': requestUrls.join('\n'), 'page URLs': pageUrls.join('\n'),
      storage: storage.join('\n'), console: consoleText.join('\n'), 'API log': apiLog };
    for (const [surface, text] of Object.entries(surfaces)) {
      // Raw and percent-decoded: an encoded value (`%40` for `@`, `+` for a space) must not slip past the check.
      const forms = `${text}\n${percentDecoded(text)}`;
      for (const [kind, value] of secrets) expect(forms.includes(value), `the ${kind} in the ${surface}`).toBe(false);
    }

    // The lists hold no contact, birth date or password; a detail page holds no password and nobody else's contact.
    const contacts = people.flatMap(([who, person]) => (['mobile', 'email'] as const)
      .map((kind) => ({ who, kind: `${who} ${kind}`, value: person[kind] })));
    const passwords = people.map(([who, person]) => ({ who, kind: `${who} password`, value: person.password }));
    const listed = [...contacts, ...passwords, { who: 'owner', kind: 'birth date', value: fixture.dateOfBirth }];
    for (const [surface, text] of [['role list', roleListText], ['profile results', profileListText]] as const) {
      for (const { kind, value } of listed) expect(text.includes(value), `the ${kind} in the ${surface}`).toBe(false);
    }
    for (const [surface, text, shown] of [['role detail', roleDetailText, 'first User'],
      ['profile detail', profileDetailText, 'owner']] as const) {
      for (const { who, kind, value } of [...passwords, ...contacts]) {
        if (who === shown && !kind.endsWith('password')) continue;
        expect(text.includes(value), `the ${kind} in the ${surface}`).toBe(false);
      }
    }
  });

test('E2E-13-04 demotion removes a second Admin’s open search and profile screens and stops their save',
  { tag: ['@chrome-only', '@t13', '@t13-T5', '@t08', '@t08-T6', '@regression', '@cross-03-13', '@cross-08-13'] },
  async ({ page, browser, request }) => {
    const owner = await ProfileApi.register(request);
    const name = syntheticFullName(); await owner.save({ fullName: name });
    const id = storedProfile(owner.user.username).id;
    const customer = await registerThroughApi(request);
    const customerId = storedProfile(customer.username).id;
    await signedInSuperAdmin(page);
    const context = await browser.newContext();
    try {
      const second = await context.newPage(); const member = await signedInAdmin(second);
      await openProfiles(second); await search(second, owner.user.username);
      await expect(results(second)).toContainText(name);
      const detailPage = await context.newPage(); await detailPage.goto(`/admin/users/${id}`);
      await expect(profile(detailPage)).toContainText(name);
      const rolePage = await context.newPage(); await rolePage.goto(`/admin/users/${customerId}`);
      const moderator = rolePage.getByRole('radio', { name: 'Moderator', exact: true });
      await expect(moderator).toBeEnabled();

      await test.step('the Super Admin demotes the second Admin', async () => {
        await page.goto('/admin/users'); await search(page, member.username);
        await page.getByRole('link', { name: `Open ${member.username}`, exact: true }).click();
        await page.getByRole('radio', { name: 'Moderator', exact: true }).check();
        await page.getByRole('button', { name: 'Save role', exact: true }).click();
        await expect(page.getByRole('status').filter({ hasText: 'Role saved.' })).toBeVisible();
      });

      await test.step('E2E-08-44 a role save from the open page goes to sign-in and changes nothing', async () => {
        await moderator.check();
        await rolePage.getByRole('button', { name: 'Save role', exact: true }).click();
        await expect(rolePage).toHaveURL('/sign-in');
        await expect(rolePage.getByRole('status')
          .filter({ hasText: 'Your session has expired. Please sign in again.' })).toBeVisible();
        expect(storedRoles(customer.username)).toEqual(['CUSTOMER']);
        const reader = await apiStaff(request, 'ADMIN');
        try {
          const unchanged = await readUserRoles(reader.session, customerId);
          expect({ role: unchanged.role, rolesVersion: unchanged.rolesVersion }).toEqual({ role: 'CUSTOMER', rolesVersion: 0 });
        } finally { await reader.session.dispose(); }
      });

      await second.getByRole('button', { name: 'Search', exact: true }).click();
      await expect(second).toHaveURL('/sign-in'); await expect(second.getByRole('button', { name: 'Sign in', exact: true })).toBeVisible();
      await detailPage.reload(); await expect(detailPage).toHaveURL('/sign-in');
      await expect(detailPage.getByRole('button', { name: 'Sign in', exact: true })).toBeVisible();
      for (const [surface, screen] of [['results', second], ['detail', detailPage]] as const) {
        const text = await screen.content();
        for (const [kind, value] of [['full name', name], ['mobile', owner.user.mobile], ['email', owner.user.email]])
          expect(text.includes(value), `the ${kind} in the signed-out ${surface}`).toBe(false);
      }
    } finally { await context.close(); }
  });

test('E2E-13-09 keyboard search, Open and two-page navigation have labels, focus rings and 44px targets',
  { tag: ['@t13', '@t13-T7'] }, async ({ page, request }) => {
    test.setTimeout(180_000);
    const prefix = `keys.${randomBytes(4).toString('hex')}`;
    const users = [];
    for (let index = 0; index < 21; index++) users.push(await registerThroughApi(request,
      syntheticCustomer(`${prefix}.${String(index).padStart(2, '0')}`)));
    await signedInSuperAdmin(page); await page.goto('/admin/users');
    const roles = page.getByRole('button', { name: 'Roles', exact: true });
    const profiles = page.getByRole('button', { name: 'Profiles', exact: true });
    await expect(roles).toHaveAttribute('aria-pressed', 'true');
    await tabTo(page, roles); await page.keyboard.press('Tab'); await expectKeyboardTarget(profiles);
    await page.keyboard.press('Enter'); await expect(profiles).toHaveAttribute('aria-pressed', 'true');
    const input = page.getByLabel('Search users', { exact: true });
    await page.keyboard.press('Tab'); await expectKeyboardTarget(input);
    expect(await input.evaluate((element) => (element as HTMLInputElement).labels!.length > 0), 'input has an associated visible label').toBe(true);
    await page.keyboard.type(prefix);
    const submit = page.getByRole('button', { name: 'Search', exact: true });
    await page.keyboard.press('Tab'); await expectKeyboardTarget(submit); await page.keyboard.press('Enter');
    await expect(page.getByText('Showing 1–20 of 21', { exact: true })).toBeVisible();
    const links = results(page).getByRole('link', { name: /^Open / });
    await expect(links).toHaveCount(20);
    for (const link of await links.all()) { await page.keyboard.press('Tab'); await expectKeyboardTarget(link); }
    const previous = page.getByRole('button', { name: 'Previous', exact: true });
    const next = page.getByRole('button', { name: 'Next', exact: true });
    await expect(previous).toBeDisabled();
    await page.keyboard.press('Tab'); await expectKeyboardTarget(next); await page.keyboard.press('Enter');
    await expect(page.getByText('Showing 21–21 of 21', { exact: true })).toBeVisible();
    await expect(links).toHaveCount(1);
    await expect(results(page).getByRole('link', { name: `Open ${users[20].username}`, exact: true })).toBeVisible();
    await expect(next).toBeDisabled(); await expectKeyboardTarget(previous);
    await page.keyboard.press('Enter');
    await expect(page.getByText('Showing 1–20 of 21', { exact: true })).toBeVisible();
    await expectKeyboardTarget(next); await expect(previous).toBeDisabled();
    const open = results(page).getByRole('link', { name: `Open ${users[0].username}`, exact: true });
    await tabTo(page, open); await page.keyboard.press('Enter');
    await expect(page.getByRole('heading', { level: 1, name: users[0].username, exact: true })).toBeVisible();
    await expect(profile(page)).toBeVisible();
    // Ticket 07: the Account recovery card's button is reached by keyboard with a ring and a 44 px target.
    await tabTo(page, page.getByRole('button', { name: 'Start recovery check', exact: true }));
  });

test('E2E-13-10 long unbroken and Bengali profile-address data fits 375px and 1280px',
  { tag: ['@t13', '@t13-T7'] }, async ({ page, request }, testInfo) => {
    const fixture = await ownerFixture(request, 2);
    const long = syntheticAddress({ label: 'H'.repeat(40), recipientName: 'ক'.repeat(100),
      addressLine: 'Road' + 'ব'.repeat(196), city: 'C'.repeat(60) });
    await expectAddressBook(await AddressApi.forUser(request, fixture.owner.user).create(long), 201);
    await signedInSuperAdmin(page);
    const expectContained = async () => {
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), 'document fits viewport').toBe(true);
      expect(await page.getByRole('main').locator('.card').evaluateAll((cards) => cards.every((card) => card.scrollWidth <= card.clientWidth)),
        'every card contains its own content').toBe(true);
    };
    for (const width of [375, 1280]) {
      await page.setViewportSize({ width, height: 900 });
      await openProfiles(page); await search(page, fixture.owner.user.username);
      await expect(results(page)).toContainText(fixture.fullName);
      await expectContained();
      expect(await results(page).locator('..').evaluate((wrap) => {
        const box = wrap.getBoundingClientRect();
        const style = getComputedStyle(wrap);
        return box.left >= 0 && box.right <= window.innerWidth
          && (wrap.scrollWidth <= wrap.clientWidth || style.overflowX === 'auto' || style.overflowX === 'scroll');
      }), 'results overflow is confined to its table wrapper').toBe(true);
      await results(page).getByRole('link', { name: `Open ${fixture.owner.user.username}`, exact: true }).click();
      await expect(profile(page)).toContainText(fixture.fullName);
      await expect(addresses(page).locator('.address-card')).toHaveCount(3);
      for (const value of [long.label!, long.recipientName, long.addressLine, long.city]) await expect(addresses(page)).toContainText(value);
      await expectContained();
      // Illustrative synthetic fixture only; overflow assertions above are the acceptance check.
      await page.screenshot({ path: testInfo.outputPath(`t13-${width}.png`), fullPage: true });
    }
  });
