import { randomBytes, randomUUID } from 'node:crypto';
import { expect, it } from 'vitest';
import { completeAccountRecovery, loadRecoveryOverview, recordRecoveryCheck } from '../src/lib/accountRecovery';
import { listUsers } from '../src/lib/adminUsers';
import { testSchemaVariable } from './browser/testApi';
import { apiBase, freshUser, refusal, signedIn } from './integrationSupport';

const displayedCode = /^[0-9A-HJKMNP-TV-Z]{4}-[0-9A-HJKMNP-TV-Z]{4}-[0-9A-HJKMNP-TV-Z]{4}$/;

it.skipIf(!process.env[testSchemaVariable])('ticket 07: an Admin records checks and the Customer completes recovery through the real client', async () => {
  const admin = await freshUser('rcadmin', 'ADMIN');
  const customer = await freshUser('rccust');
  const adminSession = await signedIn(admin);
  const { items } = await listUsers(adminSession, { username: customer.username });
  const listed = items.find((item) => item.username === customer.username);
  if (!listed) throw new Error('The synthetic Customer was not listed');

  expect(await loadRecoveryOverview(adminSession, listed.id))
    .toEqual({ eligibility: 'ELIGIBLE', pendingCodeExpiresAt: null, checks: [] });
  expect(await refusal('a wrong Admin password', () => recordRecoveryCheck(adminSession, listed.id, {
    commandId: randomUUID(), method: 'IN_PERSON', outcome: 'VERIFIED', password: `${admin.password}x`,
  }))).toEqual({ status: 400, code: 'CURRENT_PASSWORD_INVALID' });
  // The code is taken out of every answer, so no failure prints it.
  const { recoveryCode: noCode, ...notVerified } = await recordRecoveryCheck(adminSession, listed.id, { commandId: randomUUID(),
    method: 'IN_PERSON', outcome: 'NOT_VERIFIED', password: admin.password });
  expect(notVerified).toMatchObject({ outcome: 'NOT_VERIFIED', username: customer.username, codeExpiresAt: null,
    replayed: false });
  expect(noCode === null, 'a check that fails issues no code').toBe(true);

  const phase2 = await signedIn(admin);
  const check = { commandId: randomUUID(), method: 'VIDEO_CALL' as const, outcome: 'VERIFIED' as const,
    password: admin.password };
  const { recoveryCode, ...issued } = await recordRecoveryCheck(phase2, listed.id, check);
  expect(issued).toMatchObject({ outcome: 'VERIFIED', method: 'VIDEO_CALL', username: customer.username,
    replayed: false });
  expect(displayedCode.test(recoveryCode ?? ''), 'the issued code is XXXX-XXXX-XXXX').toBe(true);
  expect(Date.parse(issued.codeExpiresAt!) - Date.parse(issued.recordedAt)).toBe(30 * 60 * 1000);
  const { recoveryCode: replayedCode, ...replay } = await recordRecoveryCheck(phase2, listed.id, check);
  expect(replay).toMatchObject({ checkId: issued.checkId, replayed: true, codeExpiresAt: null });
  expect(replayedCode === null, 'a replay shows no code').toBe(true);
  const pending = await loadRecoveryOverview(phase2, listed.id);
  expect(pending.pendingCodeExpiresAt).toBe(issued.codeExpiresAt);
  expect(pending.checks.map((entry) => [entry.checkId, entry.outcome, entry.actorUsername, entry.completedAt]))
    .toEqual([[issued.checkId, 'VERIFIED', admin.username, null],
      [notVerified.checkId, 'NOT_VERIFIED', admin.username, null]]);

  const newPassword = `Synthetic-${randomBytes(6).toString('hex')}`;
  // As a person may type it: an upper-case name, and a lower-case code with spaces.
  const typedCode = ` ${recoveryCode!.toLowerCase().replace(/-/g, ' ')} `;
  await expect(completeAccountRecovery(
    { username: customer.username.toUpperCase(), recoveryCode: typedCode, newPassword }, { baseUrl: apiBase() }),
  'completion with the typed code').resolves.toBeUndefined();
  expect(await refusal('the used code again', () => completeAccountRecovery(
    { username: customer.username, recoveryCode: recoveryCode!, newPassword }, { baseUrl: apiBase() })))
    .toEqual({ status: 400, code: 'RECOVERY_CODE_INVALID' });
  await expect(signedIn({ ...customer, password: newPassword }), 'sign-in with the new password').resolves.toBeDefined();

  const completed = await loadRecoveryOverview(await signedIn(admin), listed.id);
  expect(completed.pendingCodeExpiresAt).toBeNull();
  expect(completed.checks[0]).toMatchObject({ checkId: issued.checkId, completedAt: expect.any(String) });
});
