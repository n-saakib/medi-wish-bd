import { randomUUID } from 'node:crypto';
import { appendFileSync, mkdirSync, mkdtempSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import { ApiSession, apiCustomer, apiStaff, expectError, type ApiActor } from './apiSession';
import { deleteUser, profileAccessRowIds, profileAccessRowsById, profileAddressFields, profileDetailFields, profileSummaryFields } from './adminProfileSupport';
import { AddressApi, expectAddressBook, syntheticAddress } from './addressSupport';
import { ProfileApi, expectNoStore, expectProfile, setAccountState, storedProfile, syntheticFullName, syntheticMobile } from './profileSupport';
import { signInWithCode, verifiedAdmin, verifiedSuperAdmin } from './support';
import { apiLogPath, apiUrl } from './testApi';

// Only this evidence-producing demo skips; T5 acceptance journeys run without an artifact directory.
test.skip(!process.env.MEDI_WISH_DEMO_DIR, 'Set MEDI_WISH_DEMO_DIR to record the Ticket 13 reviewer demo');
test.describe.configure({ mode: 'serial' });

test('E2E-13-DEMO seven-step read-only Admin profile reviewer journey',
  { tag: ['@t13', '@t13-demo'] }, async ({ page, browser, request }, testInfo) => {
    test.setTimeout(240_000);
    const root = process.env.MEDI_WISH_DEMO_DIR!;
    expect(path.isAbsolute(root), 'MEDI_WISH_DEMO_DIR must be an absolute path').toBe(true);
    const project = path.join(root, testInfo.project.name); mkdirSync(project, { recursive: true });
    const directory = mkdtempSync(path.join(project, 'run-'));
    const record = async (step: number, screen: Page = page) => {
      await screen.screenshot({ path: path.join(directory, `${String(step).padStart(2, '0')}.png`), fullPage: true });
      appendFileSync(path.join(directory, 'steps.txt'), `${step}: PASS\n`, 'utf8');
    };
    const seenTokens = new Set<string>();
    page.on('request', (outgoing) => { const auth = outgoing.headers().authorization; if (auth?.startsWith('Bearer ')) seenTokens.add(auth.slice(7)); });
    const owner = await ProfileApi.register(request);
    const fullName = syntheticFullName(), pendingMobile = syntheticMobile(), dateOfBirth = '1987-03-14';
    await owner.save({ fullName, dateOfBirth });
    await expectProfile(await owner.stage({ mobile: pendingMobile }), 202);
    const addressApi = AddressApi.forUser(request, owner.user);
    for (let index = 0; index < 3; index++) await expectAddressBook(await addressApi.create(syntheticAddress({
      label: `Private Label ${owner.user.username} ${index}`, city: `Private City ${owner.user.username}`, isDefault: index === 1,
    })), 201);
    const book = await addressApi.book();
    seenTokens.add(await owner.bearer());
    const targetId = storedProfile(owner.user.username).id;
    const profileUrl = `/admin/users/${targetId}`;
    const admin = await verifiedSuperAdmin(page);
    const actors: ApiActor[] = [];
    const staff = [admin];
    let adminSession: ApiSession | undefined;
    try {
      // 1: no profile call before the explicit prefix search; summaries contain no contacts.
      await page.getByRole('link', { name: 'Users and roles', exact: true }).click();
      await page.getByRole('button', { name: 'Profiles', exact: true }).click();
      await expect(page.locator('#admin-profile-search')).toBeVisible();
      const prefix = owner.user.username.slice(0, -2);
      await page.getByLabel('Search users', { exact: true }).fill(prefix);
      await page.getByRole('button', { name: 'Search', exact: true }).click();
      const table = page.getByRole('table', { name: 'Profile search results', exact: true });
      await expect(table).toContainText(fullName);
      const listText = await table.innerText();
      for (const [kind, value] of [['mobile', owner.user.mobile], ['email', owner.user.email]])
        expect(listText.includes(value), `the ${kind} in the demo results`).toBe(false);
      await record(1);

      // 2: owner-created profile/address data persists and two page reads write two view rows.
      await table.getByRole('link', { name: `Open ${owner.user.username}`, exact: true }).click();
      const profile = page.getByRole('region', { name: 'Profile', exact: true });
      await expect(profile).toContainText(fullName);
      for (const value of [owner.user.mobile, pendingMobile, owner.user.email, '14 Mar 1987', 'Active']) await expect(profile).toContainText(value);
      await expect(profile.getByText('Not verified', { exact: true })).toHaveCount(2);
      const cards = page.getByRole('region', { name: 'Addresses', exact: true }).locator('.address-card');
      await expect(cards).toHaveCount(3);
      for (const [index, saved] of book.items.entries()) {
        for (const value of [saved.label!, saved.addressLine, saved.city, saved.recipientName, saved.mobile]) await expect(cards.nth(index)).toContainText(value);
        await expect(cards.nth(index).getByText('Default', { exact: true })).toHaveCount(saved.isDefault ? 1 : 0);
      }
      await page.reload(); await expect(profile).toContainText(fullName); await expect(cards).toHaveCount(3);
      expect(profileAccessRowIds(targetId)).toHaveLength(2);
      await record(2);
      adminSession = await ApiSession.signIn(admin); await adminSession.verify(admin.authenticator);
      seenTokens.add(adminSession.accessToken);
      const contractSearch = await adminSession.call('POST', '/api/admin/users/profile-search', { data: { username: prefix } });
      expect(contractSearch.status()).toBe(200); expectNoStore(contractSearch);
      const searchBody = await contractSearch.json() as { items: Record<string, unknown>[] };
      const contractDetail = await adminSession.call('GET', `/api/admin/users/${targetId}/profile`);
      expect(contractDetail.status()).toBe(200); expectNoStore(contractDetail);
      const detailBody = await contractDetail.json() as { addresses: Record<string, unknown>[] };

      // 3: refusal is independent of target existence, with exact bounded envelopes.
      for (const role of ['MODERATOR', 'DELIVERY_PERSON', 'CUSTOMER'] as const) {
        const actor = role === 'CUSTOMER' ? await apiCustomer(request) : await apiStaff(request, role); actors.push(actor);
        seenTokens.add(actor.session.accessToken);
        const errors: { code: unknown; message: unknown }[] = [];
        const searchErrors: { code: unknown; message: unknown }[] = [];
        for (const id of [targetId, randomUUID()]) {
          const response = await actor.session.call('GET', `/api/admin/users/${id}/profile`);
          await expectError(response, 403, 'ACCESS_DENIED');
          const body = await response.json() as { code: string; message: string };
          errors.push({ code: body.code, message: body.message });
          const search = await actor.session.call('POST', '/api/admin/users/profile-search',
            { data: { username: id === targetId ? owner.user.username : `missing.${randomUUID().slice(0, 8)}` } });
          await expectError(search, 403, 'ACCESS_DENIED');
          const deniedSearch = await search.json() as { code: string; message: string };
          searchErrors.push({ code: deniedSearch.code, message: deniedSearch.message });
        }
        expect(errors[0]).toEqual(errors[1]);
        expect(searchErrors[0]).toEqual(searchErrors[1]);
      }
      await expectError(await request.get(`${apiUrl}/api/admin/users/${targetId}/profile`), 401, 'AUTHENTICATION_REQUIRED');
      await expectError(await request.post(`${apiUrl}/api/admin/users/profile-search`, { data: {} }), 401, 'AUTHENTICATION_REQUIRED');
      await record(3);

      // 4: independent cookies for the second Admin; demotion revokes both their open and future reads.
      const context = await browser.newContext();
      try {
        const second = await context.newPage();
        second.on('request', (outgoing) => { const auth = outgoing.headers().authorization; if (auth?.startsWith('Bearer ')) seenTokens.add(auth.slice(7)); });
        const member = await verifiedAdmin(second); staff.push(member);
        await second.goto(profileUrl); await expect(second.getByRole('region', { name: 'Profile', exact: true })).toContainText(fullName);
        await page.goto('/admin/users'); await page.getByLabel('Search users', { exact: true }).fill(member.username);
        await page.getByRole('button', { name: 'Search', exact: true }).click();
        await page.getByRole('link', { name: `Open ${member.username}`, exact: true }).click();
        await page.getByRole('radio', { name: 'Moderator · requires authenticator', exact: true }).check();
        await page.getByRole('button', { name: 'Save role', exact: true }).click();
        await expect(page.getByRole('status').filter({ hasText: 'Role saved.' })).toBeVisible();
        await second.reload(); await expect(second).toHaveURL('/sign-in');
        await expect(second.getByRole('button', { name: 'Sign in', exact: true })).toBeVisible();
        const signedOut = await second.content();
        for (const [kind, value] of [['full name', fullName], ['mobile', owner.user.mobile], ['email', owner.user.email], ['pending mobile', pendingMobile],
          ...book.items.flatMap((saved) => [['address line', saved.addressLine], ['recipient name', saved.recipientName]])])
          expect(signedOut.includes(value), `the ${kind} in the signed-out demo screen`).toBe(false);
        await signInWithCode(second, member); await second.goto(profileUrl);
        await expect(second.getByRole('main').getByRole('alert')).toHaveText('Only Admins can manage users.');
        await expect(second.getByRole('region', { name: 'Profile', exact: true })).toHaveCount(0);
        await record(4, second);
      } finally { await context.close(); }

      // 5: closure requested remains readable; deletion removes live reads but retains audit identities.
      setAccountState(owner.user.username, 'CLOSURE_REQUESTED');
      await page.goto(profileUrl); await expect(profile).toContainText('Closure requested');
      const ids = profileAccessRowIds(targetId); const before = profileAccessRowsById(ids);
      expect(before.length).toBeGreaterThan(0);
      deleteUser(owner.user.username);
      await expectError(await adminSession.call('GET', `/api/admin/users/${targetId}/profile`), 404, 'NOT_FOUND');
      await page.reload(); await expect(page.getByRole('main').getByRole('alert')).toHaveText('This user could not be found.');
      const missing = await adminSession.call('POST', '/api/admin/users/profile-search', { data: { username: prefix } });
      expect(missing.status()).toBe(200);
      expect(await missing.json()).toMatchObject({ items: [], totalItems: 0 });
      const after = profileAccessRowsById(ids);
      expect(after).toEqual(before.map((row) => ({ ...row, subjectUserId: null })));
      await record(5);

      // 6: exact contract key sets reject owner-only, role history, credentials and unrelated feature fields.
      expect(Object.keys(searchBody).sort()).toEqual(['items', 'page', 'size', 'totalItems']);
      expect(searchBody.items).toHaveLength(1);
      expect(Object.keys(searchBody.items[0]).sort()).toEqual(profileSummaryFields);
      expect(Object.keys(detailBody).sort()).toEqual(profileDetailFields);
      expect(detailBody.addresses).toHaveLength(3);
      for (const saved of detailBody.addresses) expect(Object.keys(saved).sort()).toEqual(profileAddressFields);
      await record(6);

      // 7: the text step log contains only numbers/outcomes; private fixtures and all captured tokens stay out of the API log.
      const logText = readFileSync(apiLogPath, 'utf8');
      const secrets: [string, string][] = [['full name', fullName], ['pending mobile', pendingMobile], ['birth date', dateOfBirth], ['search prefix', prefix],
        ...[owner.user, ...staff, ...actors.map((actor) => actor.user)].flatMap((user) =>
          (['username', 'mobile', 'email', 'password'] as const).map((key): [string, string] => [key, user[key]])),
        ...staff.map((member): [string, string] => ['authenticator key', member.authenticator.key]), ...[...seenTokens].map((token): [string, string] => ['token', token]),
        ...book.items.flatMap((saved) => (['label', 'recipientName', 'mobile', 'addressLine', 'city'] as const)
          .map((key): [string, string] => [`address ${key}`, saved[key]!])),
      ];
      for (const [kind, value] of secrets) expect(logText.includes(value), `the ${kind} in the demo API log`).toBe(false);
      await record(7);
    } finally {
      await adminSession?.dispose();
      for (const actor of actors) await actor.session.dispose();
    }
  });
