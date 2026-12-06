import { randomBytes, randomUUID } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { expect, request as apiRequest, test, type APIRequestContext, type APIResponse } from '@playwright/test';
import {
  checkResultKeys, codePattern, completeRecovery, completionPath, expectRecoveryError, expireLiveCode, historyKeys,
  liveCode, newPassword, otherCode, overviewKeys, passwordAttemptRow, passwordFingerprint, recordCheck,
  recoveryAuditRows, recoveryCheckRows, recoveryErrorMessages, recoveryOverview, recoveryPath, recoveryTarget,
  uuidPattern, type CheckResult, type Eligibility, type RecoveryMethod, type RecoveryOutcome, type RecoveryOverview,
  type RecoveryTarget,
} from './accountRecoverySupport';
import { apiCustomer, apiStaff, apiSuperAdmin, errorMessages, storedRoles, type ApiActor, type StaffRole } from './apiSession';
import { copy, expectNoStore, ProfileApi, storedProfile, syntheticMobile } from './profileSupport';
import { accessTokenLifetimeMs, apiUrl, removeRole, sessionStates, tableFingerprints } from './testApi';

/**
 * Ticket 07 at the API (e2e plan T4, E2E-07-20 to 27): the Admin recovery read and check routes and the public
 * completion route of plan §0 and §4, called directly against the test API without the pages. Each test makes its own
 * synthetic Users; a recovery target has a full name, a date of birth and one saved address. Written test-first: until
 * T4 wires the routes, every test fails on its first recovery status assertion. Codes and passwords are never printed;
 * assertion messages name the step.
 */
const t4 = { tag: ['@t07', '@t07-T4'] };

const opened: ApiActor[] = [];

test.afterEach(async () => {
  for (const actor of opened.splice(0)) await actor.session.dispose();
});

function tracked(actor: ApiActor): ApiActor {
  opened.push(actor);
  return actor;
}

/** A signed-in staff member (or the run's new Super Admin) and their User id. */
async function staffMember(api: APIRequestContext, role: StaffRole | 'SUPER_ADMIN'): Promise<ApiActor & { id: string }> {
  const actor = tracked(role === 'SUPER_ADMIN' ? await apiSuperAdmin(api) : await apiStaff(api, role));
  return Object.assign(actor, { id: storedProfile(actor.user.username).id });
}

function wrongPassword(actor: ApiActor): string {
  return `${actor.user.password}-wrong`;
}

/** A check with the Admin's own correct password; the status must be 200. */
async function checked(admin: ApiActor, targetId: string, outcome: RecoveryOutcome = 'VERIFIED',
  method: RecoveryMethod = 'VIDEO_CALL', commandId?: string): Promise<CheckResult> {
  const response = await recordCheck(admin.session, targetId, { method, outcome, password: admin.user.password, commandId });
  expect(response.status(), `the ${outcome} check status`).toBe(200);
  return await response.json() as CheckResult;
}

/** A confirmed check that issues a code; returns the code in display form. */
async function issueCode(admin: ApiActor, target: RecoveryTarget): Promise<string> {
  const result = await checked(admin, target.id);
  expect(codePattern.test(result.recoveryCode ?? ''), 'the issued code has the display form').toBe(true);
  return result.recoveryCode!;
}

async function overview(admin: ApiActor, userId: string): Promise<RecoveryOverview> {
  const response = await recoveryOverview(admin.session, userId);
  expect(response.status(), 'the recovery overview status').toBe(200);
  expectNoStore(response);
  return await response.json() as RecoveryOverview;
}

/**
 * A body as raw bytes: Playwright replaces a JSON-typed string that does not parse with its JSON string literal, so a
 * malformed-JSON case must be sent as a `Buffer`. Strings are sent as they are; other values as JSON.
 */
function rawBody(data: unknown): Buffer {
  return Buffer.from(typeof data === 'string' ? data : JSON.stringify(data), 'utf8');
}

/** A raw completion body (any shape) sent anonymously as JSON, or with `contentType`. */
function postCompletion(api: APIRequestContext, data: unknown, contentType = 'application/json'): Promise<APIResponse> {
  return api.post(`${apiUrl}${completionPath}`, { headers: { 'Content-Type': contentType }, data: rawBody(data) });
}

/** A raw Admin check body (any shape) sent as JSON, or with `contentType`. */
function postCheck(admin: ApiActor, userId: string, data: unknown, contentType = 'application/json'): Promise<APIResponse> {
  return admin.session.call('POST', recoveryPath(userId), { headers: { 'Content-Type': contentType }, data: rawBody(data) });
}

