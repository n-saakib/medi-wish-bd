import { expect, test } from '@playwright/test';
import { apiCustomer, apiStaff, apiSuperAdmin, expectError, type ApiActor } from './apiSession';
import { profileAddressFields, profileDetailFields, profileSummaryFields } from './adminProfileSupport';
import { AddressApi, expectAddressBook, syntheticAddress } from './addressSupport';
import { ProfileApi, expectNoStore, storedProfile, syntheticFullName } from './profileSupport';
import { apiUrl } from './testApi';

test('E2E-13-11 the live profile contract has exact keys, bounded refusals and no-store',
  { tag: ['@t13', '@t13-T5'] }, async ({ request }) => {
    const actors: ApiActor[] = [];
    try {
      const customer = await apiCustomer(request); actors.push(customer);
      const owner = ProfileApi.forUser(request, customer.user);
      await owner.save({ fullName: syntheticFullName(), dateOfBirth: '1987-03-14' });
      await expectAddressBook(await AddressApi.forUser(request, customer.user).create(syntheticAddress()), 201);
      const admin = await apiSuperAdmin(request); actors.push(admin);
      const moderator = await apiStaff(request, 'MODERATOR'); actors.push(moderator);
      const id = storedProfile(customer.user.username).id;
      const search = await admin.session.call('POST', '/api/admin/users/profile-search', { data: { username: customer.user.username } });
      expect(search.status()).toBe(200); expectNoStore(search);
      const page = await search.json() as { items: Record<string, unknown>[] };
      expect(Object.keys(page).sort()).toEqual(['items', 'page', 'size', 'totalItems']);
      expect(page.items).toHaveLength(1);
      expect(Object.keys(page.items[0]).sort()).toEqual(profileSummaryFields);
      const response = await admin.session.call('GET', `/api/admin/users/${id}/profile`);
      expect(response.status()).toBe(200); expectNoStore(response);
      const detail = await response.json() as { addresses: Record<string, unknown>[] };
      expect(Object.keys(detail).sort()).toEqual(profileDetailFields);
      expect(detail.addresses).toHaveLength(1);
      expect(Object.keys(detail.addresses[0]).sort()).toEqual(profileAddressFields);
      await expectError(await moderator.session.call('GET', `/api/admin/users/${id}/profile`), 403, 'ACCESS_DENIED');
      await expectError(await request.get(`${apiUrl}/api/admin/users/${id}/profile`), 401, 'AUTHENTICATION_REQUIRED');
    } finally { for (const actor of actors) await actor.session.dispose(); }
  });
