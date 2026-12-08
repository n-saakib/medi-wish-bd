import { randomBytes, randomInt, randomUUID } from 'node:crypto';
import { expect, it } from 'vitest';
import { completeAccountRecovery, loadRecoveryOverview, recordRecoveryCheck } from '../src/lib/accountRecovery';
import { listUsers } from '../src/lib/adminUsers';
import { createSessionClient, type SessionClient } from '../src/lib/session';
import { registerUser } from '../src/lib/user';
import { grantRole, testSchemaVariable } from './browser/testApi';

function baseUrl(): string {
  const url = process.env.MEDI_WISH_API_URL;
  if (!url) throw new Error('Set MEDI_WISH_API_URL to the running test backend before integration tests.');
  return url;
}

function syntheticUser(prefix: string) {
  return { username: `${prefix}.${randomBytes(4).toString('hex')}`, mobile: `018${randomInt(10_000_000, 100_000_000)}`,
    password: `Synthetic-${randomBytes(8).toString('hex')}` };
}

/** A fresh sign-in per phase: Node fetch keeps no refresh cookie, and the test API's access tokens live 10 s. */
async function signedIn(user: { username: string; password: string }): Promise<SessionClient> {
  const session = createSessionClient({ baseUrl: baseUrl() });
  await session.signIn(user.username, user.password);
  return session;
}

it('ticket 07: anonymous and Customer callers are refused and an unusable completion answers RECOVERY_CODE_INVALID', async () => {
  const url = baseUrl();
  const id = randomUUID();
  for (const method of ['GET', 'POST'] as const) {
    const response = await fetch(new URL(`/api/admin/users/${id}/account-recovery`, url), method === 'GET'
      ? { method } : { method, headers: { 'Content-Type': 'application/json' }, body: '{}' });
    expect(response.status).toBe(401);
    expect(response.headers.get('cache-control')).toBe('no-store');
    expect(await response.json()).toEqual({ code: 'AUTHENTICATION_REQUIRED', message: expect.any(String),
      requestId: response.headers.get('x-request-id') });
  }
  const customer = syntheticUser('recovery');
  await registerUser(customer, { baseUrl: url });
  const session = await signedIn(customer);
  await expect(loadRecoveryOverview(session, id)).rejects.toMatchObject({ code: 'ACCESS_DENIED', status: 403 });
  await expect(recordRecoveryCheck(session, id, { commandId: randomUUID(), method: 'VIDEO_CALL', outcome: 'VERIFIED',
    password: customer.password })).rejects.toMatchObject({ code: 'ACCESS_DENIED', status: 403 });
  await expect(loadRecoveryOverview(session, 'not-a-user-id')).rejects.toMatchObject({ status: 400 });
  await expect(completeAccountRecovery({ username: customer.username, recoveryCode: 'ABCD-EFGH-JKMN',
    newPassword: 'Synthetic-new-1' }, { baseUrl: url })).rejects.toMatchObject({ code: 'RECOVERY_CODE_INVALID', status: 400 });
});

/** Admins exist only through the operator SQL of the test API harness (`grantRole`), so this needs its schema. */
it.skipIf(!process.env[testSchemaVariable])('ticket 07: an Admin records checks and the Customer completes recovery through the real client', async () => {
  const url = baseUrl();
  const admin = syntheticUser('rcadmin');
  const customer = syntheticUser('rccust');
  await registerUser(admin, { baseUrl: url });
  await registerUser(customer, { baseUrl: url });
  grantRole(admin.username, 'ADMIN');
  const adminSession = await signedIn(admin);
  const userId = async (username: string) => {
    const { items } = await listUsers(adminSession, { username });
    const match = items.find((item) => item.username === username);
    if (!match) throw new Error('The synthetic User was not listed');
    return match.id;
  };
  const adminUser = { id: await userId(admin.username) };
  const customerUser = { id: await userId(customer.username) };

  const empty = await loadRecoveryOverview(adminSession, customerUser.id);
  expect(empty).toEqual({ eligibility: 'ELIGIBLE', pendingCodeExpiresAt: null, checks: [] });
  expect(await loadRecoveryOverview(adminSession, adminUser.id)).toMatchObject({ eligibility: 'SELF' });
  await expect(recordRecoveryCheck(adminSession, adminUser.id, { commandId: randomUUID(), method: 'IN_PERSON',
    outcome: 'VERIFIED', password: admin.password })).rejects.toMatchObject({ code: 'RECOVERY_REFUSED', status: 409 });
  await expect(recordRecoveryCheck(adminSession, customerUser.id, { commandId: randomUUID(), method: 'IN_PERSON',
    outcome: 'VERIFIED', password: `${admin.password}x` })).rejects.toMatchObject({ code: 'CURRENT_PASSWORD_INVALID', status: 400 });

  const notVerified = await recordRecoveryCheck(adminSession, customerUser.id, { commandId: randomUUID(),
    method: 'IN_PERSON', outcome: 'NOT_VERIFIED', password: admin.password });
  expect(notVerified).toMatchObject({ outcome: 'NOT_VERIFIED', username: customer.username, recoveryCode: null,
    codeExpiresAt: null, replayed: false });

  const phase2 = await signedIn(admin);
  const commandId = randomUUID();
  const issued = await recordRecoveryCheck(phase2, customerUser.id, { commandId, method: 'VIDEO_CALL',
    outcome: 'VERIFIED', password: admin.password });
  expect(issued).toMatchObject({ outcome: 'VERIFIED', method: 'VIDEO_CALL', username: customer.username, replayed: false });
  expect(issued.recoveryCode).toMatch(/^[0-9A-HJKMNP-TV-Z]{4}-[0-9A-HJKMNP-TV-Z]{4}-[0-9A-HJKMNP-TV-Z]{4}$/);
  expect(Date.parse(issued.codeExpiresAt!) - Date.parse(issued.recordedAt)).toBe(30 * 60 * 1000);
  const replay = await recordRecoveryCheck(phase2, customerUser.id, { commandId, method: 'VIDEO_CALL',
    outcome: 'VERIFIED', password: admin.password });
  expect(replay).toMatchObject({ checkId: issued.checkId, replayed: true, recoveryCode: null, codeExpiresAt: null });
  const pending = await loadRecoveryOverview(phase2, customerUser.id);
  expect(pending.pendingCodeExpiresAt).toBe(issued.codeExpiresAt);
  expect(pending.checks.map((check) => [check.checkId, check.outcome, check.actorUsername, check.completedAt]))
    .toEqual([[issued.checkId, 'VERIFIED', admin.username, null], [notVerified.checkId, 'NOT_VERIFIED', admin.username, null]]);

  const newPassword = `Synthetic-${randomBytes(6).toString('hex')}`;
  const typedCode = ` ${issued.recoveryCode!.toLowerCase().replace(/-/g, ' ')} `;
  await completeAccountRecovery({ username: customer.username.toUpperCase(), recoveryCode: typedCode, newPassword },
    { baseUrl: url });
  await expect(completeAccountRecovery({ username: customer.username, recoveryCode: issued.recoveryCode!, newPassword },
    { baseUrl: url })).rejects.toMatchObject({ code: 'RECOVERY_CODE_INVALID', status: 400 });
  await expect(signedIn(customer)).rejects.toMatchObject({ status: 401 });
  await signedIn({ username: customer.username, password: newPassword });

  const completed = await loadRecoveryOverview(await signedIn(admin), customerUser.id);
  expect(completed.pendingCodeExpiresAt).toBeNull();
  expect(completed.checks[0]).toMatchObject({ checkId: issued.checkId, completedAt: expect.any(String) });
}, 30_000);
