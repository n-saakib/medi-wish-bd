import { boundedError, invalidResponse, isRecord, readJsonResponse } from './api';
import type { SessionClient } from './session';

/** The Admin-only guest password email option (Ticket 32 plan D2): whether guests may email their new password once. */
export type GuestPasswordEmailSetting = { enabled: boolean };
type AdminSession = Pick<SessionClient, 'authenticatedFetch'>;

const settingPath = '/api/admin/settings/guest-password-email';

/** Exactly `{ enabled: boolean }`; anything else is undefined. */
export function projectGuestPasswordEmailSetting(value: unknown): GuestPasswordEmailSetting | undefined {
  if (!isRecord(value) || Array.isArray(value) || Object.keys(value).join(',') !== 'enabled'
    || typeof value.enabled !== 'boolean') return undefined;
  return { enabled: value.enabled };
}

async function readSetting(response: Response): Promise<GuestPasswordEmailSetting> {
  if (response.status !== 200) throw await boundedError(response);
  const setting = projectGuestPasswordEmailSetting(await readJsonResponse(response));
  if (!setting) throw invalidResponse(response.status);
  return setting;
}

/** `GET /api/admin/settings/guest-password-email` through the session's Bearer request (Admin only). */
export function loadGuestPasswordEmailSetting(session: AdminSession): Promise<GuestPasswordEmailSetting> {
  return session.authenticatedFetch(settingPath, { method: 'GET' }, readSetting);
}

/** `PUT /api/admin/settings/guest-password-email` with exactly `{ enabled }`; the answer must echo the saved value. */
export function saveGuestPasswordEmailSetting(session: AdminSession, enabled: boolean): Promise<GuestPasswordEmailSetting> {
  return session.authenticatedFetch(settingPath, {
    method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ enabled }),
  }, async (response) => {
    const setting = await readSetting(response);
    if (setting.enabled !== enabled) throw invalidResponse(response.status);
    return setting;
  });
}
