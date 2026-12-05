import { randomBytes } from 'node:crypto';
import { expect, test } from '@playwright/test';
import { rolledBackSql } from './testApi';

/**
 * Ticket 21 database guarantees (changeset `021-catalog-imports`, plan §4.0.6), checked in the schema the test API
 * migrated. Every statement runs in a transaction that is rolled back, so nothing is left behind.
 */

const expectedColumns = [
  'id uuid',
  'file_sha256 character',
  'occurred_at timestamp with time zone',
  'actor_user_id uuid',
  'created_count integer',
  'updated_count integer',
  'unchanged_count integer',
  'price_cells_ignored integer',
  'request_id character varying',
  // Ticket 22.01 (migration 022): rows whose derived cells differ from today's values; still no cell values.
  'derived_cells_ignored integer',
];

function insertImport(hash: string, createdCount: number): string {
  return `INSERT INTO catalog_imports (id, file_sha256, occurred_at, created_count)
    VALUES (gen_random_uuid(), '${hash}', now(), ${createdCount});`;
}

test('E2E-21-13 Import table and its guards exist', { tag: ['@t21', '@t21-T2'] }, () => {
  const columns = rolledBackSql(`SELECT column_name || ' ' || data_type FROM information_schema.columns
    WHERE table_schema = current_schema() AND table_name = 'catalog_imports' ORDER BY ordinal_position;`);
  expect(columns.error).toBe('');
  const lines = columns.output === '' ? [] : columns.output.split(/\r?\n/);
  // Exactly these columns: no file name, file bytes or cell values are stored.
  expect(lines).toEqual(expectedColumns);

  const hash = randomBytes(32).toString('hex');
  // A positive control proves the statement itself is valid, so each refusal below is the constraint's.
  expect(rolledBackSql(insertImport(hash, 1)).error).toBe('');
  expect(rolledBackSql(insertImport('x', 0)).error).toMatch(/ck_catalog_imports_sha256/);
  expect(rolledBackSql(insertImport(hash, 1001)).error).toMatch(/ck_catalog_imports_counts/);
  expect(rolledBackSql(insertImport(hash, 1) + insertImport(hash, 1)).error).toMatch(/uk_catalog_imports_creating_file/);
  expect(rolledBackSql(insertImport(hash, 0) + insertImport(hash, 0)).error).toBe('');
});
