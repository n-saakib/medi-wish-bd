import { describe, expect, it } from 'vitest';
import {
  completeAccountRecovery, loadRecoveryOverview, normalizeRecoveryCode, projectRecoveryCheck, projectRecoveryOverview,
  recordRecoveryCheck,
} from '../src/lib/accountRecovery';
import type { ResponseReader } from '../src/lib/api';
import type { SessionClient } from '../src/lib/session';
import { apiRoutes } from './fakeApi';

const userId = '3f6b2d1e-8a4c-4b7e-9d2f-0a1b2c3d4e5f';
const checkId = '0b6e2a9e-1b7d-4c3e-9a51-0d2b8f4e7a10';
const commandId = '6f1c2a9e-1b7d-4c3e-9a51-0d2b8f4e7a10';
const entry = { checkId, recordedAt: '2026-12-05T09:50:00Z', actorUsername: 'admin_one', method: 'VIDEO_CALL',
  outcome: 'VERIFIED', completedAt: null };
const overview = { eligibility: 'ELIGIBLE', pendingCodeExpiresAt: '2026-12-05T10:20:00Z', checks: [entry] };
const issued = { checkId, recordedAt: '2026-12-05T09:50:00Z', method: 'VIDEO_CALL', outcome: 'VERIFIED',
  username: 'recover_demo', recoveryCode: '7KQ2-M9XD-4HTR', codeExpiresAt: '2026-12-05T10:20:00Z', replayed: false };
const notVerified = { ...issued, outcome: 'NOT_VERIFIED', recoveryCode: null, codeExpiresAt: null };

function sessionFor(body: unknown, status = 200) {
  const calls: [string, RequestInit][] = [];
  const authenticatedFetch: SessionClient['authenticatedFetch'] = async <T>(path: string, init: RequestInit, read: ResponseReader<T>) => {
    calls.push([path, init]);
    return read(Response.json(body, { status }));
  };
  return { authenticatedFetch, calls };
}

describe('normalizeRecoveryCode', () => {
  it.each([
    ['7KQ2-M9XD-4HTR', '7KQ2M9XD4HTR'],
    ['7kq2 m9xd 4htr', '7KQ2M9XD4HTR'],
    [' 7KQ2M9XD4HTR ', '7KQ2M9XD4HTR'],
    ['OIL0-0000-0000', '011000000000'],
    ['oil0 0000 0000', '011000000000'],
  ])('normalizes %j', (input, expected) => {
    expect(normalizeRecoveryCode(input)).toBe(expected);
  });
  it.each(['', '7KQ2-M9XD-4HT', '7KQ2-M9XD-4HTRX', 'UKQ2-M9XD-4HTR', '7KQ2-M9XD-4HT!', '7KQ2_M9XD_4HTR', '7KQ2\tM9XD4HTR'])(
    'rejects %j', (input) => {
      expect(normalizeRecoveryCode(input)).toBeNull();
    });
});

describe('projectRecoveryOverview', () => {
  it('keeps only the documented fields', () => {
    expect(projectRecoveryOverview({ ...overview, extra: 'x', checks: [{ ...entry, codeHash: 'private', wrongCodes: 1 }] }))
      .toEqual(overview);
  });
  it.each(['ELIGIBLE', 'SELF', 'NOT_CUSTOMER'])('accepts eligibility %s with no pending code and no checks', (eligibility) => {
    expect(projectRecoveryOverview({ eligibility, pendingCodeExpiresAt: null, checks: [] }))
      .toEqual({ eligibility, pendingCodeExpiresAt: null, checks: [] });
  });
  it('accepts a deleted actor and a completed check', () => {
    const completed = { ...entry, actorUsername: null, completedAt: '2026-12-05T10:00:00Z' };
    expect(projectRecoveryOverview({ ...overview, checks: [completed] })?.checks).toEqual([completed]);
  });
  it.each([
    ['eligibility', 'ADMIN'], ['eligibility', null], ['pendingCodeExpiresAt', 'soon'], ['pendingCodeExpiresAt', 1],
    ['checks', null], ['checks', {}], ['checks', Array.from({ length: 21 }, () => entry)],
  ])('rejects overview %s = %j', (key, value) => {
    expect(projectRecoveryOverview({ ...overview, [key]: value })).toBeUndefined();
  });
  it.each([
    ['checkId', 'bad'], ['recordedAt', 'yesterday'], ['actorUsername', ''], ['actorUsername', 7],
    ['method', 'PHONE'], ['outcome', 'MAYBE'], ['completedAt', 'later'], ['checkId', undefined],
  ])('rejects a history row with %s = %j', (key, value) => {
    expect(projectRecoveryOverview({ ...overview, checks: [{ ...entry, [key]: value }] })).toBeUndefined();
  });
  it.each([null, 'text', []])('rejects a body of %j', (body) => {
    expect(projectRecoveryOverview(body)).toBeUndefined();
  });
});

