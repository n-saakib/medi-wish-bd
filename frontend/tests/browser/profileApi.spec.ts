import { randomBytes } from 'node:crypto';
import { expect, request as apiRequest, test, type APIRequestContext, type APIResponse } from '@playwright/test';
import {
  awayFromDhakaMidnight, copy, dhakaDate, expectError, expectProfile, profilePath, ProfileApi, profileWritableTables,
  registerByApi, setAccountState, signInByApi, storedProfile, syntheticDigits, syntheticMobile,
} from './profileSupport';
import { bengaliOf, freshMobile } from './bengaliDigitsSupport';
import { syntheticCustomer, type Customer } from './support';
import { apiUrl, checkedTarget, frontendUrl, grantRole, psql, sessionStates, tableFingerprints } from './testApi';

/**
 * Ticket 11 API-level acceptance tests against the real test API and PostgreSQL 18. Every profile test passes once the
 * core rules (T2) are wired to the API (T4), so each carries `@t11-T4`; E2E-11-50 needs only the T2 identifier formats
 * on the existing registration route, so it carries `@t11-T2`. Synthetic data only.
 */
const t2 = { tag: ['@t11', '@t11-T2'] };
const t4 = { tag: ['@t11', '@t11-T4'] };

const hex = () => randomBytes(4).toString('hex');

/**
 * A unique synthetic email of exactly `length` characters in the accepted format (plan P12): a `localLength` local
 * part and a domain of labels of at most 63 characters ending in `example.test`.
 */
function emailOfLength(length: number, localLength = 16): string {
  const local = `${hex()}${'l'.repeat(localLength - 8)}`;
  const labels: string[] = [];
  let need = length - localLength - 1 - 'example.test'.length;
  while (need > 0) {
    let label = Math.min(63, need - 1);
    if (need - (label + 1) === 1) label -= 1;
    labels.push('d'.repeat(label));
    need -= label + 1;
  }
  return `${local}@${[...labels, 'example.test'].join('.')}`;
}

/** Sends a registration and returns the answer unchecked. */
function postRegistration(api: APIRequestContext, customer: Customer): Promise<APIResponse> {
  const { username, mobile, email, password } = customer;
  return api.post(`${apiUrl}/api/auth/register`, { data: { username, mobile, email, password } });
}

type EditFields = { fullName?: string | null; email?: string | null; mobile?: unknown; dateOfBirth?: string | null };

/**
 * The five editable fields at a version: `null` for an optional field not given and the User's stored mobile, which
 * the edit always carries, unless `fields` sets it. No `currentPassword` is added.
 */
function rawEdit(user: ProfileApi, version: number, fields: EditFields = {}) {
  return { fullName: null, email: null, mobile: storedProfile(user.user.username).mobile, dateOfBirth: null, ...fields, version };
}

/** Owner-aware valid edits keep the stored email and add the fixture password only for an email or mobile change. */
function edit(user: ProfileApi, version: number, fields: EditFields & { currentPassword?: string } = {}) {
  const current = storedProfile(user.user.username);
  const body: Record<string, unknown> = { ...rawEdit(user, version), email: current.email, ...fields };
  const email = (body.email as string | null)?.trim().toLowerCase() || null;
  const mobile = typeof body.mobile === 'string' ? body.mobile.trim() : body.mobile;
  if (!Object.hasOwn(fields, 'currentPassword') && (email !== current.email || mobile !== current.mobile)) {
    body.currentPassword = user.user.password;
  }
  return body;
}

/** The JSON body limit of the profile write route, in bytes (the backend's `AuthRequestBodyLimitFilter`, plan §4.4). */
const bodyLimit = 16 * 1024;

/**
 * `value` as JSON of exactly `bytes` bytes. JSON white space after the opening brace pads it, so the body still parses
 * to the same valid value and only its size can make the API refuse it.
 */
function paddedJson(value: object, bytes: number): string {
  const json = JSON.stringify(value);
  const padding = bytes - Buffer.byteLength(json);
  expect(padding).toBeGreaterThanOrEqual(0);
  return `{${' '.repeat(padding)}${json.slice(1)}`;
}

/** Both profile routes, the write with a body that would change something, for authorization checks. */
function everyRoute(api: APIRequestContext, headers: Record<string, string>): Promise<APIResponse>[] {
  return [
    api.get(`${apiUrl}${profilePath}`, { headers }),
    api.put(`${apiUrl}${profilePath}`, { headers: { ...headers, 'Content-Type': 'application/json' },
      data: JSON.stringify({ fullName: 'Intruder', email: null, mobile: syntheticMobile(), dateOfBirth: null, version: 0 }) }),
  ];
}

/** The stored roles of `username`, sorted: every User holds exactly one role (DECISIONS S6). */
function storedRoles(username: string): string[] {
  const schema = checkedTarget('storedRoles', username);
  const lines = psql(`SELECT r.role FROM ${schema}.user_roles r JOIN ${schema}.users u ON u.id = r.user_id`
    + ` WHERE u.username = '${username}' ORDER BY r.role;`);
  return lines === '' ? [] : lines.split(/\r?\n/);
}

/**
 * Registers a User, makes `role` their only role and signs them in with the password in a request context of their
 * own, and returns a client on that session. The context keeps the session's refresh cookie, so the client renews the
 * 10-second access token through the refresh route however long the test runs. The caller disposes `client.api`.
 */
async function staffOnOwnSession(role: 'ADMIN' | 'MODERATOR'): Promise<ProfileApi> {
  const api = await apiRequest.newContext();
  try {
    const member = await registerByApi(api);
    grantRole(member.username, role);
    const signedIn = await signInByApi(api, member.username, member.password);
    expect(signedIn.status()).toBe(200);
    return ProfileApi.onSession(api, member, await signedIn.json() as { accessToken: string });
  } catch (error) {
    await api.dispose();
    throw error;
  }
}

/** A second session of `customer`, as from another device: its own context and access token. */
async function otherDevice(customer: Customer): Promise<{ api: APIRequestContext; token: string }> {
  const api = await apiRequest.newContext();
  const signedIn = await signInByApi(api, customer.username, customer.password);
  expect(signedIn.status()).toBe(200);
  return { api, token: (await signedIn.json() as { accessToken: string }).accessToken };
}

/** How many of `username`'s sessions were revoked for `reason`. */
function revokedFor(username: string, reason: string): number {
  return sessionStates(username).filter((state) => state === reason).length;
}

