import { randomBytes, randomInt, randomUUID } from 'node:crypto';
import { expect, it } from 'vitest';
import { loadProfile, searchProfiles } from '../src/lib/adminProfiles';
import { createSessionClient } from '../src/lib/session';
import { registerUser } from '../src/lib/user';

function baseUrl(): string {
  const url = process.env.MEDI_WISH_API_URL;
  if (!url) throw new Error('Set MEDI_WISH_API_URL to the running test backend before integration tests.');
  return url;
}
it('ticket 13: anonymous profile routes return bounded correlated no-store 401 responses', async () => {
  const id = randomUUID();
  for (const [path, init] of [
    ['/api/admin/users/profile-search', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' }],
    [`/api/admin/users/${id}/profile`, { method: 'GET' }],
  ] as const) {
    const response = await fetch(new URL(path, baseUrl()), init);
    expect(response.status).toBe(401);
    expect(response.headers.get('cache-control')).toBe('no-store');
    expect(await response.json()).toEqual({ code: 'AUTHENTICATION_REQUIRED', message: expect.any(String),
      requestId: response.headers.get('x-request-id') });
    expect(response.headers.get('x-request-id')).toEqual(expect.any(String));
  }
});
it('ticket 13: the real session client refuses Customer profile search and detail with ACCESS_DENIED', async () => {
  const suffix = randomBytes(4).toString('hex');
  const customer = { username: `profile.${suffix}`, mobile: `018${randomInt(10_000_000, 100_000_000)}`,
    password: `Synthetic-${randomBytes(8).toString('hex')}` };
  const url = baseUrl();
  await registerUser(customer, { baseUrl: url });
  const session = createSessionClient({ baseUrl: url });
  await session.signIn(customer.username, customer.password);
  await expect(searchProfiles(session, {})).rejects.toMatchObject({ code: 'ACCESS_DENIED', status: 403 });
  await expect(loadProfile(session, randomUUID())).rejects.toMatchObject({ code: 'ACCESS_DENIED', status: 403 });
});
