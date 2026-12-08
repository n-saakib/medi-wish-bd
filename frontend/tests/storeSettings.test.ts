import { describe, expect, it } from 'vitest';
import {
  loadGuestPasswordEmailSetting, projectGuestPasswordEmailSetting, saveGuestPasswordEmailSetting,
} from '../src/lib/storeSettings';
import { apiErrorResponse } from './fakeApi';

function adminSession(answer: (init: RequestInit) => Response) {
  const calls: { path: string; init: RequestInit }[] = [];
  return {
    calls,
    authenticatedFetch: async <T>(path: string, init: RequestInit, read: (response: Response) => Promise<T>) => {
      calls.push({ path, init });
      return read(answer(init));
    },
  };
}

describe('store settings client (Ticket 32 D2)', () => {
  it('reads the option through the Bearer request', async () => {
    const session = adminSession(() => Response.json({ enabled: true }));
    await expect(loadGuestPasswordEmailSetting(session)).resolves.toEqual({ enabled: true });
    expect(session.calls).toEqual([{ path: '/api/admin/settings/guest-password-email', init: { method: 'GET' } }]);
  });

  it('writes exactly { enabled } as JSON and requires the answer to echo it', async () => {
    let answer: unknown = { enabled: false };
    const session = adminSession(() => Response.json(answer));
    await expect(saveGuestPasswordEmailSetting(session, false)).resolves.toEqual({ enabled: false });
    const [{ path, init }] = session.calls;
    expect([path, init.method, init.body, new Headers(init.headers).get('Content-Type')])
      .toEqual(['/api/admin/settings/guest-password-email', 'PUT', '{"enabled":false}', 'application/json']);
    answer = { enabled: true };
    await expect(saveGuestPasswordEmailSetting(session, false)).rejects.toMatchObject({ code: 'INVALID_RESPONSE' });
  });

  it('keeps only the code and status of a refusal', async () => {
    const session = adminSession(() => apiErrorResponse(403, 'ACCESS_DENIED'));
    await expect(saveGuestPasswordEmailSetting(session, true)).rejects.toMatchObject({ code: 'ACCESS_DENIED', status: 403 });
    await expect(loadGuestPasswordEmailSetting(session)).rejects.toMatchObject({ code: 'ACCESS_DENIED', status: 403 });
  });

  it('projects exactly one boolean', () => {
    expect(projectGuestPasswordEmailSetting({ enabled: false })).toEqual({ enabled: false });
    for (const bad of [{ enabled: 'true' }, {}, { enabled: true, updatedBy: 'x' }, [], null]) {
      expect(projectGuestPasswordEmailSetting(bad)).toBeUndefined();
    }
  });
});
