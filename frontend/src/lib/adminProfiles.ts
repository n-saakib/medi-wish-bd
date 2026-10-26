import { ApiError, boundedError, boundedText, invalidResponse, isRecord, readJsonResponse } from './api';
import type { SessionClient } from './session';
import { isUserId, isUserRole, type UserRole } from './adminUsers';
export type ProfileFilter = { username?: string; mobile?: string; email?: string };

/** Search text stays in memory and JSON bodies; controls never become an unfiltered search. */
export function profileFilter(text: string): ProfileFilter | null {
  if (/[\p{Cc}\p{Zl}\p{Zp}]/u.test(text)) return null;
  const value = text.trim();
  if (!value) return {};
  if (/^[0-9]{11}$/.test(value)) return { mobile: value };
  if (value.includes('@')) return { email: value };
  return value.length <= 50 ? { username: value } : null;
}


export type ProfileSummary = {
  id: string; username: string; fullName: string | null; role: UserRole;
  accountState: 'ACTIVE' | 'CLOSURE_REQUESTED'; createdAt: string;
};
export type ProfilePage = { items: ProfileSummary[]; page: number; size: number; totalItems: number };
function optionalText(value: unknown, max: number): value is string | null {
  return value === null || boundedText(value, max);
}
function isInstant(value: unknown): value is string {
  return boundedText(value, 64) && /^\d{4}-\d{2}-\d{2}T/.test(value) && Number.isFinite(Date.parse(value));
}
function isCount(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
}
/** Drops contact details and any other field outside the search contract. */
export function projectProfileSummary(body: unknown): ProfileSummary | undefined {
  if (!isRecord(body) || !isUserId(body.id) || !boundedText(body.username, 50) || !optionalText(body.fullName, 100)
    || !isUserRole(body.role) || !isInstant(body.createdAt)
    || (body.accountState !== 'ACTIVE' && body.accountState !== 'CLOSURE_REQUESTED')) return;
  return { id: body.id, username: body.username, fullName: body.fullName, role: body.role,
    accountState: body.accountState, createdAt: body.createdAt };
}
export function projectProfilePage(body: unknown): ProfilePage | undefined {
  if (!isRecord(body) || !Array.isArray(body.items) || !isCount(body.page) || !isCount(body.size)
    || body.size < 1 || body.size > 50 || body.items.length > body.size || !isCount(body.totalItems)
    || body.totalItems < body.items.length) return;
  const items = body.items.map(projectProfileSummary);
  if (items.some((item) => !item)) return;
  return { items: items.filter((item): item is ProfileSummary => !!item), page: body.page, size: body.size, totalItems: body.totalItems };
}

export type ProfileAddress = {
  id: string; label: string | null; recipientName: string; mobile: string; addressLine: string; city: string; isDefault: boolean;
};
export type ProfileDetail = ProfileSummary & {
  mobile: string; mobileVerified: boolean; pendingMobile: string | null; email: string | null;
  dateOfBirth: string | null; profileVersion: number; addresses: ProfileAddress[];
};
function safeText(value: unknown, max: number): value is string {
  return boundedText(value, max) && !/[\p{Cc}\p{Zl}\p{Zp}]/u.test(value)
    && value === value.replace(/^[\x00-\x20]+|[\x00-\x20]+$/g, '').replace(/ +/g, ' ');
}
function isCalendarDate(value: unknown): value is string {
  if (typeof value !== 'string' || !/^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/.test(value)) return false;
  const [year, month, day] = value.split('-').map(Number);
  return day <= new Date(Date.UTC(year, month, 0)).getUTCDate();
}
/** Saved-address field bounds apply without the owner's version or exactly-one-default rule. */
export function projectProfileAddress(body: unknown): ProfileAddress | undefined {
  if (!isRecord(body) || !isUserId(body.id) || !(body.label === null || safeText(body.label, 40))
    || !safeText(body.recipientName, 100) || typeof body.mobile !== 'string' || !/^[0-9]{11}$/.test(body.mobile)
    || !safeText(body.addressLine, 200) || !safeText(body.city, 60) || typeof body.isDefault !== 'boolean') return;
  return { id: body.id, label: body.label, recipientName: body.recipientName, mobile: body.mobile,
    addressLine: body.addressLine, city: body.city, isDefault: body.isDefault };
}
/** Allows legacy profile column widths while retaining only the Admin's documented read fields. */
export function projectProfileDetail(body: unknown): ProfileDetail | undefined {
  const summary = projectProfileSummary(body);
  if (!summary || !isRecord(body) || !boundedText(body.mobile, 30) || typeof body.mobileVerified !== 'boolean'
    || !optionalText(body.pendingMobile, 30) || !optionalText(body.email, 320)
    || !(body.dateOfBirth === null || isCalendarDate(body.dateOfBirth)) || !isCount(body.profileVersion)
    || !Array.isArray(body.addresses) || body.addresses.length > 3) return;
  const addresses = body.addresses.map(projectProfileAddress);
  if (addresses.some((item) => !item)) return;
  const valid = addresses.filter((item): item is ProfileAddress => !!item);
  if (new Set(valid.map((item) => item.id)).size !== valid.length || valid.filter((item) => item.isDefault).length > 1) return;
  return { ...summary, mobile: body.mobile, mobileVerified: body.mobileVerified, pendingMobile: body.pendingMobile,
    email: body.email, dateOfBirth: body.dateOfBirth, profileVersion: body.profileVersion, addresses: valid };
}


type AdminSession = Pick<SessionClient, 'authenticatedFetch'>;
/** Filters are sent in the POST body only; summary fields never include contacts or birth dates. */
export function searchProfiles(session: AdminSession, filter: ProfileFilter, page = 0): Promise<ProfilePage> {
  return session.authenticatedFetch('/api/admin/users/profile-search', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ...filter, page, size: 20 }),
  }, async (response) => {
    if (!response.ok) throw await boundedError(response);
    const result = projectProfilePage(await readJsonResponse(response));
    if (!result) throw invalidResponse(response.status);
    return result;
  });
}
async function readProfileResponse(response: Response): Promise<ProfileDetail> {
  if (!response.ok) throw await boundedError(response);
  const detail = projectProfileDetail(await readJsonResponse(response));
  if (!detail) throw invalidResponse(response.status);
  return detail;
}
/** Malformed route ids never reach the API. */
export async function loadProfile(session: AdminSession, id: string): Promise<ProfileDetail> {
  if (!isUserId(id)) throw new ApiError('NOT_FOUND', 400);
  return session.authenticatedFetch(`/api/admin/users/${id}/profile`, { method: 'GET' }, readProfileResponse);
}