/** The profile read with a fixed access token, so a revoked session cannot quietly renew it. */
function readWith(api: APIRequestContext, token: string): Promise<APIResponse> {
  return api.get(`${apiUrl}${profilePath}`, { headers: { Authorization: `Bearer ${token}` } });
}

/**
 * Sends `intruder`'s requests that name another User (`victimId`, `victimUsername`) in a path or query string. No
 * route takes a User id, so no answer may contain one of `secrets`, and an answer with a profile is the intruder's own.
 */
async function expectNoForeignProfile(api: APIRequestContext, intruder: ProfileApi, victimId: string,
  victimUsername: string, secrets: string[]): Promise<void> {
  const own = await intruder.profile();
  expect(own.username).toBe(intruder.user.username);
  const json = await intruder.headers({ 'Content-Type': 'application/json' });
  const change = JSON.stringify(rawEdit(intruder, own.version, { fullName: 'Intruder Was Here' }));

  const probes = await Promise.all([
    api.get(`${apiUrl}/api/user/${victimId}/profile`, { headers: json }),
    api.put(`${apiUrl}/api/user/${victimId}/profile`, { headers: json, data: change }),
    api.get(`${apiUrl}/api/user/${victimUsername}/profile`, { headers: json }),
    api.get(`${apiUrl}/api/users/${victimId}`, { headers: json }),
    api.get(`${apiUrl}${profilePath}?userId=${victimId}`, { headers: json }),
    api.get(`${apiUrl}${profilePath}?username=${victimUsername}`, { headers: json }),
    api.put(`${apiUrl}${profilePath}?userId=${victimId}`, { headers: json, data: change }),
    api.put(`${apiUrl}${profilePath}?username=${victimUsername}`, { headers: json, data: change }),
  ]);
  for (const probe of probes) {
    const text = await probe.text();
    for (const secret of secrets) expect(text, probe.url()).not.toContain(secret);
    if (probe.ok() && probe.status() !== 204) expect(JSON.parse(text).username, probe.url()).toBe(intruder.user.username);
  }
}