describe('projectRecoveryCheck', () => {
  it.each([['issued', issued], ['not verified', notVerified],
    ['replayed', { ...issued, recoveryCode: null, codeExpiresAt: null, replayed: true }]])(
    'accepts a %s result and drops extra keys', (_, body) => {
      expect(projectRecoveryCheck({ ...body, codeHash: 'private' })).toEqual(body);
    });
  it.each([
    ['checkId', 'bad'], ['recordedAt', 'now'], ['method', 'EMAIL'], ['outcome', 'YES'], ['username', ''],
    ['username', 'a'.repeat(51)], ['recoveryCode', '7KQ2M9XD4HTR'], ['recoveryCode', '7kq2-m9xd-4htr'],
    ['recoveryCode', 'UKQ2-M9XD-4HTR'], ['recoveryCode', 7], ['codeExpiresAt', 'soon'], ['codeExpiresAt', null],
    ['replayed', 'false'],
  ])('rejects %s = %j', (key, value) => {
    expect(projectRecoveryCheck({ ...issued, [key]: value })).toBeUndefined();
  });
  it('rejects a code without an expiry, on a not-verified check or on a replay', () => {
    expect(projectRecoveryCheck({ ...notVerified, recoveryCode: issued.recoveryCode })).toBeUndefined();
    expect(projectRecoveryCheck({ ...notVerified, recoveryCode: issued.recoveryCode, codeExpiresAt: issued.codeExpiresAt }))
      .toBeUndefined();
    expect(projectRecoveryCheck({ ...issued, replayed: true })).toBeUndefined();
  });
  it('rejects a confirmed check that is not a replay but carries no code', () => {
    expect(projectRecoveryCheck({ ...issued, recoveryCode: null, codeExpiresAt: null })).toBeUndefined();
  });
});

describe('Admin recovery requests', () => {
  it('loads the overview with a GET on the account-recovery path', async () => {
    const session = sessionFor(overview);
    await expect(loadRecoveryOverview(session, userId)).resolves.toEqual(overview);
    expect(session.calls).toEqual([[`/api/admin/users/${userId}/account-recovery`, { method: 'GET' }]]);
  });
  it('posts exactly the check command and returns the projected result', async () => {
    const session = sessionFor(issued);
    const input = { commandId, method: 'VIDEO_CALL', outcome: 'VERIFIED', password: 'admin-secret' } as const;
    await expect(recordRecoveryCheck(session, userId, input)).resolves.toEqual(issued);
    const [[path, init]] = session.calls;
    expect(path).toBe(`/api/admin/users/${userId}/account-recovery`);
    expect(init.method).toBe('POST');
    expect(new Headers(init.headers).get('Content-Type')).toBe('application/json');
    expect(JSON.parse(String(init.body))).toEqual(input);
  });
  it('never sends a malformed route id', async () => {
    const session = sessionFor(overview);
    await expect(loadRecoveryOverview(session, '../users')).rejects.toMatchObject({ code: 'NOT_FOUND' });
    await expect(recordRecoveryCheck(session, 'not-a-uuid', { commandId, method: 'IN_PERSON', outcome: 'NOT_VERIFIED',
      password: 'x' })).rejects.toMatchObject({ code: 'NOT_FOUND' });
    expect(session.calls).toEqual([]);
  });
  it.each([
    [403, 'ACCESS_DENIED'], [400, 'CURRENT_PASSWORD_INVALID'], [409, 'RECOVERY_REFUSED'], [409, 'ID_CONFLICT'],
    [429, 'TOO_MANY_ATTEMPTS'],
  ])('keeps only the bounded %i %s error', async (status, code) => {
    await expect(recordRecoveryCheck(sessionFor({ code, message: 'private' }, status), userId,
      { commandId, method: 'VIDEO_CALL', outcome: 'VERIFIED', password: 'x' })).rejects.toMatchObject({ code, status });
    await expect(loadRecoveryOverview(sessionFor({ code }, status), userId)).rejects.toMatchObject({ code, status });
  });
  it('rejects an invalid successful body or another success status', async () => {
    await expect(loadRecoveryOverview(sessionFor({ ...overview, eligibility: 'ROOT' }), userId))
      .rejects.toMatchObject({ code: 'INVALID_RESPONSE' });
    await expect(recordRecoveryCheck(sessionFor({ ...issued, recoveryCode: 'bad' }), userId,
      { commandId, method: 'VIDEO_CALL', outcome: 'VERIFIED', password: 'x' })).rejects.toMatchObject({ code: 'INVALID_RESPONSE' });
    await expect(loadRecoveryOverview(sessionFor(overview, 201), userId)).rejects.toMatchObject({ status: 201 });
  });
});

describe('completeAccountRecovery', () => {
  const completion = { username: 'recover_demo', recoveryCode: '7KQ2M9XD4HTR', newPassword: 'new-secret' };
  it('posts the completion to the public endpoint and accepts 204', async () => {
    const api = apiRoutes({ '/api/auth/account-recovery/complete': () => new Response(null, { status: 204 }) });
    await expect(completeAccountRecovery(completion, { baseUrl: 'https://api.example.test', fetch: api.fetch }))
      .resolves.toBeUndefined();
    const [request] = api.requests;
    expect(request.url).toBe('https://api.example.test/api/auth/account-recovery/complete');
    expect(request.method).toBe('POST');
    expect(request.headers.get('Content-Type')).toBe('application/json');
    expect(request.headers.get('Authorization')).toBeNull();
    expect(await request.json()).toEqual(completion);
  });
  it('keeps only the bounded error code', async () => {
    const api = apiRoutes({ '/api/auth/account-recovery/complete': () =>
      Response.json({ code: 'RECOVERY_CODE_INVALID', message: 'private' }, { status: 400 }) });
    await expect(completeAccountRecovery(completion, { fetch: api.fetch }))
      .rejects.toMatchObject({ code: 'RECOVERY_CODE_INVALID', status: 400 });
  });
  it('rejects a success status other than 204', async () => {
    const api = apiRoutes({ '/api/auth/account-recovery/complete': () => Response.json({}) });
    await expect(completeAccountRecovery(completion, { fetch: api.fetch })).rejects.toMatchObject({ status: 200 });
  });
});