/** A check result without its code, safe to print when an assertion fails. */
function withoutCode(result: CheckResult): Omit<CheckResult, 'recoveryCode'> {
  const rest: Partial<CheckResult> = { ...result };
  delete rest.recoveryCode;
  return rest as Omit<CheckResult, 'recoveryCode'>;
}

function wrongCodes(username: string): number {
  return liveCode(username)?.wrongCodes ?? 0;
}

function currentPasswordFailures(username: string): number {
  return recoveryAuditRows(username).filter(({ eventType }) => eventType === 'CURRENT_PASSWORD_FAILED').length;
}

function credentials(username: string): { fingerprint: string; sessions: string[] } {
  return { fingerprint: passwordFingerprint(username), sessions: sessionStates(username) };
}

// ---------------------------------------------------------------------------------------------------------------------
// T4: API contract
// ---------------------------------------------------------------------------------------------------------------------

test('E2E-07-20 who may use the routes (R1 at the API)', t4, async ({ request }) => {
  const target = await recoveryTarget(request);
  const path = recoveryPath(target.id);
  const body = (password: string) => ({ commandId: randomUUID(), method: 'IN_PERSON', outcome: 'NOT_VERIFIED', password });
  type Caller = (method: 'GET' | 'POST', data?: unknown) => Promise<APIResponse>;
  const both = async (call: Caller, password: string, status: number, code: keyof typeof errorMessages) => {
    await expectRecoveryError(await call('GET'), status, code, errorMessages[code]);
    await expectRecoveryError(await call('POST', body(password)), status, code, errorMessages[code]);
  };

  await test.step('anonymous, an invalid Bearer token and a signed-out Admin token: 401', async () => {
    await both((method, data) => request.fetch(`${apiUrl}${path}`, { method, data }), 'Synthetic-unused-1', 401,
      'AUTHENTICATION_REQUIRED');
    await both((method, data) => request.fetch(`${apiUrl}${path}`,
      { method, data, headers: { Authorization: 'Bearer not-a-real-token' } }), 'Synthetic-unused-1', 401,
    'AUTHENTICATION_REQUIRED');
    const signedOut = await staffMember(request, 'ADMIN');
    const token = signedOut.session.accessToken;
    const csrf = await signedOut.session.call('GET', '/api/auth/csrf', { token: null });
    const { csrfToken } = await csrf.json() as { csrfToken: string };
    expect((await signedOut.session.call('POST', '/api/auth/logout',
      { token: null, headers: { 'X-XSRF-TOKEN': csrfToken } })).status(), 'the Admin signs out').toBe(204);
    expect(signedOut.session.tokenAgeMs(), 'the signed-out token is still inside its lifetime')
      .toBeLessThan(accessTokenLifetimeMs - 1_000);
    await both((method, data) => signedOut.session.call(method, path, { token, data }), signedOut.user.password, 401,
      'AUTHENTICATION_REQUIRED');
  });

  await test.step('a Customer, a DeliveryPerson and a Moderator who used the staff catalog: 403', async () => {
    const customer = tracked(await apiCustomer(request));
    const deliveryPerson = await staffMember(request, 'DELIVERY_PERSON');
    const moderator = await staffMember(request, 'MODERATOR');
    expect((await moderator.session.call('GET', '/api/staff/products')).status(), 'the Moderator reads the staff catalog')
      .toBe(200);
    for (const actor of [customer, deliveryPerson, moderator]) {
      await both((method, data) => actor.session.call(method, path, { data }), actor.user.password, 403, 'ACCESS_DENIED');
    }
  });

  await test.step('an Admin and the Super Admin: 200', async () => {
    for (const admin of [await staffMember(request, 'ADMIN'), await staffMember(request, 'SUPER_ADMIN')]) {
      expect((await overview(admin, target.id)).eligibility).toBe('ELIGIBLE');
      expect((await checked(admin, target.id, 'NOT_VERIFIED', 'IN_PERSON')).outcome).toBe('NOT_VERIFIED');
    }
  });

  await test.step('completion is public: no CSRF token, and an invalid Bearer token is ignored', async () => {
    const admin = await staffMember(request, 'ADMIN');
    const anonymous = await apiRequest.newContext();
    try {
      const first = await completeRecovery(anonymous, { username: target.user.username, recoveryCode: await issueCode(admin, target),
        newPassword: newPassword() });
      expect(first.status(), 'anonymous completion without a CSRF token').toBe(204);
      const second = await anonymous.post(`${apiUrl}${completionPath}`, {
        headers: { Authorization: 'Bearer not-a-real-token' },
        data: { username: target.user.username, recoveryCode: await issueCode(admin, target), newPassword: newPassword() },
      });
      expect(second.status(), 'completion with an invalid Bearer token').toBe(204);
    } finally { await anonymous.dispose(); }
  });

  await test.step('an Admin whose role is removed between two calls: 403 on the next one', async () => {
    const admin = await staffMember(request, 'ADMIN');
    expect((await overview(admin, target.id)).eligibility).toBe('ELIGIBLE');
    const rows = recoveryCheckRows(target.user.username).length;
    removeRole(admin.user.username, 'ADMIN');
    await expectRecoveryError(await recordCheck(admin.session, target.id,
      { method: 'VIDEO_CALL', outcome: 'VERIFIED', password: admin.user.password }), 403, 'ACCESS_DENIED',
    errorMessages.ACCESS_DENIED);
    expect(recoveryCheckRows(target.user.username), 'no check row after the refusal').toHaveLength(rows);
  });
});