test.describe('Ticket 11 profile API', () => {
  test('E2E-11-01 a new User reads an empty profile at version 0 and /api/user/me keeps its shape', t4, async ({ request }) => {
    const customer = syntheticCustomer();
    const user = await ProfileApi.register(request, customer);

    expect(await user.profile()).toEqual({
      username: customer.username, fullName: null, mobile: customer.mobile, email: customer.email, dateOfBirth: null,
      accountState: 'ACTIVE', version: 0,
    });
    const me = await request.get(`${apiUrl}/api/user/me`, { headers: await user.headers() });
    expect(await me.json()).toEqual({ username: customer.username, mobile: customer.mobile, email: customer.email, role: 'CUSTOMER' });
    expect(storedProfile(customer.username)).toMatchObject({
      fullName: null, dateOfBirth: null, profileVersion: 0, accountState: 'ACTIVE',
    });
  });

  test('E2E-11-02 saving full name, email and date of birth normalizes, persists and bumps the version once', t4, async ({ request }) => {
    const customer = syntheticCustomer();
    const user = await ProfileApi.register(request, customer);
    const tag = hex();

    const saved = await expectProfile(await user.put(edit(user, 0, {
      fullName: '  Demo   Profile ', email: `  Demo.${tag}@Example.test `, dateOfBirth: '1990-05-01',
    })), 200);

    expect(saved).toEqual({
      username: customer.username, fullName: 'Demo Profile', mobile: customer.mobile, email: `demo.${tag}@example.test`,
      dateOfBirth: '1990-05-01', accountState: 'ACTIVE', version: 1,
    });
    expect(await user.profile()).toEqual(saved);
    const me = await request.get(`${apiUrl}/api/user/me`, { headers: await user.headers() });
    expect(await me.json()).toEqual({
      username: customer.username, mobile: customer.mobile, email: `demo.${tag}@example.test`, role: 'CUSTOMER',
    });
    expect(storedProfile(customer.username)).toMatchObject({
      username: customer.username, fullName: 'Demo Profile', email: `demo.${tag}@example.test`,
      dateOfBirth: '1990-05-01', profileVersion: 1, mobile: customer.mobile,
    });
  });

  test('E2E-11-03 null or blank values clear the optional fields', t4, async ({ request }) => {
    const user = await ProfileApi.register(request);
    await user.save({ fullName: 'To Be Cleared', email: `clear.${hex()}@example.test`, dateOfBirth: '1985-01-31' });

    const cleared = await expectProfile(await user.put({ fullName: '   ', email: '  ', mobile: user.user.mobile,
      dateOfBirth: null, version: 1, currentPassword: user.user.password }), 200);

    expect(cleared).toMatchObject({ fullName: null, email: null, dateOfBirth: null, version: 2 });
    const me = await request.get(`${apiUrl}/api/user/me`, { headers: await user.headers() });
    expect((await me.json() as { email: unknown }).email).toBeNull();
    expect(storedProfile(user.user.username)).toMatchObject({ fullName: null, email: null, dateOfBirth: null });
  });

  test('E2E-11-04 a changed email becomes the sign-in email and the old one stops working', t4, async ({ request }) => {
    const customer = syntheticCustomer();
    const user = await ProfileApi.register(request, customer);
    const newEmail = `moved.${hex()}@example.test`;
    await user.save({ email: newEmail });

    const byNewEmail = await signInByApi(request, newEmail.toUpperCase(), customer.password);
    expect(byNewEmail.status()).toBe(200);
    expect((await byNewEmail.json() as { user: { email: string } }).user.email).toBe(newEmail);
    await expectError(await signInByApi(request, customer.email, customer.password), 401, 'AUTHENTICATION_FAILED');
    expect((await signInByApi(request, customer.username, customer.password)).status()).toBe(200);
  });

  test('E2E-11-05 full name: trimmed, spaces collapsed, 1-100 characters, no control characters or line breaks', t4, async ({ request }) => {
    const user = await ProfileApi.register(request);
    let version = 0;
    for (const [sent, stored] of [
      ['A', 'A'],
      ['x'.repeat(100), 'x'.repeat(100)],
      [` ${'y'.repeat(100)} `, 'y'.repeat(100)],
      ['  Many   inner    spaces  ', 'Many inner spaces'],
      [`A${' '.repeat(98)}B`, 'A B'],
      ['নুসরাত জাহান', 'নুসরাত জাহান'],
    ]) {
      const saved = await expectProfile(await user.put(edit(user, version, { fullName: sent })), 200);
      expect(saved.fullName, JSON.stringify(sent)).toBe(stored);
      version = saved.version;
    }

    const before = storedProfile(user.user.username);
    for (const refused of ['z'.repeat(101), `A${' '.repeat(99)}B`, `A${' '.repeat(100)}B`,
      'A\u0007B', 'A\nB', 'A\r\nB', 'A\tB', 'A\u0000B']) {
      await expectError(await user.put(rawEdit(user, version, { fullName: refused, email: before.email })), 400, 'INVALID_REQUEST');
      expect(storedProfile(user.user.username)).toEqual(before);
    }
    expect(storedProfile(user.user.username)).toMatchObject({ fullName: 'নুসরাত জাহান', profileVersion: version });
  });

  test('E2E-11-06 email: the dot-atom subset of RFC 5322 within the RFC 5321 limits, lower-cased', t4, async ({ request }) => {
    const user = await ProfileApi.register(request);
    const longest = emailOfLength(254);
    expect(longest).toHaveLength(254);
    let version = 0;
    for (const accepted of [
      longest,
      `${hex()}${'l'.repeat(56)}@example.test`,
      `o'brien+tag!#$%&*/=?^_\`{|}~-${hex()}@sub.example.test`,
      `first.middle.${hex()}@example.test`,
      `${hex()}@${'d'.repeat(63)}.example.test`,
    ]) {
      const saved = await expectProfile(await user.put(edit(user, version, { email: accepted.toUpperCase() })), 200);
      expect(saved.email, accepted).toBe(accepted.toLowerCase());
      version = saved.version;
    }
    const kept = storedProfile(user.user.username).email;

    for (const refused of [
      emailOfLength(255), `${hex()}${'l'.repeat(57)}@example.test`, `${hex()}@${'d'.repeat(64)}.example.test`,
      'not-an-email', 'two@@example.test', 'a@b@example.test', 'a b@example.test', '@example.test', 'user@',
      'user@localhost', 'user@[127.0.0.1]', '"quoted"@example.test', 'user(comment)@example.test', 'a..b@example.test',
      '.a@example.test', 'a.@example.test', 'a@-example.test', 'a@example-.test', 'a@example..test', 'a@example.test.',
      'ä@example.test', 'a@exämple.test',
    ]) {
      await expectError(await user.put({ ...rawEdit(user, version, { email: refused }), currentPassword: user.user.password }),
        400, 'INVALID_REQUEST');
    }
    expect(storedProfile(user.user.username)).toMatchObject({ email: kept, profileVersion: version });
  });

  test('E2E-11-07 date of birth: ISO yyyy-MM-dd from 1900-01-01 to today in Asia/Dhaka', t4, async ({ request }) => {
    await awayFromDhakaMidnight();
    const user = await ProfileApi.register(request);
    let version = 0;
    for (const accepted of ['1900-01-01', dhakaDate(0), '2000-02-29', null]) {
      const saved = await expectProfile(await user.put(edit(user, version, { fullName: 'Dob Tester', dateOfBirth: accepted })), 200);
      expect(saved.dateOfBirth).toBe(accepted);
      version = saved.version;
    }

    const email = storedProfile(user.user.username).email;
    for (const refused of ['1899-12-31', dhakaDate(1), '1990-5-1', '1990-02-30', '1990-13-01', 'yesterday', 19900501]) {
      const response = await user.put({ fullName: 'Dob Tester', email, mobile: user.user.mobile, dateOfBirth: refused, version });
      await expectError(response, 400, 'INVALID_REQUEST');
    }
    expect(storedProfile(user.user.username)).toMatchObject({ dateOfBirth: null, profileVersion: version });
  });

  test('E2E-11-08 the edit needs five required fields and permits an optional typed current password', t4, async ({ request }) => {
    const user = await ProfileApi.register(request);
    const valid = rawEdit(user, 0, { fullName: 'Shape Tester', email: user.user.email });

    for (const key of Object.keys(valid)) {
      const missing: Record<string, unknown> = { ...valid };
      delete missing[key];
      await expectError(await user.put(missing), 400, 'INVALID_REQUEST');
    }
    // Strict records: no coercion of a fraction, a string or a boolean into the version.
    for (const version of [-1, null, 1.5, '0', true, false]) {
      await expectError(await user.put({ ...valid, version }), 400, 'INVALID_REQUEST');
    }
    // Nor of a number or a boolean into a text field.
    for (const wrong of [{ fullName: 42 }, { fullName: true }, { email: 42 }, { email: false }, { mobile: 17123456789 },
      { mobile: true }, { mobile: null }]) {
      await expectError(await user.put({ ...valid, ...wrong }), 400, 'INVALID_REQUEST');
    }
    for (const extra of ['username', 'mobileVerified', 'emailVerified', 'pendingMobile', 'accountState', 'id', 'profileVersion']) {
      await expectError(await user.put({ ...valid, [extra]: extra.endsWith('Verified') ? true : 'x' }), 400,
        'INVALID_REQUEST');
    }
    expect(storedProfile(user.user.username)).toMatchObject({ fullName: null, profileVersion: 0 });
    // The optional password is a string of at most 128 characters when present; null is refused, not ignored.
    for (const currentPassword of [null, 42, true, {}, [], 'p'.repeat(129)]) {
      await expectError(await user.put({ ...valid, currentPassword }), 400, 'INVALID_REQUEST');
    }
    // A typed password is permitted even though an unchanged email and mobile do not need one.
    expect((await expectProfile(await user.put({ ...valid, currentPassword: 'p'.repeat(128) }), 200)).fullName)
      .toBe('Shape Tester');

    // The same body without the refused parts is accepted, so the refusals above came from the shape alone.
    expect((await expectProfile(await user.put(valid), 200)).fullName).toBe('Shape Tester');
  });

  test('E2E-11-09 the username is immutable and a mass-assignment payload changes nothing', t4, async ({ request }) => {
    const customer = syntheticCustomer();
    const user = await ProfileApi.register(request, customer);
    const other = `other.${hex()}`;

    await expectError(await user.put({ ...rawEdit(user, 0, { email: customer.email }), username: other }), 400, 'INVALID_REQUEST');
    await expectError(await user.put({ ...rawEdit(user, 0, { fullName: 'A', email: customer.email }), mobileVerified: true,
      username: 'x', accountState: 'ACTIVE' }), 400, 'INVALID_REQUEST');

    expect(storedProfile(customer.username)).toMatchObject({
      username: customer.username, fullName: null, accountState: 'ACTIVE', profileVersion: 0,
    });
    await expectError(await signInByApi(request, other, customer.password), 401, 'AUTHENTICATION_FAILED');
    expect((await user.profile()).username).toBe(customer.username);
  });

  test('E2E-11-10 malformed, mistyped and oversized bodies are refused on the write route', t4, async ({ request }) => {
    const user = await ProfileApi.register(request);
    const validEdit = rawEdit(user, 0, { fullName: 'Padded Name', email: user.user.email });
    // A valid body one byte over the limit: only the body limit can refuse it.
    const oversizedEdit = paddedJson(validEdit, bodyLimit + 1);

    for (const [body, contentType] of [
      [oversizedEdit, 'application/json'],
      [JSON.stringify(validEdit), 'text/plain'],
      ['{', 'application/json'],
      ['[]', 'application/json'],
      ['', 'application/json'],
    ]) {
      await expectError(await user.put(body, contentType), 400, 'INVALID_REQUEST');
    }
    expect(storedProfile(user.user.username)).toMatchObject({ fullName: null, profileVersion: 0 });

    // The same body padded to exactly the limit is accepted, so the oversized refusal came from the size alone.
    expect(await expectProfile(await user.put(paddedJson(validEdit, bodyLimit)), 200))
      .toMatchObject({ fullName: 'Padded Name', version: 1 });
  });

  test('E2E-11-11 an email another User holds, in any letter case, is refused as DUPLICATE_USER', t4, async ({ request }) => {
    const other = await registerByApi(request);
    const user = await ProfileApi.register(request);

    const refused = await expectError(await user.put(edit(user, 0, { email: other.email.toUpperCase() })), 409,
      'DUPLICATE_USER', copy.duplicateUser);
    expect(JSON.stringify(refused)).not.toContain(other.email);
    expect(JSON.stringify(refused).toLowerCase()).not.toContain(other.username);
    expect(storedProfile(user.user.username)).toMatchObject({ email: user.user.email, profileVersion: 0 });

    // The User's own email in another case is the same email: a no-op that keeps the version.
    const same = await expectProfile(await user.put(edit(user, 0, { email: user.user.email.toUpperCase() })), 200);
    expect(same).toMatchObject({ email: user.user.email, version: 0 });
  });

  test('E2E-11-12 a stale profile save is refused with STALE_UPDATE and changes nothing', t4, async ({ request }) => {
    const user = await ProfileApi.register(request);
    await expectProfile(await user.put(edit(user, 0, { fullName: 'Tab A' })), 200);

    await expectError(await user.put(rawEdit(user, 0, { fullName: 'Tab B', email: user.user.email })), 409, 'STALE_UPDATE',
      copy.staleApi);
    // A mobile change from the stale screen is refused the same way, before its password is checked.
    await expectError(await user.put(edit(user, 0, { mobile: syntheticMobile(), currentPassword: 'not-the-password' })),
      409, 'STALE_UPDATE', copy.staleApi);

    expect(storedProfile(user.user.username)).toMatchObject({ fullName: 'Tab A', mobile: user.user.mobile, profileVersion: 1 });
  });

  test('E2E-11-13 an identical save, even with an old version after a lost response, is a no-op', t4, async ({ request }) => {
    const user = await ProfileApi.register(request);
    const body = edit(user, 0, { fullName: 'Lost Response', dateOfBirth: '1979-11-02' });
    expect((await expectProfile(await user.put(body), 200)).version).toBe(1);

    const retried = await expectProfile(await user.put(body), 200);
    expect(retried).toMatchObject({ fullName: 'Lost Response', dateOfBirth: '1979-11-02', version: 1 });
    expect((await expectProfile(await user.put({ ...body, version: 1 }), 200)).version).toBe(1);
    // Fields are normalized before the no-op check, and the no-op check runs before the version check (§4.1).
    const normalized = await expectProfile(await user.put({ ...body, fullName: '  Lost   Response ' }), 200);
    expect(normalized).toMatchObject({ fullName: 'Lost Response', version: 1 });
    // A different value at the old version is not a no-op, so the version check refuses it.
    await expectError(await user.put({ ...body, fullName: 'Lost Response Changed' }), 409, 'STALE_UPDATE', copy.staleApi);
    expect(storedProfile(user.user.username)).toMatchObject({ fullName: 'Lost Response', profileVersion: 1 });
  });

  test('E2E-11-14 two concurrent saves from one version: one succeeds, one is STALE_UPDATE', t4, async ({ request }) => {
    const user = await ProfileApi.register(request);
    await user.bearer();

    const [first, second] = await Promise.all([
      user.put(edit(user, 0, { fullName: 'Racer One' })),
      user.put(edit(user, 0, { fullName: 'Racer Two' })),
    ]);

    expect([first.status(), second.status()].sort()).toEqual([200, 409]);
    const [winner, loser] = first.status() === 200 ? [first, second] : [second, first];
    await expectError(loser, 409, 'STALE_UPDATE', copy.staleApi);
    const won = await expectProfile(winner, 200);
    expect(storedProfile(user.user.username)).toMatchObject({ fullName: won.fullName, profileVersion: 1 });
  });

  test('E2E-11-15 two concurrent identical saves both succeed with one version bump', t4, async ({ request }) => {
    const user = await ProfileApi.register(request);
    await user.bearer();
    const body = edit(user, 0, { fullName: 'Twin Save' });

    const answers = await Promise.all([user.put(body), user.put(body)]);

    for (const answer of answers) expect(await expectProfile(answer, 200)).toMatchObject({ fullName: 'Twin Save', version: 1 });
    expect(storedProfile(user.user.username).profileVersion).toBe(1);
  });

  test('E2E-11-16 two Users racing to the same new email: one succeeds, one is DUPLICATE_USER', t4, async ({ request }) => {
    const [first, second] = await Promise.all([ProfileApi.register(request), ProfileApi.register(request)]);
    await Promise.all([first.bearer(), second.bearer()]);
    const email = `contested.${hex()}@example.test`;

    const answers = await Promise.all([first.put(edit(first, 0, { email })), second.put(edit(second, 0, { email: email.toUpperCase() }))]);

    expect(answers.map((answer) => answer.status()).sort()).toEqual([200, 409]);
    await expectError(answers.find((answer) => answer.status() === 409)!, 409, 'DUPLICATE_USER', copy.duplicateUser);
    const holders = [first, second].filter(({ user }) => storedProfile(user.username).email === email);
    expect(holders).toHaveLength(1);
  });

  test('E2E-11-17 a mobile change with the current password applies at once: profile, /api/user/me and sign-in', t4, async ({ request }) => {
    const customer = syntheticCustomer();
    const user = await ProfileApi.register(request, customer);
    await user.save({ fullName: 'Mobile Mover' });
    const newMobile = syntheticMobile();

    const saved = await expectProfile(await user.put(edit(user, 1, { fullName: 'Mobile Mover', mobile: newMobile })), 200);

    expect(saved).toMatchObject({ mobile: newMobile, fullName: 'Mobile Mover', version: 2 });
    expect(await user.profile()).toEqual(saved);
    const me = await request.get(`${apiUrl}/api/user/me`, { headers: await user.headers() });
    expect(await me.json()).toEqual({ username: customer.username, mobile: newMobile, email: customer.email, role: 'CUSTOMER' });
    expect(storedProfile(customer.username)).toMatchObject({ mobile: newMobile, profileVersion: 2 });

    const byNewMobile = await signInByApi(request, newMobile, customer.password);
    expect(byNewMobile.status()).toBe(200);
    expect((await byNewMobile.json() as { user: unknown }).user)
      .toEqual({ username: customer.username, mobile: newMobile, email: customer.email, role: 'CUSTOMER' });
    await expectError(await signInByApi(request, customer.mobile, customer.password), 401, 'AUTHENTICATION_FAILED');
  });

  test('E2E-11-18 a missing or wrong current password refuses an email or mobile change and changes nothing', t4, async ({ request }) => {
    const customer = syntheticCustomer();
    const user = await ProfileApi.register(request, customer);
    const before = storedProfile(customer.username);
    const changes: EditFields[] = [{ mobile: syntheticMobile() }, { email: `moved.${hex()}@example.test` }];

    // A missing key, a blank and a wrong password are each refused (null is a shape error, see E2E-11-08).
    for (const [index, password] of [undefined, '', '   ', `${customer.password}x`].entries()) {
      const body = edit(user, 0, { ...changes[index % 2], currentPassword: password });
      if (password === undefined) delete body.currentPassword;
      await expectError(await user.put(body), 400, 'CURRENT_PASSWORD_INVALID', copy.currentPasswordApi);
      expect(storedProfile(customer.username)).toEqual(before);
    }
    // The name-only part of an edit never needs the password.
    expect((await user.save({ fullName: 'Still Editable' })).version).toBe(1);
  });

  test('E2E-11-19 a new mobile keeps the registration format: exactly 11 digits after trimming', t4, async ({ request }) => {
    const customer = syntheticCustomer();
    const user = await ProfileApi.register(request, customer);

    for (const mobile of ['', '   ', syntheticDigits(10), syntheticDigits(12), `+88${syntheticDigits(11)}`,
      `${syntheticDigits(10)}x`, '0171-2345678', '0171 2345678', bengaliOf(syntheticDigits(10)), bengaliOf(syntheticDigits(12)), '０１７１２３４５６７８']) {
      await expectError(await user.put(edit(user, 0, { mobile })), 400, 'INVALID_REQUEST');
    }
    expect(storedProfile(customer.username)).toMatchObject({ mobile: customer.mobile, profileVersion: 0 });

    // The User's own number, padded, is the same number: a no-op without a password.
    expect(await expectProfile(await user.put(rawEdit(user, 0, { email: customer.email, mobile: `  ${customer.mobile}  ` })), 200))
      .toMatchObject({ mobile: customer.mobile, version: 0 });
    // Only trimmed, as at registration: no +880 canonicalization (P12).
    const trimmed = syntheticMobile();
    expect((await expectProfile(await user.put(edit(user, 0, { mobile: `\t ${trimmed}  ` })), 200)).mobile).toBe(trimmed);
    expect(storedProfile(customer.username)).toMatchObject({ mobile: trimmed, profileVersion: 1 });

    // Ticket 65 (plan 4.6, case 7): eleven Bengali digits are a valid mobile once normalised; the stored and returned
    // value is Latin. The fullwidth form in the refused list above stays refused.
    const changed = freshMobile();
    expect((await expectProfile(await user.put(edit(user, 1, { mobile: bengaliOf(changed) })), 200)).mobile).toBe(changed);
    expect(storedProfile(customer.username)).toMatchObject({ mobile: changed, profileVersion: 2 });
  });

  test('E2E-11-20 a mobile that belongs to another User is refused as DUPLICATE_USER', t4, async ({ request }) => {
    const other = await registerByApi(request);
    const user = await ProfileApi.register(request);

    for (const mobile of [other.mobile, ` ${other.mobile} `]) {
      const refused = await expectError(await user.put(edit(user, 0, { mobile })), 409, 'DUPLICATE_USER', copy.duplicateUser);
      expect(JSON.stringify(refused)).not.toContain(other.mobile);
    }
    expect(storedProfile(user.user.username)).toMatchObject({ mobile: user.user.mobile, profileVersion: 0 });
    // A wrong password is reported before the duplicate check, so the refusal reveals nothing about the number.
    await expectError(await user.put(edit(user, 0, { mobile: other.mobile, currentPassword: 'not-the-password' })), 400,
      'CURRENT_PASSWORD_INVALID');
  });

  test('E2E-11-21 two Users racing to the same new mobile: one succeeds, one is DUPLICATE_USER', t4, async ({ request }) => {
    const [first, second] = await Promise.all([ProfileApi.register(request), ProfileApi.register(request)]);
    await Promise.all([first.bearer(), second.bearer()]);
    const contested = syntheticMobile();

    const answers = await Promise.all([first.put(edit(first, 0, { mobile: contested })), second.put(edit(second, 0, { mobile: contested }))]);

    expect(answers.map((answer) => answer.status()).sort()).toEqual([200, 409]);
    await expectError(answers.find((answer) => answer.status() === 409)!, 409, 'DUPLICATE_USER', copy.duplicateUser);
    expect([first, second].filter(({ user }) => storedProfile(user.username).mobile === contested)).toHaveLength(1);
  });

  test('E2E-11-22 a mobile or email change signs out the other sessions at once and keeps the current one', t4, async ({ request }) => {
    const customer = syntheticCustomer();
    const user = await ProfileApi.register(request, customer);
    await user.bearer();

    for (const [change, reason] of [[{ mobile: syntheticMobile() }, 'mobile-changed'],
      [{ email: `moved.${hex()}@example.test` }, 'email-changed']] as const) {
      const device = await otherDevice(customer);
      try {
        expect((await readWith(device.api, device.token)).status()).toBe(200);
        const version = storedProfile(customer.username).profileVersion;
        const revoked = revokedFor(customer.username, reason);
        await expectProfile(await user.put(edit(user, version, change)), 200);

        await expectError(await readWith(device.api, device.token), 401, 'AUTHENTICATION_REQUIRED');
        expect(revokedFor(customer.username, reason)).toBeGreaterThan(revoked);
        expect((await user.profile()).username).toBe(customer.username);
      } finally {
        await device.api.dispose();
      }
    }
    // One change of both email and mobile revokes once, under the email reason.
    const device = await otherDevice(customer);
    try {
      const version = storedProfile(customer.username).profileVersion;
      const [byEmail, byMobile] = [revokedFor(customer.username, 'email-changed'), revokedFor(customer.username, 'mobile-changed')];
      await expectProfile(await user.put(edit(user, version, { mobile: syntheticMobile(), email: `both.${hex()}@example.test` })), 200);
      await expectError(await readWith(device.api, device.token), 401, 'AUTHENTICATION_REQUIRED');
      expect(revokedFor(customer.username, 'email-changed')).toBeGreaterThan(byEmail);
      expect(revokedFor(customer.username, 'mobile-changed')).toBe(byMobile);
    } finally {
      await device.api.dispose();
    }
  });

  test('E2E-11-23 a full name or date of birth change needs no password and signs out no session', t4, async ({ request }) => {
    const customer = syntheticCustomer();
    const user = await ProfileApi.register(request, customer);
    const device = await otherDevice(customer);
    try {
      const revoked = () => sessionStates(customer.username).filter((state) => state !== 'active');
      const before = revoked();
      await expectProfile(await user.put(rawEdit(user, 0, { fullName: 'Quiet Edit', email: customer.email, dateOfBirth: '1980-01-01' })), 200);
      expect((await readWith(device.api, device.token)).status()).toBe(200);
      expect(revoked()).toEqual(before);
    } finally {
      await device.api.dispose();
    }
  });

  test('E2E-11-24 two concurrent mobile changes from one version: one succeeds, one is STALE_UPDATE', t4, async ({ request }) => {
    const user = await ProfileApi.register(request);
    await user.bearer();
    const numbers = [syntheticMobile(), syntheticMobile()];

    const answers = await Promise.all(numbers.map((mobile) => user.put(edit(user, 0, { mobile }))));

    expect(answers.map((answer) => answer.status()).sort()).toEqual([200, 409]);
    await expectError(answers.find((answer) => answer.status() === 409)!, 409, 'STALE_UPDATE', copy.staleApi);
    const stored = storedProfile(user.user.username);
    expect(numbers).toContain(stored.mobile);
    expect(stored.profileVersion).toBe(1);
  });

  test('E2E-11-25 the removed mobile-change, verification, reset and authenticator routes run no handler', t4, async ({ request }) => {
    const customer = syntheticCustomer();
    const user = await ProfileApi.register(request, customer);
    const json = await user.headers({ 'Content-Type': 'application/json' });
    const newMobile = syntheticMobile();

    const attempts: [string, Promise<APIResponse>][] = [
      ['POST mobile-change', request.post(`${apiUrl}/api/user/me/mobile-change`, { headers: json, data: JSON.stringify({ mobile: newMobile }) })],
      ['DELETE mobile-change', request.delete(`${apiUrl}/api/user/me/mobile-change`, { headers: json })],
      ['POST mobile-change verify', request.post(`${apiUrl}/api/user/me/mobile-change/verify`, { headers: json, data: JSON.stringify({ code: '123456' }) })],
      ['POST email-verification', request.post(`${apiUrl}/api/user/me/email-verification`, { headers: json, data: '{}' })],
      ['POST email-verification confirm', request.post(`${apiUrl}/api/user/me/email-verification/confirm`, { headers: json, data: JSON.stringify({ code: '123456' }) })],
      ['POST password-reset request', request.post(`${apiUrl}/api/auth/password-reset/request`, { headers: json, data: JSON.stringify({ email: customer.email }) })],
      ['POST password-reset confirm', request.post(`${apiUrl}/api/auth/password-reset/confirm`, { headers: json, data: '{}' })],
      ['POST mfa enrollment', request.post(`${apiUrl}/api/auth/mfa/enrollment`, { headers: json, data: '{}' })],
      ['POST mfa verify', request.post(`${apiUrl}/api/auth/mfa/verify`, { headers: json, data: JSON.stringify({ code: '123456' }) })],
      ['PATCH profile', request.patch(`${apiUrl}${profilePath}`, { headers: json, data: JSON.stringify({ mobile: newMobile }) })],
      ['PUT /api/user/me', request.put(`${apiUrl}/api/user/me`, { headers: json, data: JSON.stringify({ mobile: newMobile }) })],
    ];
    // Only an answer that shows no handler ran is accepted: refused before dispatch by the deny-all rule (401 for a
    // path the Bearer filter does not cover, 403 for one it does) or no such path or method (404, 405). A 400, 409,
    // 415 or 5xx would mean a handler parsed the request, so the route exists.
    const noRoute: Record<number, string> = {
      401: 'AUTHENTICATION_REQUIRED', 403: 'ACCESS_DENIED', 404: 'NOT_FOUND', 405: 'METHOD_NOT_ALLOWED',
    };
    for (const [name, attempt] of attempts) {
      const answer = await attempt;
      expect(Object.keys(noRoute).map(Number), `${name} answered ${answer.status()}`).toContain(answer.status());
      await expectError(answer, answer.status(), noRoute[answer.status()]);
    }

    expect(storedProfile(customer.username)).toMatchObject({ mobile: customer.mobile, email: customer.email, profileVersion: 0 });
  });

  test('E2E-11-26 a closing account can be read but every edit is ACCOUNT_CLOSING, even from a stale screen', t4, async ({ request }) => {
    const customer = syntheticCustomer();
    const user = await ProfileApi.register(request, customer);
    const other = await registerByApi(request);
    const saved = await user.save({ fullName: 'Closing Soon', dateOfBirth: '1970-06-15' });
    const before = storedProfile(customer.username);

    setAccountState(customer.username, 'CLOSURE_REQUESTED');

    expect(await user.profile()).toEqual({ ...saved, accountState: 'CLOSURE_REQUESTED' });
    for (const body of [
      rawEdit(user, 1, { fullName: 'Changed Anyway', email: saved.email }),
      rawEdit(user, 0, { fullName: 'Stale Screen', email: saved.email }),
      { fullName: saved.fullName, email: saved.email, mobile: saved.mobile, dateOfBirth: saved.dateOfBirth, version: saved.version },
      rawEdit(user, 1, { fullName: 'Closing Soon', email: saved.email, dateOfBirth: '1899-12-31' }),
      edit(user, 1, { mobile: syntheticMobile() }),
      edit(user, 1, { mobile: other.mobile }),
    ]) {
      await expectError(await user.put(body), 409, 'ACCOUNT_CLOSING', copy.closingApi);
    }
    expect(storedProfile(customer.username)).toEqual({ ...before, accountState: 'CLOSURE_REQUESTED' });

    // Control: the same account in ACTIVE state accepts the edit, so the refusals came from the state alone.
    setAccountState(customer.username, 'ACTIVE');
    expect((await expectProfile(await user.put(edit(user, 1, { fullName: 'Changed Anyway' })), 200)).version).toBe(2);
  });

  test('E2E-11-27 every profile route needs a current session: missing, malformed and revoked tokens get 401', t4, async ({ request }) => {
    const customer = syntheticCustomer();
    await registerByApi(request, customer);
    const session = await apiRequest.newContext();
    try {
      const signedIn = await signInByApi(session, customer.username, customer.password);
      const { accessToken } = await signedIn.json() as { accessToken: string };
      const { csrfToken } = await (await session.get(`${apiUrl}/api/auth/csrf`)).json() as { csrfToken: string };
      expect((await session.post(`${apiUrl}/api/auth/logout`, { headers: { 'X-XSRF-TOKEN': csrfToken } })).status())
        .toBe(204);

      const attempts: Record<string, string>[] = [
        {}, { Authorization: 'Bearer not-a-token' }, { Authorization: `Bearer ${accessToken}` }];
      for (const headers of attempts) {
        for (const answer of await Promise.all(everyRoute(request, headers))) {
          await expectError(answer, 401, 'AUTHENTICATION_REQUIRED');
          expect(answer.headers()['www-authenticate']).toBe('Bearer');
        }
      }
    } finally {
      await session.dispose();
    }
    expect(storedProfile(customer.username)).toMatchObject({ fullName: null, mobile: customer.mobile, profileVersion: 0 });
  });

  test("E2E-11-28 one User's token never reads or changes another User's profile", t4, async ({ request }) => {
    const victim = await ProfileApi.register(request);
    await victim.save({ fullName: 'Victim Profile', email: `victim.${hex()}@example.test`, dateOfBirth: '1991-03-03' });
    const before = storedProfile(victim.user.username);
    const secrets = [victim.user.username, 'Victim Profile', before.email!, victim.user.mobile, before.id];

    await expectNoForeignProfile(request, await ProfileApi.register(request), before.id, victim.user.username, secrets);

    expect(storedProfile(victim.user.username)).toEqual(before);
    expect(await victim.profile()).toMatchObject({ fullName: 'Victim Profile', mobile: victim.user.mobile });
  });

  test('E2E-11-29 repeated wrong current passwords answer TOO_MANY_ATTEMPTS while other edits still save', t4, async ({ request }) => {
    const customer = syntheticCustomer();
    const user = await ProfileApi.register(request, customer);
    const wrong = `${customer.password}x`;

    // The test API keeps the default of five counted attempts per window.
    for (let attempt = 0; attempt < 5; attempt += 1) {
      await expectError(await user.put(edit(user, 0, { mobile: syntheticMobile(), currentPassword: wrong })), 400,
        'CURRENT_PASSWORD_INVALID', copy.currentPasswordApi);
    }
    // Locked: even the right password is refused for a contact change until the window passes.
    await expectError(await user.put(edit(user, 0, { mobile: syntheticMobile() })), 429, 'TOO_MANY_ATTEMPTS', copy.tooManyAttempts);
    await expectError(await user.put(edit(user, 0, { email: `locked.${hex()}@example.test` })), 429, 'TOO_MANY_ATTEMPTS');
    expect(storedProfile(customer.username)).toMatchObject({ mobile: customer.mobile, email: customer.email, profileVersion: 0 });

    // A name-only edit needs no password and is not limited.
    expect((await user.save({ fullName: 'Not Locked Out' })).version).toBe(1);
  });

  test('E2E-11-30 password-signed-in staff and DeliveryPersons edit their own profile', t4, async ({ request }) => {
    // Each holds only their staff role, with no CUSTOMER role: the profile routes admit every role (DECISIONS S6).
    const deliveryPerson = await registerByApi(request);
    grantRole(deliveryPerson.username, 'DELIVERY_PERSON');
    expect(storedRoles(deliveryPerson.username)).toEqual(['DELIVERY_PERSON']);
    const delivery = ProfileApi.forUser(request, deliveryPerson);

    // Each staff session has its own refresh cookie and renews as its token ages.
    const admin = await staffOnOwnSession('ADMIN');
    let moderator: ProfileApi | undefined;
    try {
      moderator = await staffOnOwnSession('MODERATOR');
      expect(storedRoles(admin.user.username)).toEqual(['ADMIN']);
      expect(storedRoles(moderator.user.username)).toEqual(['MODERATOR']);

      for (const user of [admin, moderator, delivery]) {
        expect((await user.profile()).username).toBe(user.user.username);
        expect((await user.save({ fullName: 'Staff Member' })).fullName).toBe('Staff Member');
        const newMobile = syntheticMobile();
        expect((await user.save({ mobile: newMobile })).mobile).toBe(newMobile);
        expect(storedProfile(user.user.username)).toMatchObject({ fullName: 'Staff Member', mobile: newMobile, profileVersion: 2 });
      }
    } finally {
      await admin.api.dispose();
      await moderator?.api.dispose();
    }
  });

  test('E2E-11-31 CORS preflights allow GET and PUT from the storefront origin only', t4, async ({ request }) => {
    const preflight = (method: string, origin = frontendUrl) => request.fetch(`${apiUrl}${profilePath}`, {
      method: 'OPTIONS',
      headers: { Origin: origin, 'Access-Control-Request-Method': method,
        'Access-Control-Request-Headers': 'authorization,content-type' },
    });

    for (const method of ['GET', 'PUT']) {
      const answer = await preflight(method);
      expect(answer.status(), method).toBe(200);
      expect(answer.headers()['access-control-allow-origin']).toBe(frontendUrl);
      expect(answer.headers()['access-control-allow-methods'].split(/\s*,\s*/)).toContain(method);
    }
    expect((await preflight('PUT', frontendUrl.replace('127.0.0.1', 'localhost'))).status()).toBe(403);
  });

  test('E2E-11-32 profile edits and contact changes rewrite no other table and never the username (R1)', t4, async ({ request }) => {
    const customer: Customer = syntheticCustomer();
    const user = await ProfileApi.register(request, customer);
    await user.bearer();
    const before = tableFingerprints(profileWritableTables);

    const steps: (() => Promise<unknown>)[] = [
      async () => expectProfile(await user.put(edit(user, 0, { fullName: 'Regression Check', email: `r1.${hex()}@example.test`,
        dateOfBirth: '1988-08-08' })), 200),
      async () => expectProfile(await user.put(edit(user, 1, { mobile: syntheticMobile() })), 200),
      async () => expectError(await user.put(edit(user, 2, { mobile: syntheticMobile(), currentPassword: 'not-the-password' })),
        400, 'CURRENT_PASSWORD_INVALID'),
      async () => expectProfile(await user.put(edit(user, 2, { fullName: null })), 200),
    ];
    for (const step of steps) {
      await step();
      expect(storedProfile(customer.username).username).toBe(customer.username);
    }

    expect(tableFingerprints(profileWritableTables)).toEqual(before);
  });

  test("E2E-11-49 a Moderator and an Admin, each holding only their staff role, edit their own profile and never reach a Customer's",
    t4, async ({ request }) => {
      const victim = await ProfileApi.register(request);
      await victim.save({ fullName: 'Customer Profile', email: `customer.${hex()}@example.test`, dateOfBirth: '1992-04-04' });
      const before = storedProfile(victim.user.username);
      const secrets = [victim.user.username, 'Customer Profile', before.email!, victim.user.mobile, before.id];

      for (const role of ['MODERATOR', 'ADMIN'] as const) {
        // The staff role inherits the Customer's features, but the profile routes still act only on the caller.
        const staff = await staffOnOwnSession(role);
        try {
          expect(storedRoles(staff.user.username)).toEqual([role]);
          expect((await staff.save({ fullName: `${role} Member` })).fullName).toBe(`${role} Member`);
          await expectNoForeignProfile(request, staff, before.id, victim.user.username, secrets);
        } finally {
          await staff.api.dispose();
        }
      }

      expect(storedProfile(victim.user.username)).toEqual(before);
    });

  test('E2E-11-50 registration applies the identifier formats: username 3-20, mobile 11 digits, the email subset', t2, async ({ request }) => {
    const longest = { ...syntheticCustomer(), username: `u${hex()}${'z'.repeat(11)}` };
    expect(longest.username).toHaveLength(20);
    await registerByApi(request, longest);
    expect((await signInByApi(request, longest.username, longest.password)).status()).toBe(200);

    const refused: Partial<Customer>[] = [
      { username: `u${hex()}${'z'.repeat(12)}` },
      { username: `u${hex()}@x` },
      { username: syntheticDigits(11) },
      { mobile: syntheticDigits(10) },
      { mobile: syntheticDigits(12) },
      { mobile: `+88${syntheticDigits(11)}` },
      { mobile: `${syntheticDigits(10)}x` },
      { mobile: '0171-2345678' },
      { email: emailOfLength(255) },
      { email: `${hex()}${'l'.repeat(57)}@example.test` },
      { email: `a..${hex()}@example.test` },
      { email: `"q${hex()}"@example.test` },
      { email: `u${hex()}@[127.0.0.1]` },
      { email: `u${hex()}@localhost` },
    ];
    expect(refused[0].username).toHaveLength(21);
    refused.push({ mobile: bengaliOf(syntheticDigits(12)) });
    for (const fields of refused) {
      const customer = { ...syntheticCustomer(), ...fields };
      await expectError(await postRegistration(request, customer), 400, 'INVALID_REQUEST');
      // Nothing was created: neither the attempted username nor the valid parts of the attempt sign in.
      for (const identifier of [customer.username, customer.email]) {
        await expectError(await signInByApi(request, identifier, customer.password), 401, 'AUTHENTICATION_FAILED');
      }
    }

    // Ticket 65 (plan 4.6, case 8): eleven Bengali digits are a valid mobile once normalised. Registration succeeds,
    // the stored mobile is Latin and the account signs in (by its username and by the Latin mobile).
    const latinMobile = freshMobile();
    const bengali = await registerByApi(request, { ...syntheticCustomer(), mobile: bengaliOf(latinMobile) });
    expect(storedProfile(bengali.username).mobile).toBe(latinMobile);
    expect((await signInByApi(request, bengali.username, bengali.password)).status()).toBe(200);
    expect((await signInByApi(request, latinMobile, bengali.password)).status()).toBe(200);
  });

  test("E2E-11-51 no identifier can take another kind's value: usernames, mobiles and emails never collide", t4, async ({ request }) => {
    // A username has a letter and no @, a mobile is 11 digits and an email has an @ (P12), so each refusal is a
    // format refusal (400), never a duplicate check (409): the formats alone make the collision impossible.
    const owner = await ProfileApi.register(request);
    const { username, mobile, email } = owner.user;
    const user = await ProfileApi.register(request);

    for (const value of [username, email]) {
      await expectError(await user.put(edit(user, 0, { mobile: value })), 400, 'INVALID_REQUEST');
      await expectError(await postRegistration(request, { ...syntheticCustomer(), mobile: value }), 400, 'INVALID_REQUEST');
    }
    for (const value of [mobile, email]) {
      await expectError(await postRegistration(request, { ...syntheticCustomer(), username: value }), 400, 'INVALID_REQUEST');
    }
    for (const value of [username, mobile]) {
      await expectError(await user.put(edit(user, 0, { email: value })), 400, 'INVALID_REQUEST');
      await expectError(await postRegistration(request, { ...syntheticCustomer(), email: value }), 400, 'INVALID_REQUEST');
    }
    expect(storedProfile(user.user.username)).toMatchObject({ email: user.user.email, mobile: user.user.mobile, profileVersion: 0 });

    // Each of the owner's identifiers still names only the owner.
    for (const identifier of [username, mobile, email]) {
      const signedIn = await signInByApi(request, identifier, owner.user.password);
      expect(signedIn.status()).toBe(200);
      expect((await signedIn.json() as { user: { username: string } }).user.username).toBe(username);
    }
  });
});
