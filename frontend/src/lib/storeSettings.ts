import { keys } from './addresses';
import { boundedError, boundedText, invalidResponse, isRecord, readJsonResponse } from './api';
import { isInstant } from './orders';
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

/** The status whose entry closes self-service cancellation (Ticket 38 D1), in lifecycle order; the default is the middle one. */
export const cancellationCutoffs = ['CONFIRMED', 'READY_FOR_DELIVERY', 'OUT_FOR_DELIVERY'] as const;
export type CancellationCutoff = typeof cancellationCutoffs[number];
export const defaultCancellationCutoff: CancellationCutoff = 'READY_FOR_DELIVERY';
/** One audited change; `actor` is the Admin's username, or null once that account is deleted. */
export type CancellationCutoffChange = { at: string; oldCutoff: CancellationCutoff; newCutoff: CancellationCutoff; actor: string | null };
/** The cutoff and its newest changes first (Ticket 38 plan 4.2). */
export type CancellationCutoffSetting = { cutoff: CancellationCutoff; changes: CancellationCutoffChange[] };

const cutoffPath = '/api/admin/settings/cancellation-cutoff';
/** The API returns at most this many changes (Ticket 38 D20). */
const maxCutoffChanges = 20;
const isCutoff = (value: unknown): value is CancellationCutoff => (cancellationCutoffs as readonly unknown[]).includes(value);

/**
 * Exactly `{ cutoff, changes }` with at most 20 changes of exactly `{ at, oldCutoff, newCutoff, actor }`, each from one
 * known value to another; anything else is undefined.
 */
export function projectCancellationCutoffSetting(value: unknown): CancellationCutoffSetting | undefined {
  if (!keys(value, ['cutoff', 'changes']) || !isCutoff(value.cutoff) || !Array.isArray(value.changes)
    || value.changes.length > maxCutoffChanges) return undefined;
  const changes: CancellationCutoffChange[] = [];
  for (const change of value.changes) {
    if (!keys(change, ['at', 'oldCutoff', 'newCutoff', 'actor']) || !isInstant(change.at) || !isCutoff(change.oldCutoff)
      || !isCutoff(change.newCutoff) || change.oldCutoff === change.newCutoff
      || (change.actor !== null && !boundedText(change.actor, 50))) return undefined;
    changes.push({ at: change.at, oldCutoff: change.oldCutoff, newCutoff: change.newCutoff, actor: change.actor });
  }
  return { cutoff: value.cutoff, changes };
}

async function readCutoffSetting(response: Response): Promise<CancellationCutoffSetting> {
  if (response.status !== 200) throw await boundedError(response);
  const setting = projectCancellationCutoffSetting(await readJsonResponse(response));
  if (!setting) throw invalidResponse(response.status);
  return setting;
}

/** `GET /api/admin/settings/cancellation-cutoff` through the session's Bearer request (Admin only). */
export function loadCancellationCutoff(session: AdminSession): Promise<CancellationCutoffSetting> {
  return session.authenticatedFetch(cutoffPath, { method: 'GET' }, readCutoffSetting);
}

/** `PUT /api/admin/settings/cancellation-cutoff` with exactly `{ cutoff }`; the answer must echo the saved value. */
export function saveCancellationCutoff(session: AdminSession, cutoff: CancellationCutoff): Promise<CancellationCutoffSetting> {
  return session.authenticatedFetch(cutoffPath, {
    method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ cutoff }),
  }, async (response) => {
    const setting = await readCutoffSetting(response);
    if (setting.cutoff !== cutoff) throw invalidResponse(response.status);
    return setting;
  });
}
