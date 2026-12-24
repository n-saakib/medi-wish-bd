import { checkedTarget, psql } from './testApi';

const profileSummaryFields = ['accountState', 'createdAt', 'fullName', 'id', 'role', 'username'];
export const profileDetailFields = [...profileSummaryFields, 'addresses', 'dateOfBirth', 'email', 'mobile',
  'profileVersion'].sort();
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
