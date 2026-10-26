import { execFileSync } from 'node:child_process';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { deleteUser, profileAccessRowIds, profileAccessRowsById } from './browser/adminProfileSupport';
import { testSchemaVariable } from './browser/testApi';

vi.mock('node:child_process', () => ({ execFileSync: vi.fn(), spawn: vi.fn() }));
const schema = 'mw_browser_123456abcdef';
const id = '3f6b2d1e-8a4c-4b7e-9d2f-0a1b2c3d4e5f';
beforeEach(() => { vi.stubEnv(testSchemaVariable, schema); vi.stubEnv('TEST_DB_HOST', '127.0.0.1'); vi.stubEnv('TEST_DB_PORT', '55433'); });
afterEach(() => { vi.unstubAllEnvs(); vi.resetAllMocks(); });
describe('Admin profile audit helpers', () => {
  it('reads only the subject’s ordered PROFILE_VIEW row ids', () => {
    vi.mocked(execFileSync).mockReturnValue(JSON.stringify([id]));
    expect(profileAccessRowIds(id)).toEqual([id]);
    const sql = (vi.mocked(execFileSync).mock.calls[0][2] as { input: string }).input;
    expect(sql).toContain(`${schema}.admin_profile_access_events`);
    expect(sql).toContain(`subject_user_id = '${id}'::uuid`);
    expect(sql).toContain("kind = 'PROFILE_VIEW'");
    expect(sql).toContain('ORDER BY occurred_at, id');
  });
});


it('preserves view-row ids after subject deletion, restricting SQL to requested ids and the checked user', () => {
  const row = { id, kind: 'PROFILE_VIEW', subjectUserId: null, actorUserId: id };
  vi.mocked(execFileSync).mockReturnValueOnce(JSON.stringify([row])).mockReturnValueOnce(id);
  expect(profileAccessRowsById([id])).toEqual([row]);
  const sql = (vi.mocked(execFileSync).mock.calls[0][2] as { input: string }).input;
  expect(sql).toContain(`${schema}.admin_profile_access_events`);
  expect(sql).toContain(`WHERE id IN ('${id}'::uuid)`);
  expect(sql).toContain("'subjectUserId', subject_user_id");
  expect(sql).toContain("'actorUserId', actor_user_id");
  deleteUser('synthetic.user');
  const deletion = (vi.mocked(execFileSync).mock.calls[1][2] as { input: string }).input;
  expect(deletion).toBe(`DELETE FROM ${schema}.users WHERE username = 'synthetic.user' RETURNING id;`);
});

describe('Admin profile helper refusal guards', () => {
  it.each(['', 'public', 'mw_browser_123456abcdeg', 'mw_browser_123456abcdef;DROP'])('refuses unsafe schema %j before SQL', (value) => {
    vi.stubEnv(testSchemaVariable, value);
    expect(() => profileAccessRowIds(id)).toThrow(/schema/);
    expect(() => profileAccessRowsById([id])).toThrow(/schema/);
    expect(() => deleteUser('synthetic.user')).toThrow(/schema/);
    expect(execFileSync).not.toHaveBeenCalled();
  });
  it.each(['', "x' OR true--", 'not-a-uuid', id + ';DROP'])('refuses non-UUID audit/subject ids %j before SQL', (value) => {
    expect(() => profileAccessRowIds(value)).toThrow(/UUID/);
    expect(() => profileAccessRowsById([id, value])).toThrow(/UUID/);
    expect(execFileSync).not.toHaveBeenCalled();
  });
  it.each(["x' OR true--", 'ab', 'a'.repeat(51), 'Name', 'user@example.test'])('refuses invalid username %j before SQL', (value) => {
    expect(() => deleteUser(value)).toThrow(/synthetic usernames/);
    expect(execFileSync).not.toHaveBeenCalled();
  });
  it('returns empty collections without widening the requested audit scope', () => {
    expect(profileAccessRowsById([])).toEqual([]);
    expect(execFileSync).not.toHaveBeenCalled();
    vi.mocked(execFileSync).mockReturnValue('[]');
    expect(profileAccessRowIds(id)).toEqual([]);
    expect(profileAccessRowsById([id])).toEqual([]);
  });
  it('refuses missing or corrupt database projections and a missing deletion target', () => {
    vi.mocked(execFileSync).mockReturnValue('');
    expect(() => profileAccessRowIds(id)).toThrow(/projection/);
    expect(() => profileAccessRowsById([id])).toThrow(/projection/);
    expect(() => deleteUser('synthetic.user')).toThrow(/No synthetic User/);
    vi.mocked(execFileSync).mockReturnValue('invalid json');
    expect(() => profileAccessRowIds(id)).toThrow();
    expect(() => profileAccessRowsById([id])).toThrow();
  });
});
