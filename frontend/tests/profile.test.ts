import { describe, expect, it } from 'vitest';
import { ApiError } from '../src/lib/api';
import { loadProfile, projectProfile, saveProfile } from '../src/lib/profile';
import type { SessionClient } from '../src/lib/session';

const body = {
  username: 'sana', fullName: null, mobile: '01700000000', email: null, dateOfBirth: null, accountState: 'ACTIVE', version: 0,
};

function session(answer: (path: string, init: RequestInit) => Response) {
  const calls: { path: string; init: RequestInit }[] = [];
  const authenticatedFetch: SessionClient['authenticatedFetch'] = async (path, init, reader) => {
    calls.push({ path, init });
    return reader(answer(path, init));
  };
  return { client: { authenticatedFetch }, calls };
}

describe('profile API client', () => {
  it('reads and saves through only /me/profile with the specified body and status', async () => {
    const { client, calls } = session(() => Response.json(body));
    expect(await loadProfile(client)).toEqual(body);
    await saveProfile(client, { fullName: 'Sana', email: null, mobile: '01700000000', dateOfBirth: null, version: 0 });
    expect(calls.map(({ path, init }) => `${init.method} ${path}`)).toEqual(['GET /api/user/me/profile', 'PUT /api/user/me/profile']);
    expect(JSON.parse(String(calls[1].init.body)))
      .toEqual({ fullName: 'Sana', email: null, mobile: '01700000000', dateOfBirth: null, version: 0 });
  });

  it('sends a new mobile with the supplied current password unchanged', async () => {
    const { client, calls } = session(() => Response.json({ ...body, mobile: '01700000001' }));
    await expect(saveProfile(client, { fullName: null, email: null, mobile: '01700000001', dateOfBirth: null, version: 0,
      currentPassword: ' secret ' })).resolves.toMatchObject({ mobile: '01700000001' });
    expect(JSON.parse(String(calls[0].init.body)))
      .toEqual({ fullName: null, email: null, mobile: '01700000001', dateOfBirth: null, version: 0, currentPassword: ' secret ' });
  });

  it('keeps only the documented fields, dropping verification fields the API no longer sends', () => {
    expect(projectProfile({ ...body, mobileVerified: true, pendingMobile: '01700000001', emailVerified: true })).toEqual(body);
  });

  it('rejects malformed profile fields, including an impossible calendar date', () => {
    expect(projectProfile({ ...body, mobile: '' })).toBeUndefined();
    expect(projectProfile({ ...body, dateOfBirth: '1990-02-30' })).toBeUndefined();
    expect(projectProfile({ ...body, version: 1.5 })).toBeUndefined();
    expect(projectProfile({ ...body, version: '0' })).toBeUndefined();
    expect(projectProfile({ ...body, accountState: 'UNKNOWN' })).toBeUndefined();
    // Ticket 47 B-UI5: CLOSED is not a profile state; a read that raced a completion is refused once (the next request is 401).
    expect(projectProfile({ ...body, accountState: 'CLOSED' })).toBeUndefined();
    expect(projectProfile({ ...body, dateOfBirth: '2000-02-29' })).toMatchObject({ dateOfBirth: '2000-02-29' });
  });

  it.each([
    ['STALE_UPDATE', 409], ['DUPLICATE_USER', 409], ['CURRENT_PASSWORD_INVALID', 400], ['TOO_MANY_ATTEMPTS', 429],
  ] as const)('returns a bounded %s error without leaking server text', async (code, status) => {
    const { client } = session(() => Response.json({ code, message: 'private server text' }, { status }));
    await expect(saveProfile(client, { fullName: null, email: null, mobile: '01700000000', dateOfBirth: null, version: 0 }))
      .rejects.toMatchObject({ code, status, message: '' } satisfies Partial<ApiError>);
  });
});