test('E2E-07-21 strict input and bounded errors', t4, async ({ request }) => {
  const admin = await staffMember(request, 'ADMIN');
  const target = await recoveryTarget(request);
  const code = await issueCode(admin, target);
  const username = target.user.username;
  const rows = recoveryCheckRows(username).length;
  const codesBefore = wrongCodes(username);
  const attemptsBefore = passwordAttemptRow(admin.user.username);
  const invalid = (response: APIResponse) => expectRecoveryError(response, 400, 'INVALID_REQUEST', errorMessages.INVALID_REQUEST);

  await test.step('Admin POST: key, type, enum, step-up, JSON, password and size cases answer 400', async () => {
    // A wrong password throughout: a body that reached the password check would count an attempt.
    const base = { commandId: randomUUID(), method: 'VIDEO_CALL', outcome: 'VERIFIED', password: wrongPassword(admin) };
    const omit = (key: keyof typeof base) => Object.fromEntries(Object.entries(base).filter(([name]) => name !== key));
    const bodies: unknown[] = [
      { ...base, note: 'extra' },
      omit('commandId'), omit('method'), omit('outcome'), omit('password'),
      { ...base, commandId: 42 }, { ...base, method: ['VIDEO_CALL'] }, { ...base, outcome: true }, { ...base, password: 123456 },
      { ...base, commandId: 'not-a-uuid' }, { ...base, method: 'PHONE_CALL' }, { ...base, outcome: 'MAYBE' },
      { ...base, otp: '123456' }, { ...base, authenticatorCode: '123456' },
      { ...base, password: '' }, { ...base, password: '   ' }, { ...base, password: 'p'.repeat(129) },
      '{"commandId":', `${JSON.stringify(base).slice(0, -1)}${' '.repeat(17 * 1024)}}`,
    ];
    for (const data of bodies) await invalid(await postCheck(admin, target.id, data));
    await invalid(await postCheck(admin, target.id, JSON.stringify(base), 'text/plain'));
  });

  await test.step('completion: key, type, size, username, code and password cases answer 400; non-JSON 415', async () => {
    const base = { username, recoveryCode: otherCode(code), newPassword: newPassword() };
    const omit = (key: keyof typeof base) => Object.fromEntries(Object.entries(base).filter(([name]) => name !== key));
    const bodies: unknown[] = [
      { ...base, note: 'extra' },
      omit('username'), omit('recoveryCode'), omit('newPassword'),
      { ...base, username: 42 }, { ...base, recoveryCode: 123456789012 }, { ...base, newPassword: ['secret-value'] },
      { ...base, otp: '123456' }, { ...base, authenticatorCode: '123456' },
      '{"username":', `${JSON.stringify(base).slice(0, -1)}${' '.repeat(17 * 1024)}}`,
      { ...base, username: '' }, { ...base, username: '   ' }, { ...base, username: 'u'.repeat(51) },
      { ...base, recoveryCode: otherCode().replace(/-/g, '').slice(0, 11) },
      { ...base, recoveryCode: `${otherCode().replace(/-/g, '')}A` },
      { ...base, recoveryCode: `U${otherCode().replace(/-/g, '').slice(1)}` },
      { ...base, newPassword: 'p'.repeat(5) }, { ...base, newPassword: 'p'.repeat(31) },
    ];
    for (const data of bodies) await invalid(await postCompletion(request, data));
    await expectRecoveryError(await postCompletion(request, JSON.stringify(base), 'text/plain'), 415, 'INVALID_REQUEST',
      errorMessages.INVALID_REQUEST);
  });

  await test.step('a path id that is not a UUID answers 400; an unknown User 404 on GET and POST', async () => {
    await invalid(await recoveryOverview(admin.session, 'not-a-uuid'));
    await invalid(await recordCheck(admin.session, 'not-a-uuid',
      { method: 'VIDEO_CALL', outcome: 'VERIFIED', password: wrongPassword(admin) }));
    const unknown = randomUUID();
    await expectRecoveryError(await recoveryOverview(admin.session, unknown), 404, 'NOT_FOUND', errorMessages.NOT_FOUND);
    await expectRecoveryError(await recordCheck(admin.session, unknown,
      { method: 'VIDEO_CALL', outcome: 'VERIFIED', password: wrongPassword(admin) }), 404, 'NOT_FOUND', errorMessages.NOT_FOUND);
  });

  expect(recoveryCheckRows(username), 'no new check row').toHaveLength(rows);
  expect(wrongCodes(username), 'the live code counted no wrong code').toBe(codesBefore);
  expect(passwordAttemptRow(admin.user.username), 'the Admin password counter has not moved').toEqual(attemptsBefore);
});

