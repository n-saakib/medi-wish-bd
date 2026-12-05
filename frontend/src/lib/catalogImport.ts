import { boundedError, boundedText, invalidResponse, isRecord, readJsonResponse } from './api';
import type { SessionClient } from './session';

/** The 15 template columns, in template order (the header of `public/catalog-import-template.csv`). */
export const templateColumns = [
  'id', 'version', 'kind', 'name', 'brandName', 'genericName', 'dosageForm', 'manufacturer', 'category', 'saleUnit',
  'description', 'requireValidation', 'active', 'sellingPrice', 'mrp',
] as const;
export type TemplateColumn = typeof templateColumns[number];

export const importProblemCodes = [
  'REQUIRED', 'INVALID', 'FORMULA', 'UNKNOWN_PRODUCT', 'DUPLICATE_ID', 'KIND_MISMATCH', 'UNKNOWN_CATEGORY', 'STALE',
  'PRICE_REQUIRED', 'PRICE_ABOVE_MRP', 'MRP_NEEDS_PRICE',
] as const;
export type ImportProblemCode = typeof importProblemCodes[number];

export type ImportProblem = { row: number; column: TemplateColumn | null; code: ImportProblemCode; product: string | null };
export type ImportReport = {
  applied: boolean; rows: number; created: number; updated: number; unchanged: number; priceCellsIgnored: number;
  derivedCellsIgnored: number; problemRows: number; problems: ImportProblem[];
};
export type ImportPrecheck = 'wrongType' | 'empty' | 'tooLarge';

/** The global multipart file limit (3 MiB); the server refuses anything larger. */
export const maxImportFileBytes = 3 * 1024 * 1024;
const maxRows = 1000;
const maxProblems = 100;
/** A full report (100 problems with 160-character names) exceeds the 16 KiB default JSON bound. */
const maxReportBytes = 256 * 1024;

/** Stops a file the server would refuse before any request: wrong extension, empty, or over 3 MiB. */
export function precheckImportFile(file: Pick<File, 'name' | 'size'>): ImportPrecheck | null {
  if (!/\.(?:csv|xlsx)$/i.test(file.name)) return 'wrongType';
  if (file.size < 1) return 'empty';
  return file.size > maxImportFileBytes ? 'tooLarge' : null;
}

function count(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 && value <= maxRows;
}

function projectProblem(value: unknown): ImportProblem | undefined {
  if (!isRecord(value) || typeof value.row !== 'number' || !Number.isSafeInteger(value.row)
      || value.row < 2 || value.row > maxRows + 1
      || !(value.column === null || (templateColumns as readonly unknown[]).includes(value.column))
      || !(importProblemCodes as readonly unknown[]).includes(value.code)
      || !(value.product === null || boundedText(value.product, 160))) return undefined;
  return { row: value.row, column: value.column as TemplateColumn | null, code: value.code as ImportProblemCode,
    product: value.product };
}

/** Strictly projects an import report (plan §4.0.3); anything outside the contract is refused. */
export function projectImportReport(value: unknown): ImportReport | undefined {
  if (!isRecord(value) || typeof value.applied !== 'boolean' || !count(value.rows) || !count(value.created)
      || !count(value.updated) || !count(value.unchanged) || !count(value.priceCellsIgnored)
      || !count(value.derivedCellsIgnored)
      || !count(value.problemRows) || !Array.isArray(value.problems) || value.problems.length > maxProblems
      || (value.problemRows === 0) !== (value.problems.length === 0) || (value.applied && value.problemRows > 0)
      || value.rows < 1 || value.priceCellsIgnored > value.rows || value.derivedCellsIgnored > value.rows
      || value.created + value.updated + value.unchanged + value.problemRows !== value.rows) return undefined;
  const problems: ImportProblem[] = [];
  for (const item of value.problems) {
    const problem = projectProblem(item);
    if (!problem || (problems.length > 0 && problem.row < problems[problems.length - 1].row)) return undefined;
    problems.push(problem);
  }
  return { applied: value.applied, rows: value.rows, created: value.created, updated: value.updated,
    unchanged: value.unchanged, priceCellsIgnored: value.priceCellsIgnored,
    derivedCellsIgnored: value.derivedCellsIgnored, problemRows: value.problemRows, problems };
}

async function readReport(response: Response): Promise<ImportReport> {
  if (response.status !== 200) {
    if (!response.ok) throw await boundedError(response);
    throw invalidResponse(response.status);
  }
  const report = projectImportReport(await readJsonResponse(response, maxReportBytes));
  if (!report) throw invalidResponse(response.status);
  return report;
}

/** Multipart import requests through the shared session client; the browser sets the multipart Content-Type. */
export function createCatalogImportClient(session: Pick<SessionClient, 'authenticatedFetch'>) {
  return {
    preview(file: File) {
      const body = new FormData(); body.append('file', file);
      return session.authenticatedFetch('/api/staff/catalog-imports/preview', { method: 'POST', body }, readReport);
    },
    apply(id: string, file: File) {
      const body = new FormData(); body.append('id', id); body.append('file', file);
      return session.authenticatedFetch('/api/staff/catalog-imports', { method: 'POST', body }, readReport);
    },
  };
}
