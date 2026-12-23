import { randomBytes, randomUUID } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { expect, it } from 'vitest';
import { loadClosure, requestClosure } from '../src/lib/accountClosure';
import { createAddress, deleteAddress, loadAddresses, updateAddress } from '../src/lib/addresses';
import { loadProfile as loadAdminProfile, searchProfiles } from '../src/lib/adminProfiles';
import { placeAccountOrder } from '../src/lib/checkout';
import { loadProfile, saveProfile, type Profile } from '../src/lib/profile';
import { createSessionClient } from '../src/lib/session';
import { loadUserProfile, registerUser } from '../src/lib/user';
import { testSchemaVariable } from './browser/testApi';
import {
  apiBase, expectEnvelope, freshUser, placeAccountOrderFor, recordingFetch, refusal, seedProduct, signedIn,
  syntheticAddress, syntheticUser,
} from './integrationSupport';

/** Staff and Products exist only through the test API harness's operator SQL. */
const withoutHarness = !process.env[testSchemaVariable];
const closureKeys = ['openItems', 'requestedAt', 'state'];

it('story 06: a Customer password sign-in on the real backend is not a staff session', async () => {
  const customer = syntheticUser('integration');
  await registerUser(customer, { baseUrl: apiBase() });
  const client = createSessionClient({ baseUrl: apiBase() });
  const session = await client.signIn(customer.username, customer.password);

  expect(session.staff).toBe(false);
  const { username, mobile, email, role } = session.user;
  expect([username === customer.username, mobile === customer.mobile, email, role], 'the signed-in User')
    .toEqual([true, true, null, 'CUSTOMER']);
  expect(isDeepStrictEqual(await loadUserProfile(client), session.user), 'the loaded User is the signed-in one').toBe(true);
});

it('ticket 11: a Customer reads and saves the profile through the real client; a stale edit is 409 STALE_UPDATE', async () => {
  const customer = await freshUser('profile');
  const session = await signedIn(customer);
  // The mobile is compared, never printed.
  const shown = (profile: Profile) => ({ ...profile, mobile: profile.mobile === customer.mobile });

  const first = await loadProfile(session);
  const { version } = first;
  expect(shown(first), 'the first read').toEqual({
    username: customer.username, fullName: null, mobile: true, email: null, dateOfBirth: null, accountState: 'ACTIVE',
    version,
  });
  const edit = { fullName: 'Synthetic Person', email: null, mobile: customer.mobile, dateOfBirth: '1990-02-28', version };
  const saved = await saveProfile(session, edit);
  const savedProfile = {
    username: customer.username, fullName: 'Synthetic Person', mobile: true, email: null, dateOfBirth: '1990-02-28',
    accountState: 'ACTIVE', version: version + 1,
  };
  expect(shown(saved), 'the saved profile').toEqual(savedProfile);
  expect(shown(await loadProfile(session)), 'the read after the save').toEqual(savedProfile);

  expect(await refusal('the stale edit', () => saveProfile(session, { ...edit, fullName: 'Synthetic Other' })))
    .toEqual({ status: 409, code: 'STALE_UPDATE' });
  expect(shown(await loadProfile(session)), 'the stale edit changed nothing').toEqual(savedProfile);
});

it('ticket 12: the real client persists its own book, enforces capacity and promotes the oldest remaining default', async () => {
  const session = await signedIn(await freshUser('address'));
  expect((await loadAddresses(session)).items).toEqual([]);
  const draft = {
    label: 'Home', recipientName: 'Synthetic Recipient', mobile: '01711000000',
    addressLine: 'House 12 Road 5', city: 'Dhaka', isDefault: false,
  };
  const firstId = randomUUID();
  const first = await createAddress(session, firstId, draft);
  expect(first.items).toEqual([{ ...draft, id: firstId, isDefault: true, version: 0 }]);
  expect(first.changeAllowance.remainingThisWeek).toBe(first.changeAllowance.perWeek - 1);
  const secondId = randomUUID();
  await createAddress(session, secondId, { ...draft, label: 'Office' });
  await createAddress(session, randomUUID(), { ...draft, label: 'Parents' });
  await expect(createAddress(session, randomUUID(), draft)).rejects.toMatchObject({
    status: 409, code: 'ADDRESS_BOOK_FULL',
  });
  const loaded = await loadAddresses(session);
  expect(loaded.items.map((item) => item.label)).toEqual(['Home', 'Office', 'Parents']);
  const home = loaded.items.find((item) => item.id === firstId)!;
  const edited = await updateAddress(session, home, { ...draft, city: 'Sylhet', isDefault: true });
  expect(edited.items[0]).toMatchObject({ id: firstId, city: 'Sylhet', version: 1 });
  await deleteAddress(session, edited.items[0]);
  const remaining = await loadAddresses(session);
  expect(remaining.items.map((item) => item.label)).toEqual(['Office', 'Parents']);
  expect(remaining.items.filter((item) => item.isDefault).map((item) => item.id)).toEqual([secondId]);
  expect(remaining.items[0].version).toBe(1);
  expect(remaining.changeAllowance.remainingThisWeek).toBe(remaining.changeAllowance.perWeek - 4);
});