test('E2E-07-22 the Admin password step-up and its limit', t4, async ({ request }) => {
  const admin = await staffMember(request, 'ADMIN');
  const other = await staffMember(request, 'ADMIN');
  const target = await recoveryTarget(request);
  const username = target.user.username;
  const targetAttempts = passwordAttemptRow(username);
  const wrong = (outcome: RecoveryOutcome) => recordCheck(admin.session, target.id,
    { method: 'VIDEO_CALL', outcome, password: wrongPassword(admin) });

  await test.step('a wrong password, with either outcome, is refused, counted and audited once', async () => {
    for (const [index, outcome] of (['VERIFIED', 'NOT_VERIFIED'] as const).entries()) {
      await expectRecoveryError(await wrong(outcome), 400, 'CURRENT_PASSWORD_INVALID', copy.currentPasswordApi);
      expect(recoveryCheckRows(username), `no check row after wrong password ${index + 1}`).toEqual([]);
      expect(liveCode(username), `no code after wrong password ${index + 1}`).toBeNull();
      expect(passwordAttemptRow(admin.user.username)?.attempts, `wrong password ${index + 1} is counted`).toBe(index + 1);
      expect(currentPasswordFailures(admin.user.username), `wrong password ${index + 1} is audited`).toBe(index + 1);
    }
  });

  await test.step('the correct password then succeeds and clears the attempt row', async () => {
    await issueCode(admin, target);
    expect(passwordAttemptRow(admin.user.username), 'the attempt row is cleared').toBeNull();
  });

  await test.step('after five wrong passwords the correct one answers 429; a second Admin is unaffected', async () => {
    for (let attempt = 0; attempt < 5; attempt += 1) {
      await expectRecoveryError(await wrong('VERIFIED'), 400, 'CURRENT_PASSWORD_INVALID', copy.currentPasswordApi);
    }
    const rows = recoveryCheckRows(username).length;
    await expectRecoveryError(await recordCheck(admin.session, target.id,
      { method: 'VIDEO_CALL', outcome: 'VERIFIED', password: admin.user.password }), 429, 'TOO_MANY_ATTEMPTS',
    errorMessages.TOO_MANY_ATTEMPTS);
    expect(recoveryCheckRows(username), 'no check row while locked out').toHaveLength(rows);
    expect((await checked(other, target.id, 'NOT_VERIFIED', 'IN_PERSON')).outcome).toBe('NOT_VERIFIED');
  });

  await test.step('the counter is shared with Ticket 11: the Admin’s own contact change answers 429', async () => {
    const own = ProfileApi.forUser(request, admin.user);
    const profile = await own.profile();
    await expectRecoveryError(await own.put({ fullName: profile.fullName, email: profile.email, mobile: syntheticMobile(),
      dateOfBirth: profile.dateOfBirth, version: profile.version, currentPassword: admin.user.password }), 429,
    'TOO_MANY_ATTEMPTS', errorMessages.TOO_MANY_ATTEMPTS);
  });

  expect(passwordAttemptRow(username), 'the target Customer’s current-password row is unchanged').toEqual(targetAttempts);
});

