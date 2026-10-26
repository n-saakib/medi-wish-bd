import { randomBytes, randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { expect, test, type APIRequestContext, type Locator, type Page } from '@playwright/test';
import { deleteUser, profileAccessRowIds } from './adminProfileSupport';
import { apiStaff, expectError } from './apiSession';
import { AddressApi, expectAddressBook, syntheticAddress } from './addressSupport';
import { ProfileApi, expectProfile, storedProfile, syntheticFullName, syntheticMobile } from './profileSupport';
import { registerThroughApi, signIn, syntheticCustomer, verifiedAdmin, verifiedModerator, verifiedSuperAdmin } from './support';
import { apiLogPath, apiUrl, grantRole } from './testApi';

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
  const pendingMobile = syntheticMobile();
  await expectProfile(await owner.stage({ mobile: pendingMobile }), 202);
  const book = AddressApi.forUser(request, owner.user);
  for (let index = 0; index < count; index++) await expectAddressBook(await book.create(syntheticAddress({
    label: `Private Label ${owner.user.username} ${index}`, city: `Private City ${owner.user.username}`, isDefault: index === 1,
  })), 201);
  return { owner, fullName, dateOfBirth, pendingMobile, book: await book.book() };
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

test('E2E-13-01 the Admin searches each kind and reads complete owner-created profile and address data',
  { tag: ['@t13', '@t13-T5', '@cross-11-13', '@cross-12-13'] }, async ({ page, request }) => {
    const fixture = await ownerFixture(request);
    const { owner, fullName, pendingMobile, book } = fixture;
    await verifiedSuperAdmin(page);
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
    for (const value of [owner.user.mobile, pendingMobile, owner.user.email, '14 Mar 1987', 'Active']) await expect(profile(page)).toContainText(value);
    await expect(profile(page).getByText('Not verified', { exact: true })).toHaveCount(2);
    await expect(addresses(page).locator('.address-card')).toHaveCount(3);
    for (const [index, saved] of book.items.entries()) {
      const card = addresses(page).locator('.address-card').nth(index);
      for (const value of [saved.label!, saved.recipientName, saved.mobile, saved.addressLine, saved.city]) await expect(card).toContainText(value);
      await expect(card.getByText('Default', { exact: true })).toHaveCount(saved.isDefault ? 1 : 0);
    }
    await page.reload();
    await expect(profile(page)).toContainText(fullName);
    await expect(profile(page)).toContainText(pendingMobile);
    await expect(addresses(page).locator('.address-card')).toHaveCount(3);
    expect(profileAccessRowIds(storedProfile(owner.user.username).id)).toHaveLength(2);
  });

test('E2E-13-02 empty search results and a failed search recover with Try again',
  { tag: ['@t13', '@t13-T5'] }, async ({ page, request }) => {
    const target = await registerThroughApi(request);
    await verifiedSuperAdmin(page);
    await openProfiles(page);
    await search(page, syntheticCustomer().username);
    await expect(page.getByText('No users match.', { exact: true })).toBeVisible();
    let block = true;
    await page.route('**/api/admin/users/profile-search', async (route) => {
      if (block) { block = false; await route.abort('failed'); } else await route.continue();
    });
    await search(page, target.username);
    await expect(page.getByRole('main').getByRole('alert')).toContainText('The request could not be completed.');
    await page.getByRole('button', { name: 'Try again', exact: true }).click();
    await expect(results(page).getByRole('link', { name: `Open ${target.username}`, exact: true })).toBeVisible();
    await expect(page.getByRole('main').getByRole('alert')).toHaveCount(0);
  });

test('E2E-13-03 private profile, address, search and authentication values stay out of URL, storage, console and API-log surfaces',
  { tag: ['@t13', '@t13-T5'] }, async ({ page, request }) => {
    const fixture = await ownerFixture(request, 1);
    const { owner } = fixture;
    const pageUrls: string[] = [], requestUrls: string[] = [], consoleText: string[] = [];
    const tokens = new Set<string>();
    page.on('framenavigated', (frame) => { if (frame === page.mainFrame()) pageUrls.push(frame.url()); });
    page.on('request', (outgoing) => {
      requestUrls.push(outgoing.url());
      const bearer = outgoing.headers().authorization;
      if (bearer?.startsWith('Bearer ')) tokens.add(bearer.slice(7));
    });
    page.on('console', (message) => consoleText.push(message.text()));
    const admin = await verifiedSuperAdmin(page);
    await openProfiles(page);
    const terms = [owner.user.mobile, owner.user.email.toUpperCase(), owner.user.username.slice(0, -2)];
    for (const term of terms) { await search(page, term); await expect(results(page).getByRole('link', { name: `Open ${owner.user.username}`, exact: true })).toBeVisible(); }
    const listText = await results(page).innerText();
    await results(page).getByRole('link', { name: `Open ${owner.user.username}`, exact: true }).click();
    await expect(profile(page)).toContainText(fixture.fullName);
    await page.goBack(); await expect(page).toHaveURL('/admin/users');
    await expect(page.getByRole('heading', { name: 'Users and roles', exact: true })).toBeVisible();
    await page.goForward(); await expect(profile(page)).toContainText(fixture.fullName);
    const storage = await page.evaluate(() => JSON.stringify({ local: Object.entries(localStorage), session: Object.entries(sessionStorage), history: history.state }));
    const secrets: [string, string][] = [
      ['full name', fixture.fullName], ['birth date', fixture.dateOfBirth], ['pending mobile', fixture.pendingMobile],
      ...[owner.user, admin].flatMap((person) => (['username', 'mobile', 'email', 'password'] as const).map((kind): [string, string] => [kind, person[kind]])),
      ['authenticator key', admin.authenticator.key], ['owner token', await owner.bearer()],
      ...[...tokens].map((token): [string, string] => ['access token', token]),
      ...terms.map((term): [string, string] => ['search text', term]),
      ...fixture.book.items.flatMap((saved) => (['label', 'recipientName', 'mobile', 'addressLine', 'city'] as const)
        .map((kind): [string, string] => [`address ${kind}`, saved[kind]!])),
    ];
    const surfaces = { 'request URLs': requestUrls.join('\n'), 'page URLs': pageUrls.join('\n'), storage,
      console: consoleText.join('\n'), 'API log': readFileSync(apiLogPath, 'utf8') };
    expect(requestUrls.length, 'requests were recorded').toBeGreaterThan(0);
    for (const [surface, text] of Object.entries(surfaces)) for (const [kind, value] of secrets)
      expect(`${text}\n${percentDecoded(text)}`.includes(value), `the ${kind} in the ${surface}`).toBe(false);
    for (const [kind, value] of [['mobile', owner.user.mobile], ['email', owner.user.email], ['birth date', fixture.dateOfBirth]])
      expect(listText.includes(value), `the ${kind} in the results text`).toBe(false);
  });

test('E2E-13-04 demotion removes a second Admin’s open search and profile screens',
  { tag: ['@t13', '@t13-T5', '@regression', '@cross-03-13', '@cross-08-13'] }, async ({ page, browser, request }) => {
    const owner = await ProfileApi.register(request);
    const name = syntheticFullName(); await owner.save({ fullName: name });
    const id = storedProfile(owner.user.username).id;
    await verifiedSuperAdmin(page);
    const context = await browser.newContext();
    try {
      const second = await context.newPage(); const member = await verifiedAdmin(second);
      await openProfiles(second); await search(second, owner.user.username);
      await expect(results(second)).toContainText(name);
      const detailPage = await second.context().newPage(); await detailPage.goto(`/admin/users/${id}`);
      await expect(profile(detailPage)).toContainText(name);
      await page.goto('/admin/users'); await search(page, member.username);
      await page.getByRole('link', { name: `Open ${member.username}`, exact: true }).click();
      await page.getByRole('radio', { name: 'Moderator · requires authenticator', exact: true }).check();
      await page.getByRole('button', { name: 'Save role', exact: true }).click();
      await expect(page.getByRole('status').filter({ hasText: 'Role saved.' })).toBeVisible();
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

test('E2E-13-05 a verified Moderator sees only the denial on both Admin pages',
  { tag: ['@t13', '@t13-T5', '@regression'] }, async ({ page, request }) => {
    const target = await registerThroughApi(request); const id = storedProfile(target.username).id;
    await verifiedModerator(page);
    for (const url of ['/admin/users', `/admin/users/${id}`]) {
      await page.goto(url);
      await expect(page.getByRole('main').getByRole('alert')).toHaveText('Only Admins can manage users.');
      await expect(page.getByRole('button', { name: 'Profiles', exact: true })).toHaveCount(0);
      await expect(profile(page)).toHaveCount(0);
    }
  });

test('E2E-13-06 Customer and DeliveryPerson redirects make no Admin API request',
  { tag: ['@t13', '@t13-T5'] }, async ({ browser, request }) => {
    for (const role of ['CUSTOMER', 'DELIVERY_PERSON'] as const) {
      const user = await registerThroughApi(request);
      if (role === 'DELIVERY_PERSON') grantRole(user.username, role);
      const context = await browser.newContext();
      try {
        const page = await context.newPage(); await signIn(page, user.username, user.password); await expect(page).toHaveURL('/account');
        const calls: string[] = [];
        page.on('request', (outgoing) => { const url = new URL(outgoing.url());
          if (url.href.startsWith(apiUrl) && url.pathname.startsWith('/api/admin/') && outgoing.method() !== 'OPTIONS') calls.push(url.pathname); });
        for (const url of ['/admin/users', `/admin/users/${randomUUID()}`]) {
          await page.goto(url); await expect(page).toHaveURL('/account');
          await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
        }
        expect(calls).toEqual([]);
      } finally { await context.close(); }
    }
  });

test('E2E-13-07 a deleted User’s detail shows only the existing not-found message',
  { tag: ['@t13', '@t13-T5'] }, async ({ page, request }) => {
    const target = await registerThroughApi(request); const id = storedProfile(target.username).id;
    await verifiedSuperAdmin(page); await page.goto(`/admin/users/${id}`);
    await expect(profile(page)).toContainText(target.mobile);
    deleteUser(target.username); await page.reload();
    await expect(page.getByRole('main').getByRole('alert')).toHaveText('This user could not be found.');
    await expect(profile(page)).toHaveCount(0);
  });

// T7 adds no probe or measurement helper: these assertions observe the existing browser controls and layout.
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

test('E2E-13-08 smoke: owner-created full name is readable only by the Admin',
  { tag: ['@t13', '@t13-T7', '@smoke'] }, async ({ page, request }) => {
    const owner = await ProfileApi.register(request);
    const saved = await owner.save({ fullName: syntheticFullName() });
    await verifiedSuperAdmin(page); await openProfiles(page); await search(page, owner.user.username);
    await results(page).getByRole('link', { name: `Open ${owner.user.username}`, exact: true }).click();
    await expect(profile(page)).toContainText(saved.fullName!);
    const moderator = await apiStaff(request, 'MODERATOR');
    try {
      await expectError(await moderator.session.call('GET', `/api/admin/users/${storedProfile(owner.user.username).id}/profile`),
        403, 'ACCESS_DENIED');
    } finally { await moderator.session.dispose(); }
  });

test('E2E-13-09 keyboard search, Open and two-page navigation have labels, focus rings and 44px targets',
  { tag: ['@t13', '@t13-T7'] }, async ({ page, request }) => {
    test.setTimeout(180_000);
    const prefix = `keys.${randomBytes(4).toString('hex')}`;
    const users = [];
    for (let index = 0; index < 21; index++) users.push(await registerThroughApi(request,
      syntheticCustomer(`${prefix}.${String(index).padStart(2, '0')}`)));
    await verifiedSuperAdmin(page); await page.goto('/admin/users');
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
  });

test('E2E-13-10 long unbroken and Bengali profile-address data fits 375px and 1280px layouts',
  { tag: ['@t13', '@t13-T7'] }, async ({ page, request }, testInfo) => {
    const fixture = await ownerFixture(request, 2);
    const long = syntheticAddress({ label: 'H'.repeat(40), recipientName: 'ক'.repeat(100),
      addressLine: 'Road' + 'ব'.repeat(196), city: 'C'.repeat(60) });
    await expectAddressBook(await AddressApi.forUser(request, fixture.owner.user).create(long), 201);
    await verifiedSuperAdmin(page);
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

for (const [id, surface] of [['12', 'search'], ['13', 'detail']] as const) {
  test(`E2E-13-${id} private ${surface} data disappears while sign-out is pending`,
    { tag: ['@t13', '@t13-T6', '@regression', '@cross-03-13', '@t13-signout'] }, async ({ page, request }) => {
      const { owner, fullName } = await ownerFixture(request, 1);
      await verifiedSuperAdmin(page);
      await openProfiles(page);
      await search(page, owner.user.username);
      await expect(results(page)).toContainText(fullName);
      if (surface === 'detail') {
        await results(page).getByRole('link', { name: `Open ${owner.user.username}`, exact: true }).click();
        await expect(profile(page)).toContainText(fullName);
        await expect(addresses(page).locator('.address-card')).toHaveCount(1);
      }
      let release = () => {};
      let logoutPending = false;
      const held = new Promise<void>((resolve) => { release = resolve; });
      await page.route('**/api/auth/logout', async (route) => {
        logoutPending = true;
        await held;
        await route.continue();
      });
      try {
        const signOut = page.getByRole('button', { name: 'Sign out', exact: true });
        await signOut.click();
        await expect(signOut).toBeDisabled();
        await expect.poll(() => logoutPending).toBe(true);
        await expect(results(page)).toHaveCount(0);
        await expect(page.locator('#admin-profile-search')).toHaveCount(0);
        await expect(profile(page)).toHaveCount(0);
        await expect(addresses(page)).toHaveCount(0);
      } finally {
        release();
      }
      await expect(page).toHaveURL('/sign-in');
    });
}