it.skipIf(withoutHarness)('N-46-01 a Customer with one open Order asks for closure, and a new placement is 409 ACCOUNT_CLOSING',
  async () => {
    const productId = await seedProduct('52.00');
    const customer = await freshUser('closecust');
    const { total } = await placeAccountOrderFor(customer, productId);

    const recorder = recordingFetch();
    const requested = await requestClosure(await signedIn(customer, recorder), customer.password);
    expect(recorder.last().status).toBe(200);
    expect(recorder.last().headers.get('cache-control')).toBe('no-store');
    expect(Object.keys(recorder.last().body).sort()).toEqual(closureKeys);
    expect([requested.state, requested.openItems, typeof requested.requestedAt]).toEqual(['CLOSURE_REQUESTED', 1, 'string']);

    const session = await signedIn(customer, recorder);
    expect(await refusal('the new placement', () => placeAccountOrder(session, {
      placementId: randomUUID(), paymentMethod: 'COD', lines: [{ productId, quantity: 1 }], expectedTotal: total,
      address: syntheticAddress(),
    }))).toEqual({ status: 409, code: 'ACCOUNT_CLOSING' });
    expectEnvelope(recorder.last(), 409, 'ACCOUNT_CLOSING');
  }, 120_000);

it.skipIf(withoutHarness)('N-47-01 a Customer with nothing open is closed at once and can no longer sign in', async () => {
  const customer = await freshUser('closecust');
  const recorder = recordingFetch();
  const session = await signedIn(customer, recorder);
  expect(await loadClosure(session)).toEqual({ state: 'ACTIVE', requestedAt: null, openItems: 0 });

  const closed = await requestClosure(session, customer.password);
  expect(recorder.last().status).toBe(200);
  expect(recorder.last().headers.get('cache-control')).toBe('no-store');
  expect(Object.keys(recorder.last().body).sort()).toEqual(closureKeys);
  expect([closed.state, closed.openItems, typeof closed.requestedAt]).toEqual(['CLOSED', 0, 'string']);

  expect(await refusal('the sign-in after closure', () => signedIn(customer, recorder)))
    .toEqual({ status: 401, code: 'AUTHENTICATION_FAILED' });
  expectEnvelope(recorder.last(), 401, 'AUTHENTICATION_FAILED', [customer.password]);
}, 120_000);

it.skipIf(withoutHarness)('ticket 13: an Admin finds a Customer and reads their profile and saved address', async () => {
  const customer = syntheticUser('profile');
  const email = `profile.${randomBytes(6).toString('hex')}@example.test`;
  await registerUser({ ...customer, email }, { baseUrl: apiBase() });
  const own = await signedIn(customer);
  const addressId = randomUUID();
  const address = { label: 'Home', ...syntheticAddress(), isDefault: true };
  await createAddress(own, addressId, address);
  const { version } = await loadProfile(own);
  const admin = await freshUser('profadmin', 'ADMIN');

  const recorder = recordingFetch();
  const session = await signedIn(admin, recorder);
  const found = await searchProfiles(session, { username: customer.username });
  expect([found.page, found.totalItems, found.items.length]).toEqual([0, 1, 1]);
  const [summary] = found.items;
  expect([summary.username, summary.role]).toEqual([customer.username, 'CUSTOMER']);
  const [wire] = recorder.last().body.items as Record<string, unknown>[];
  expect(Object.keys(wire).sort(), 'no contact in the search answer')
    .toEqual(['accountState', 'createdAt', 'fullName', 'id', 'role', 'username']);
  expect(wire.id).toBe(summary.id);

  const detail = await loadAdminProfile(session, summary.id);
  expect([detail.id, detail.username, detail.mobile === customer.mobile, detail.email === email, detail.profileVersion],
    'the Customer detail').toEqual([summary.id, customer.username, true, true, version]);
  expect(isDeepStrictEqual(detail.addresses, [{ id: addressId, ...address }]), 'exactly the saved address').toBe(true);
}, 120_000);