test('E2E-07-23 targets that can’t be recovered are refused before the password is counted', t4, async ({ request }) => {
  const admin = await staffMember(request, 'ADMIN');
  const customer = await recoveryTarget(request);
  // One counted wrong password first, so "unchanged" is a real row, not an absent one.
  await expectRecoveryError(await recordCheck(admin.session, customer.id,
    { method: 'VIDEO_CALL', outcome: 'VERIFIED', password: wrongPassword(admin) }), 400, 'CURRENT_PASSWORD_INVALID',
  copy.currentPasswordApi);
  const attempts = passwordAttemptRow(admin.user.username);
  expect(attempts?.attempts, 'the seeded wrong password is counted').toBe(1);
  const failures = currentPasswordFailures(admin.user.username);

  const targets: { label: string; actor: ApiActor & { id: string }; eligibility: Eligibility }[] = [
    { label: 'the Admin’s own account', actor: admin, eligibility: 'SELF' },
    { label: 'a DeliveryPerson', actor: await staffMember(request, 'DELIVERY_PERSON'), eligibility: 'NOT_CUSTOMER' },
    { label: 'a Moderator', actor: await staffMember(request, 'MODERATOR'), eligibility: 'NOT_CUSTOMER' },
    { label: 'another Admin', actor: await staffMember(request, 'ADMIN'), eligibility: 'NOT_CUSTOMER' },
    { label: 'the Super Admin', actor: await staffMember(request, 'SUPER_ADMIN'), eligibility: 'NOT_CUSTOMER' },
  ];
  for (const { label, actor, eligibility } of targets) {
    await test.step(label, async () => {
      const name = actor.user.username;
      const before = { roles: storedRoles(name), ...credentials(name) };
      for (const password of [admin.user.password, wrongPassword(admin)]) {
        await expectRecoveryError(await recordCheck(admin.session, actor.id, { method: 'VIDEO_CALL', outcome: 'VERIFIED', password }),
          409, 'RECOVERY_REFUSED', recoveryErrorMessages.RECOVERY_REFUSED);
      }
      expect(passwordAttemptRow(admin.user.username), 'the Admin attempt row is unchanged').toEqual(attempts);
      expect(currentPasswordFailures(admin.user.username), 'no CURRENT_PASSWORD_FAILED row').toBe(failures);
      expect(recoveryCheckRows(name), 'no check row').toEqual([]);
      expect(isDeepStrictEqual({ roles: storedRoles(name), ...credentials(name) }, before),
        'role, sessions and password unchanged').toBe(true);
      expect((await overview(admin, actor.id)).eligibility).toBe(eligibility);
    });
  }

  await test.step('an eligible Customer in the same test gets 200', async () => {
    expect((await overview(admin, customer.id)).eligibility).toBe('ELIGIBLE');
    await issueCode(admin, customer);
  });
});

