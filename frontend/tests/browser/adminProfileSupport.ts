import { checkedTarget, psql } from './testApi';

export const profileSummaryFields = ['accountState', 'createdAt', 'fullName', 'id', 'role', 'username'];
export const profileDetailFields = [...profileSummaryFields, 'addresses', 'dateOfBirth', 'email', 'mobile',
  'mobileVerified', 'pendingMobile', 'profileVersion'].sort();
export const profileAddressFields = ['addressLine', 'city', 'id', 'isDefault', 'label', 'mobile', 'recipientName'];
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
function checkedId(id: string): string {
  if (!uuid.test(id)) throw new Error('Admin profile helpers accept only UUID ids');
  return id;
}
/** Only the subject's PROFILE_VIEW entries, ordered independently of the other browser project's activity. */
export function profileAccessRowIds(userId: string): string[] {
  const schema = checkedTarget('profileAccessRowIds');
  checkedId(userId);
  const rows = psql(`SELECT coalesce(json_agg(id ORDER BY occurred_at, id), '[]'::json)`
    + ` FROM ${schema}.admin_profile_access_events WHERE subject_user_id = '${userId}'::uuid AND kind = 'PROFILE_VIEW';`);
  if (!rows) throw new Error('Missing profile audit database projection');
  return JSON.parse(rows) as string[];
}

export type ProfileAccessRow = { id: string; kind: string; subjectUserId: string | null; actorUserId: string | null };
/** Reads only explicitly captured audit ids, so the demo can verify ON DELETE SET NULL retention. */
export function profileAccessRowsById(ids: string[]): ProfileAccessRow[] {
  const schema = checkedTarget('profileAccessRowsById');
  ids.forEach(checkedId);
  if (!ids.length) return [];
  const rows = psql(`SELECT coalesce(json_agg(json_build_object('id', id, 'kind', kind,`
    + ` 'subjectUserId', subject_user_id, 'actorUserId', actor_user_id) ORDER BY occurred_at, id), '[]'::json)`
    + ` FROM ${schema}.admin_profile_access_events WHERE id IN (${ids.map((id) => `'${id}'::uuid`).join(', ')});`);
  if (!rows) throw new Error('Missing profile audit database projection');
  return JSON.parse(rows) as ProfileAccessRow[];
}
/** A deletion stand-in only for this run's checked synthetic User. */
export function deleteUser(username: string): void {
  const schema = checkedTarget('deleteUser', username);
  const removed = psql(`DELETE FROM ${schema}.users WHERE username = '${username}' RETURNING id;`);
  if (!removed) throw new Error('No synthetic User to delete');
}
