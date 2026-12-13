import { describe, expect, it } from 'vitest';
import {
  loadCancellationCutoff, loadGuestPasswordEmailSetting, projectCancellationCutoffSetting, projectGuestPasswordEmailSetting,
  saveCancellationCutoff, saveGuestPasswordEmailSetting,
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

describe('cancellation cutoff client (Ticket 38 U-F1)', () => {
  const change = { at: '2026-12-10T08:30:00.123456Z', oldCutoff: 'READY_FOR_DELIVERY', newCutoff: 'CONFIRMED', actor: 'owner.admin' };
  const setting = { cutoff: 'CONFIRMED', changes: [change] };

  it('reads the cutoff and its changes through the Bearer request', async () => {
    const session = adminSession(() => Response.json(setting));
    await expect(loadCancellationCutoff(session)).resolves.toEqual(setting);
    expect(session.calls).toEqual([{ path: '/api/admin/settings/cancellation-cutoff', init: { method: 'GET' } }]);
  });

  it('writes exactly { cutoff } as JSON and requires the answer to echo it', async () => {
    let answer: unknown = setting;
    const session = adminSession(() => Response.json(answer));
    await expect(saveCancellationCutoff(session, 'CONFIRMED')).resolves.toEqual(setting);
    const [{ path, init }] = session.calls;
    expect([path, init.method, init.body, new Headers(init.headers).get('Content-Type')])
      .toEqual(['/api/admin/settings/cancellation-cutoff', 'PUT', '{"cutoff":"CONFIRMED"}', 'application/json']);
    answer = { ...setting, cutoff: 'OUT_FOR_DELIVERY' };
    await expect(saveCancellationCutoff(session, 'CONFIRMED')).rejects.toMatchObject({ code: 'INVALID_RESPONSE' });
  });

  it('keeps only the code and status of a refusal', async () => {
    const session = adminSession(() => apiErrorResponse(403, 'ACCESS_DENIED'));
    await expect(loadCancellationCutoff(session)).rejects.toMatchObject({ code: 'ACCESS_DENIED', status: 403 });
    await expect(saveCancellationCutoff(session, 'CONFIRMED')).rejects.toMatchObject({ code: 'ACCESS_DENIED', status: 403 });
  });

  it('keeps a deleted Admin as a null actor and accepts up to 20 changes', () => {
    expect(projectCancellationCutoffSetting({ cutoff: 'CONFIRMED', changes: [{ ...change, actor: null }] }))
      .toEqual({ cutoff: 'CONFIRMED', changes: [{ ...change, actor: null }] });
    expect(projectCancellationCutoffSetting({ cutoff: 'CONFIRMED', changes: [] })).toEqual({ cutoff: 'CONFIRMED', changes: [] });
    expect(projectCancellationCutoffSetting({ cutoff: 'CONFIRMED', changes: Array.from({ length: 20 }, () => change) })?.changes)
      .toHaveLength(20);
  });

  it.each([
    ['an unknown cutoff', { ...setting, cutoff: 'DELIVERED' }],
    ['an extra key', { ...setting, updatedBy: 'x' }],
    ['no changes key', { cutoff: 'CONFIRMED' }],
    ['21 changes', { ...setting, changes: Array.from({ length: 21 }, () => change) }],
    ['an extra change key', { ...setting, changes: [{ ...change, requestId: 'x' }] }],
    ['a missing actor', { ...setting, changes: [{ at: change.at, oldCutoff: change.oldCutoff, newCutoff: change.newCutoff }] }],
    ['an unchanged value', { ...setting, changes: [{ ...change, newCutoff: change.oldCutoff }] }],
    ['an unknown old value', { ...setting, changes: [{ ...change, oldCutoff: 'PLACED' }] }],
    ['a bad instant', { ...setting, changes: [{ ...change, at: 'yesterday' }] }],
    ['an over-long actor', { ...setting, changes: [{ ...change, actor: 'a'.repeat(51) }] }],
    ['an array', []],
    ['null', null],
  ])('refuses %s, so a read answers INVALID_RESPONSE', async (_, body) => {
    expect(projectCancellationCutoffSetting(body)).toBeUndefined();
    await expect(loadCancellationCutoff(adminSession(() => Response.json(body))))
      .rejects.toMatchObject({ code: 'INVALID_RESPONSE', status: 200 });
  });
});