test('E2E-07-24 completion failures share one generic answer', t4, async ({ request }) => {
  const admin = await staffMember(request, 'ADMIN');
  const bodies: { code: string; message: string }[] = [];

  /** One failing case: the generic 400, and no password or session change for `subjects`. */
  async function fails(subjects: string[], completion: { username: string; recoveryCode: string }): Promise<void> {
    const before = subjects.map(credentials);
    const body = await expectRecoveryError(await completeRecovery(request, { ...completion, newPassword: newPassword() }), 400,
      'RECOVERY_CODE_INVALID', recoveryErrorMessages.RECOVERY_CODE_INVALID);
    bodies.push({ code: body.code, message: body.message });
    expect(isDeepStrictEqual(subjects.map(credentials), before), 'no password or session changed').toBe(true);
  }

  await test.step('1. an unknown username', async () => {
    await fails([], { username: `ghost.${randomBytes(4).toString('hex')}`, recoveryCode: otherCode() });
  });

  await test.step('2. a known Customer without a code', async () => {
    const known = await recoveryTarget(request);
    await fails([known.user.username], { username: known.user.username, recoveryCode: otherCode() });
    expect(liveCode(known.user.username)).toBeNull();
  });

  await test.step('3. a Moderator’s username', async () => {
    const moderator = await staffMember(request, 'MODERATOR');
    await fails([moderator.user.username], { username: moderator.user.username, recoveryCode: otherCode() });
  });

  const wrongTarget = await recoveryTarget(request);
  const wrongTargetCode = await issueCode(admin, wrongTarget);
  await test.step('4. a wrong code raises the live code’s wrong-code count by one', async () => {
    await fails([wrongTarget.user.username], { username: wrongTarget.user.username, recoveryCode: otherCode(wrongTargetCode) });
    expect(wrongCodes(wrongTarget.user.username)).toBe(1);
  });

  await test.step('5. an expired code', async () => {
    const expired = await recoveryTarget(request);
    const expiredCode = await issueCode(admin, expired);
    expireLiveCode(expired.user.username);
    expect((await overview(admin, expired.id)).pendingCodeExpiresAt, 'an expired code is not pending').toBeNull();
    await fails([expired.user.username], { username: expired.user.username, recoveryCode: expiredCode });
    expect(wrongCodes(expired.user.username), 'no wrong code counted').toBe(0);
  });

  await test.step('6. a used code', async () => {
    const used = await recoveryTarget(request);
    const usedCode = await issueCode(admin, used);
    expect((await completeRecovery(request, { username: used.user.username, recoveryCode: usedCode, newPassword: newPassword() }))
      .status(), 'the first use completes').toBe(204);
    await fails([used.user.username], { username: used.user.username, recoveryCode: usedCode });
    expect(liveCode(used.user.username), 'no live code after use').toBeNull();
  });

  const replaced = await recoveryTarget(request);
  const replacedCode = await issueCode(admin, replaced);
  const newerCode = await issueCode(admin, replaced);
  await test.step('7. a code replaced by a newer confirmed check counts against the newer code', async () => {
    await fails([replaced.user.username], { username: replaced.user.username, recoveryCode: replacedCode });
    expect(wrongCodes(replaced.user.username)).toBe(1);
  });

  const first = await recoveryTarget(request);
  const second = await recoveryTarget(request);
  const firstCode = await issueCode(admin, first);
  const secondCode = await issueCode(admin, second);
  await test.step('8. Customer A’s code sent with Customer B’s username counts against B’s code', async () => {
    await fails([first.user.username, second.user.username], { username: second.user.username, recoveryCode: firstCode });
    expect(wrongCodes(second.user.username)).toBe(1);
    expect(wrongCodes(first.user.username)).toBe(0);
  });

  await test.step('9. A’s right code with A’s mobile, then A’s email, as the username', async () => {
    for (const identifier of [first.user.mobile, first.user.email]) {
      await fails([first.user.username], { username: identifier, recoveryCode: firstCode });
    }
    expect(wrongCodes(first.user.username), 'completion looks up by username only').toBe(0);
  });

  expect(bodies, 'ten generic answers for the nine cases (case 9 sends two)').toHaveLength(10);
  for (const body of bodies) expect(body, 'the same body apart from requestId').toEqual(bodies[0]);

  await test.step('afterwards each live code still completes for its own account', async () => {
    for (const [target, recoveryCode] of [[wrongTarget, wrongTargetCode], [replaced, newerCode], [first, firstCode],
      [second, secondCode]] as const) {
      const before = passwordFingerprint(target.user.username);
      expect((await completeRecovery(request, { username: target.user.username, recoveryCode, newPassword: newPassword() }))
        .status(), 'the live code completes').toBe(204);
      expect(passwordFingerprint(target.user.username) !== before, 'the password changed').toBe(true);
    }
  });
});

test('E2E-07-25 five wrong codes void a code', t4, async ({ request }) => {
  const admin = await staffMember(request, 'ADMIN');
  const x = await recoveryTarget(request);
  const y = await recoveryTarget(request);
  const xCode = await issueCode(admin, x);
  const yCode = await issueCode(admin, y);
  const generic = (response: APIResponse) => expectRecoveryError(response, 400, 'RECOVERY_CODE_INVALID',
    recoveryErrorMessages.RECOVERY_CODE_INVALID);

  await test.step('Customer X: four wrong codes, then the right code completes', async () => {
    for (let attempt = 0; attempt < 4; attempt += 1) {
      await generic(await completeRecovery(request,
        { username: x.user.username, recoveryCode: otherCode(xCode), newPassword: newPassword() }));
    }
    expect(wrongCodes(x.user.username), 'four wrong codes counted').toBe(4);
    expect((await completeRecovery(request, { username: x.user.username, recoveryCode: xCode, newPassword: newPassword() }))
      .status(), 'the right code completes').toBe(204);
  });

  await test.step('Customer Y: five wrong codes void the code, so the right one is refused', async () => {
    const fingerprint = passwordFingerprint(y.user.username);
    for (let attempt = 0; attempt < 5; attempt += 1) {
      await generic(await completeRecovery(request,
        { username: y.user.username, recoveryCode: otherCode(yCode), newPassword: newPassword() }));
    }
    await generic(await completeRecovery(request, { username: y.user.username, recoveryCode: yCode, newPassword: newPassword() }));
    expect(passwordFingerprint(y.user.username) === fingerprint, 'Y’s password is unchanged').toBe(true);
    const rows = recoveryCheckRows(y.user.username);
    expect(rows, 'one check row for Y').toHaveLength(1);
    expect(rows[0], 'the voided code').toMatchObject({ codeHashIsNull: true, completedAt: null });
    expect(recoveryAuditRows(y.user.username).filter(({ eventType }) => eventType === 'ACCOUNT_RECOVERY_CODE_FAILED'),
      'five ACCOUNT_RECOVERY_CODE_FAILED rows').toHaveLength(5);
  });
});

test('E2E-07-26 exact projections, history bound and read-only GET', t4, async ({ request }) => {
  const admin = await staffMember(request, 'ADMIN');
  const target = await recoveryTarget(request);
  const ids: string[] = [];
  const isoTime = (value: unknown) => typeof value === 'string' && !Number.isNaN(Date.parse(value));

  let code = '';
  let codeExpiresAt = '';
  await test.step('the check results have exactly their keys', async () => {
    const response = await recordCheck(admin.session, target.id,
      { method: 'IN_PERSON', outcome: 'NOT_VERIFIED', password: admin.user.password });
    expect(response.status(), 'the not-verified check status').toBe(200);
    expectNoStore(response);
    const notVerified = await response.json() as CheckResult;
    expect(Object.keys(notVerified).sort()).toEqual(checkResultKeys);
    expect(notVerified.recoveryCode === null, 'the not-verified result has no code').toBe(true);
    expect(withoutCode(notVerified)).toMatchObject({ method: 'IN_PERSON', outcome: 'NOT_VERIFIED',
      username: target.user.username, codeExpiresAt: null, replayed: false });
    expect(uuidPattern.test(notVerified.checkId) && isoTime(notVerified.recordedAt), 'id and time').toBe(true);
    ids.push(notVerified.checkId);

    const verified = await checked(admin, target.id);
    expect(Object.keys(verified).sort()).toEqual(checkResultKeys);
    expect(withoutCode(verified)).toMatchObject({ method: 'VIDEO_CALL', outcome: 'VERIFIED',
      username: target.user.username, replayed: false });
    expect(codePattern.test(verified.recoveryCode ?? ''), 'the code has the display form').toBe(true);
    expect(Date.parse(verified.codeExpiresAt ?? '') - Date.parse(verified.recordedAt), 'the code lives 30 minutes')
      .toBe(30 * 60 * 1000);
    ids.push(verified.checkId);
    code = verified.recoveryCode!;
    codeExpiresAt = verified.codeExpiresAt!;
  });

  await test.step('the overview and its rows have exactly their keys and no contact, hash or code', async () => {
    const response = await recoveryOverview(admin.session, target.id);
    expect(response.status(), 'the overview status').toBe(200);
    expectNoStore(response);
    const text = await response.text();
    const read = JSON.parse(text) as RecoveryOverview;
    expect(Object.keys(read).sort()).toEqual(overviewKeys);
    expect(read.eligibility).toBe('ELIGIBLE');
    expect(Date.parse(read.pendingCodeExpiresAt ?? ''), 'the pending expiry is the issued code’s')
      .toBe(Date.parse(codeExpiresAt));
    expect(read.checks.map(({ checkId }) => checkId)).toEqual([...ids].reverse());
    for (const row of read.checks) {
      expect(Object.keys(row).sort()).toEqual(historyKeys);
      expect(row.actorUsername).toBe(admin.user.username);
    }
    for (const secret of [code, code.replace(/-/g, ''), target.user.mobile, target.user.email, target.address.addressLine]) {
      expect(text.includes(secret), 'the overview holds no code or contact').toBe(false);
    }
  });

  await test.step('with 21 checks recorded the overview returns the newest 20, newest first', async () => {
    while (ids.length < 21) ids.push((await checked(admin, target.id, 'NOT_VERIFIED', 'IN_PERSON')).checkId);
    const read = await overview(admin, target.id);
    expect(read.checks.map(({ checkId }) => checkId)).toEqual(ids.slice(-20).reverse());
    const times = read.checks.map(({ recordedAt }) => Date.parse(recordedAt));
    expect(times, 'newest first').toEqual([...times].sort((a, b) => b - a));
  });

  await test.step('repeated GETs write no row', async () => {
    expect((await admin.session.refresh()).status(), 'refresh before the fingerprint').toBe(200);
    const excluded = ['user_sessions', 'user_session_refresh_tokens'];
    const before = tableFingerprints(excluded);
    for (let read = 0; read < 3; read += 1) await overview(admin, target.id);
    expect(tableFingerprints(excluded), 'the reads changed no table').toEqual(before);
  });

  await test.step('the completion answers 204 with no body', async () => {
    const response = await completeRecovery(request, { username: target.user.username, recoveryCode: code,
      newPassword: newPassword() });
    expect(response.status(), 'the completion status').toBe(204);
    expect(await response.text(), 'no completion body').toBe('');
  });
});

test('E2E-07-27 repeating a command never issues or shows a second code', t4, async ({ request }) => {
  const admin = await staffMember(request, 'ADMIN');
  const otherAdmin = await staffMember(request, 'ADMIN');
  const target = await recoveryTarget(request);
  const otherTarget = await recoveryTarget(request);
  const commandId = randomUUID();
  const original = await checked(admin, target.id, 'VERIFIED', 'VIDEO_CALL', commandId);
  expect(codePattern.test(original.recoveryCode ?? ''), 'the first answer shows the code').toBe(true);

  await test.step('the same commandId and data with the correct password: replayed, no code', async () => {
    const replay = await checked(admin, target.id, 'VERIFIED', 'VIDEO_CALL', commandId);
    expect(Object.keys(replay).sort()).toEqual(checkResultKeys);
    expect(replay.recoveryCode === null, 'the replay has no code').toBe(true);
    expect(withoutCode(replay)).toMatchObject({ checkId: original.checkId, replayed: true, codeExpiresAt: null });
    expect(recoveryCheckRows(target.user.username), 'still one check row').toHaveLength(1);
  });

  await test.step('the same commandId with another target, method, outcome or Admin: 409 ID_CONFLICT', async () => {
    const live = liveCode(target.user.username);
    const conflicts: [ApiActor, string, RecoveryMethod, RecoveryOutcome][] = [
      [admin, otherTarget.id, 'VIDEO_CALL', 'VERIFIED'],
      [admin, target.id, 'IN_PERSON', 'VERIFIED'],
      [admin, target.id, 'VIDEO_CALL', 'NOT_VERIFIED'],
      [otherAdmin, target.id, 'VIDEO_CALL', 'VERIFIED'],
    ];
    for (const [actor, targetId, method, outcome] of conflicts) {
      await expectRecoveryError(await recordCheck(actor.session, targetId,
        { method, outcome, password: actor.user.password, commandId }), 409, 'ID_CONFLICT');
    }
    expect(recoveryCheckRows(target.user.username), 'still one check row').toHaveLength(1);
    expect(recoveryCheckRows(otherTarget.user.username), 'no row for the other target').toEqual([]);
    expect(liveCode(otherTarget.user.username), 'no code for the other target').toBeNull();
    expect(liveCode(target.user.username)?.wrongCodes, 'the live code is unchanged').toBe(live?.wrongCodes);
  });

  await test.step('the same commandId with a wrong password: 400 and counted', async () => {
    const attempts = passwordAttemptRow(admin.user.username)?.attempts ?? 0;
    await expectRecoveryError(await recordCheck(admin.session, target.id,
      { method: 'VIDEO_CALL', outcome: 'VERIFIED', password: wrongPassword(admin), commandId }), 400,
    'CURRENT_PASSWORD_INVALID', copy.currentPasswordApi);
    expect(passwordAttemptRow(admin.user.username)?.attempts, 'the wrong password is counted').toBe(attempts + 1);
  });

  await test.step('the original code still completes', async () => {
    expect((await completeRecovery(request, { username: target.user.username, recoveryCode: original.recoveryCode!,
      newPassword: newPassword() })).status(), 'the original code completes').toBe(204);
  });
});
