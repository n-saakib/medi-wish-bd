import { readFileSync } from 'node:fs';
import path from 'node:path';
import { inflateRawSync } from 'node:zlib';
import type { APIRequestContext, APIResponse, Page } from '@playwright/test';
import {
  activeProduct, createCategory, createProduct, equipmentDraft, expect, getProduct, medicineDraft, priceProduct, sendJson,
  token, type ApiActor, type Category, type Product, type ProductSummary,
} from './catalogSupport';
import { checkedTarget, psql, removeRole } from './testApi';

/**
 * Tickets 22 and 22.01 (catalog export) end-to-end helpers: the 20-column exchange schema (15 stored, 5 derived), the
 * export request, a CSV and an XLSX reader written for these tests (no extra dependency), the expected row of a Product,
 * the export dialog's locators and SQL helpers that change an issued token's role or session. Not a spec.
 */

export type ExportFormat = 'csv' | 'xlsx';

/** The 15 import template columns (Ticket 21 plan §4.0.1), in order: export and import share one schema. */
export const STORED_HEADERS = [
  'id', 'version', 'kind', 'name', 'brandName', 'genericName', 'dosageForm', 'manufacturer', 'category', 'saleUnit',
  'description', 'requireValidation', 'active', 'sellingPrice', 'mrp',
];

/** The five derived columns of Ticket 22.01 (implementation plan P1), appended after `mrp`; the import never reads them. */
export const DERIVED_HEADERS = [
  'derived.effectivePrice', 'derived.discountTargetType', 'derived.discountKind', 'derived.discountValue',
  'derived.discountSaving',
];

/** The 20 export columns: the stored ones, then the derived ones. */
export const HEADERS = [...STORED_HEADERS, ...DERIVED_HEADERS];

/** The eight text columns that get the CSV formula guard. */
export const TEXT_HEADERS = [
  'name', 'brandName', 'genericName', 'dosageForm', 'manufacturer', 'category', 'saleUnit', 'description',
];

const messages = JSON.parse(readFileSync(path.join(import.meta.dirname, '../../messages/en.json'), 'utf8')) as {
  errors: Record<string, string>;
};

/** The English export copy of implementation plan T3 step 2, plus the shared error texts from `messages/en.json`. */
export const exportCopy = {
  export: 'Export',
  title: 'Export products',
  scope: (count: number) => count === 1
    ? '1 product matches the applied filters.'
    : `${count} products match the applied filters.`,
  format: 'Format',
  csv: 'CSV',
  xlsx: 'Excel (.xlsx)',
  hint: "Exports catalog fields and today's derived prices; no customer or order data.",
  download: 'Download export',
  preparing: 'Preparing export…',
  done: 'Export downloaded.',
  cancel: 'Cancel',
  accessDenied: messages.errors.accessDenied,
  genericError: messages.errors.genericError,
};

export const exportFileName = /^medi-wish-catalog-\d{8}\.(csv|xlsx)$/;

/** The export route with `format` first; pass `undefined` as the format for the missing-format case. */
export function exportPath(format: string | undefined, query: Record<string, string> = {}): string {
  return `/api/staff/products/export?${new URLSearchParams({ ...(format ? { format } : {}), ...query })}`;
}

/**
 * One export request by `actor`. Without `extra` it is `actor.get`; with `extra` the actor's current Bearer header and
 * `extra.headers` go out on `extra.api` (`ApiActor.http` is private). Never throws on a non-2xx status.
 */
export async function exportFile(actor: ApiActor, format: string | undefined, query: Record<string, string> = {},
                                 extra?: { api: APIRequestContext; headers: Record<string, string> }): Promise<APIResponse> {
  const target = exportPath(format, query);
  if (!extra) return actor.get(target);
  return sendJson(extra.api, 'GET', target, undefined, { ...(await actor.authorization()), ...extra.headers });
}

/** The same export request with no credentials at all. */
export function anonymousExport(api: APIRequestContext, format: string | undefined,
                                query: Record<string, string> = {}): Promise<APIResponse> {
  return sendJson(api, 'GET', exportPath(format, query));
}

/** Sends a Bearer header captured earlier with `await actor.authorization()`; `actor.get` would renew it. */
export function sendWithBearer(api: APIRequestContext, bearer: Record<string, string>, target: string): Promise<APIResponse> {
  return sendJson(api, 'GET', target, undefined, bearer);
}

/**
 * Parses an export CSV: asserts and strips the UTF-8 BOM, then reads RFC 4180 records (comma, `"` quoting, `""` inside
 * quotes, CR/LF kept inside quoted cells, records ending at CRLF). Throws on a missing BOM, a quote error, a bare CR or
 * LF outside quotes, or a record whose length differs from the first record's.
 */
export function parseCsv(bytes: Buffer): string[][] {
  if (bytes.length < 3 || bytes[0] !== 0xef || bytes[1] !== 0xbb || bytes[2] !== 0xbf) {
    throw new Error('CSV does not start with the UTF-8 BOM EF BB BF');
  }
  const text = new TextDecoder('utf-8', { fatal: true }).decode(bytes.subarray(3));
  const records: string[][] = [];
  let record: string[] = [];
  let cell = '';
  // True after a quoted cell's closing quote: only a comma, CRLF or the end may follow.
  let closed = false;
  let index = 0;
  const endCell = () => {
    record.push(cell);
    cell = '';
    closed = false;
  };
  const endRecord = () => {
    endCell();
    if (records.length > 0 && record.length !== records[0].length) {
      throw new Error(`CSV record ${records.length + 1} has ${record.length} cells, the header ${records[0].length}`);
    }
    records.push(record);
    record = [];
  };
  while (index < text.length) {
    const char = text[index];
    if (char === '"' && cell === '' && !closed) {
      // A quoted cell: read to the closing quote; `""` is one quote; line breaks are kept.
      index += 1;
      for (;;) {
        if (index >= text.length) throw new Error('CSV has an unterminated quoted cell');
        if (text[index] === '"') {
          if (text[index + 1] === '"') { cell += '"'; index += 2; continue; }
          index += 1;
          break;
        }
        cell += text[index];
        index += 1;
      }
      closed = true;
    } else if (char === ',') {
      endCell();
      index += 1;
    } else if (text.startsWith('\r\n', index)) {
      endRecord();
      index += 2;
    } else if (char === '\r' || char === '\n') {
      throw new Error('CSV has a bare line break outside quotes; records must end at CRLF');
    } else if (closed) {
      throw new Error('CSV has text after a closing quote');
    } else if (char === '"') {
      throw new Error('CSV has a quote inside an unquoted cell');
    } else {
      cell += char;
      index += 1;
    }
  }
  // A last record without its CRLF.
  if (cell !== '' || closed || record.length > 0) endRecord();
  return records;
}

/** The five XML entities, numeric character references, then OOXML `_xHHHH_` escapes. */
function unescapeXml(text: string): string {
  return text
    .replace(/&(lt|gt|quot|apos|amp|#x[0-9a-fA-F]+|#[0-9]+);/g, (_, name: string) => {
      if (name.startsWith('#x')) return String.fromCodePoint(parseInt(name.slice(2), 16));
      if (name.startsWith('#')) return String.fromCodePoint(parseInt(name.slice(1), 10));
      return ({ lt: '<', gt: '>', quot: '"', apos: "'", amp: '&' } as Record<string, string>)[name];
    });
  // No `_xHHHH_` decoding: fastexcel writes such text literally, so decoding it would change real values.
}

/** The value of attribute `name` in a tag's attribute text, or `undefined`. */
function attribute(attributes: string, name: string): string | undefined {
  const match = new RegExp(`(?:^|\\s)${name}="([^"]*)"`).exec(attributes);
  return match ? unescapeXml(match[1]) : undefined;
}

/** The joined text of every `<t>` inside `xml` (rich-text runs), leaving out phonetic `<rPh>` runs. */
function textOf(xml: string): string {
  const visible = xml.replace(/<rPh\b[\s\S]*?<\/rPh>/g, '');
  return [...visible.matchAll(/<t\b[^>]*?(?:\/>|>([\s\S]*?)<\/t>)/g)].map((match) => unescapeXml(match[1] ?? '')).join('');
}

/** Every entry of a ZIP archive by name, read through the central directory; stored and deflated entries only. */
function unzip(bytes: Buffer): Map<string, Buffer> {
  let end = -1;
  for (let offset = bytes.length - 22; offset >= Math.max(0, bytes.length - 22 - 65_535); offset -= 1) {
    if (bytes.readUInt32LE(offset) === 0x06054b50) { end = offset; break; }
  }
  if (end < 0) throw new Error('XLSX is not a ZIP archive: no end of central directory');
  const count = bytes.readUInt16LE(end + 10);
  let offset = bytes.readUInt32LE(end + 16);
  const entries = new Map<string, Buffer>();
  for (let entry = 0; entry < count; entry += 1) {
    if (bytes.readUInt32LE(offset) !== 0x02014b50) throw new Error('XLSX has a broken central directory');
    const method = bytes.readUInt16LE(offset + 10);
    const compressedSize = bytes.readUInt32LE(offset + 20);
    const nameLength = bytes.readUInt16LE(offset + 28);
    const extraLength = bytes.readUInt16LE(offset + 30);
    const commentLength = bytes.readUInt16LE(offset + 32);
    const localOffset = bytes.readUInt32LE(offset + 42);
    const name = bytes.subarray(offset + 46, offset + 46 + nameLength).toString('utf8');
    if (bytes.readUInt32LE(localOffset) !== 0x04034b50) throw new Error(`XLSX entry ${name} has no local header`);
    const dataStart = localOffset + 30 + bytes.readUInt16LE(localOffset + 26) + bytes.readUInt16LE(localOffset + 28);
    const data = bytes.subarray(dataStart, dataStart + compressedSize);
    if (method === 0) entries.set(name, Buffer.from(data));
    else if (method === 8) entries.set(name, inflateRawSync(data));
    else throw new Error(`XLSX entry ${name} uses unsupported compression method ${method}`);
    offset += 46 + nameLength + extraLength + commentLength;
  }
  return entries;
}

/** Zero-based column index of a cell reference such as `C7`. */
function columnIndex(reference: string): number {
  const letters = /^([A-Z]+)/.exec(reference)?.[1] ?? '';
  return [...letters].reduce((total, letter) => total * 26 + letter.charCodeAt(0) - 64, 0) - 1;
}

export type ParsedXlsx = { sheetName: string; rows: string[][]; cellTypes: Set<string>; formulaCount: number };

/**
 * Reads the first worksheet of an XLSX file: its name from `xl/workbook.xml`, shared strings (`t="s"`) from
 * `xl/sharedStrings.xml` when present, inline strings (`t="inlineStr"`) and any other cell's `<v>` text. `cellTypes`
 * holds every `t` attribute seen (`n` for a valued cell without one); `formulaCount` counts `<f>` elements. Rows are
 * padded with `''` to the widest row.
 */
export function parseXlsx(bytes: Buffer): ParsedXlsx {
  const entries = unzip(bytes);
  const read = (name: string) => entries.get(name)?.toString('utf8');
  const workbook = read('xl/workbook.xml');
  if (!workbook) throw new Error('XLSX has no xl/workbook.xml');
  const sheetTag = /<sheet\b([^>]*?)\/?>/.exec(workbook);
  if (!sheetTag) throw new Error('XLSX workbook lists no sheet');
  const sheetName = attribute(sheetTag[1], 'name') ?? '';
  const relationId = attribute(sheetTag[1], 'r:id');
  let sheetPath = 'xl/worksheets/sheet1.xml';
  const relations = read('xl/_rels/workbook.xml.rels');
  if (relationId && relations) {
    for (const match of relations.matchAll(/<Relationship\b([^>]*?)\/?>/g)) {
      if (attribute(match[1], 'Id') !== relationId) continue;
      const target = attribute(match[1], 'Target') ?? '';
      sheetPath = target.startsWith('/') ? target.slice(1) : `xl/${target}`;
    }
  }
  const sheet = read(sheetPath);
  if (!sheet) throw new Error(`XLSX has no worksheet ${sheetPath}`);

  const sharedXml = read('xl/sharedStrings.xml');
  const shared = sharedXml
    ? [...sharedXml.matchAll(/<si\b[^>]*?(?:\/>|>([\s\S]*?)<\/si>)/g)].map((match) => textOf(match[1] ?? ''))
    : [];
  const cellTypes = new Set<string>();
  const formulaCount = [...sheet.matchAll(/<f[\s>/]/g)].length;
  const sheetData = /<sheetData\b[^>]*?(?:\/>|>([\s\S]*?)<\/sheetData>)/.exec(sheet)?.[1] ?? '';
  const rows: string[][] = [];
  for (const rowMatch of sheetData.matchAll(/<row\b[^>]*?(?:\/>|>([\s\S]*?)<\/row>)/g)) {
    const row: string[] = [];
    for (const cellMatch of (rowMatch[1] ?? '').matchAll(/<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
      const attributes = cellMatch[1];
      const body = cellMatch[2] ?? '';
      const reference = attribute(attributes, 'r');
      const column = reference ? columnIndex(reference) : row.length;
      const type = attribute(attributes, 't');
      const raw = /<v\b[^>]*>([\s\S]*?)<\/v>/.exec(body)?.[1];
      let value = '';
      if (type === 'inlineStr') {
        value = textOf(/<is\b[^>]*>([\s\S]*?)<\/is>/.exec(body)?.[1] ?? '');
      } else if (type === 's') {
        const sharedIndex = Number(raw);
        if (!Number.isInteger(sharedIndex) || sharedIndex < 0 || sharedIndex >= shared.length) {
          throw new Error(`XLSX cell ${reference ?? ''} points at a missing shared string`);
        }
        value = shared[sharedIndex];
      } else if (raw !== undefined) {
        value = unescapeXml(raw);
      }
      if (type !== undefined) cellTypes.add(type);
      else if (raw !== undefined) cellTypes.add('n');
      while (row.length < column) row.push('');
      row[column] = value;
    }
    rows.push(row);
  }
  const width = Math.max(0, ...rows.map((row) => row.length));
  for (const row of rows) while (row.length < width) row.push('');
  return { sheetName, rows, cellTypes, formulaCount };
}

/** First characters that make a CSV text cell look like a formula (implementation plan E5). */
const guardedStart = new Set(['=', '+', '-', '@', '\t', '\r', '\n', '＝', '＋', '－', '＠', "'"]);

/**
 * The five expected derived cells of a staff list or detail entry, in `DERIVED_HEADERS` order: the effective price and
 * the applied Discount's target type, kind, value and saving, `''` when absent. Never guarded: these are not text columns.
 */
export function expectedDerived(item: ProductSummary): string[] {
  const discount = item.appliedDiscount;
  return [item.effectivePrice ?? '', discount?.targetType ?? '', discount?.kind ?? '', discount?.value ?? '',
    discount?.saving ?? ''];
}

/**
 * The 20 expected cells of `product` (a staff detail response): the 15 stored cells (`null` → `''`; for `csv` one `'`
 * before a text-column value that starts with a guarded character; for `xlsx` raw values), then `expectedDerived`.
 */
export function expectedRow(product: Product, format: ExportFormat): string[] {
  const cells: (string | number | boolean | null)[] = [
    product.id, product.version, product.kind, product.name, product.brandName, product.genericName,
    product.dosageForm, product.manufacturer, product.categoryName, product.saleUnit, product.description,
    product.requireValidation, product.active, product.sellingPrice, product.mrp,
  ];
  const stored = cells.map((cell, index) => {
    const text = cell === null ? '' : String(cell);
    const guarded = format === 'csv' && TEXT_HEADERS.includes(STORED_HEADERS[index]) && guardedStart.has(text.charAt(0));
    return guarded ? `'${text}` : text;
  });
  return [...stored, ...expectedDerived(product)];
}

/** The five derived cells of an exported row (columns 16–20). */
export function derivedOf(row: string[]): string[] {
  return row.slice(STORED_HEADERS.length, HEADERS.length);
}

/** The cell of `row` under the header named `name`; throws when the header has no such column. */
export function cellOf(header: string[], row: string[], name: string): string {
  const index = header.indexOf(name);
  if (index < 0) throw new Error(`The header has no ${name} column`);
  return row[index];
}

export type ExportedRows = { header: string[]; rows: string[][]; byId: Map<string, string[]> };

/** Parses export bytes with the format's reader; `byId` maps the `id` cell to its row. */
export function fileRows(bytes: Buffer, format: ExportFormat): ExportedRows {
  const all = format === 'csv' ? parseCsv(bytes) : parseXlsx(bytes).rows;
  const [header = [], ...rows] = all;
  return { header, rows, byId: new Map(rows.map((row) => [row[0], row])) };
}

/** Parses an export response body with the format's reader; `byId` maps the `id` cell to its row. */
export async function rowsOf(response: APIResponse, format: ExportFormat): Promise<ExportedRows> {
  return fileRows(await response.body(), format);
}

/**
 * The fail-first positive control (test plan §3; 22.01 plan §3.2): an export by `actor` in `format` answers `200` and
 * its first row is the 20-column header. Returns the parsed file.
 */
export async function expectExportWorks(actor: ApiActor, query: Record<string, string> = {}, format: ExportFormat = 'csv') {
  const response = await exportFile(actor, format, query);
  expect(response.status(), 'the export route answers 200 (fails until Ticket 22 exists)').toBe(200);
  const parsed = await rowsOf(response, format);
  expect(parsed.header).toEqual(HEADERS);
  return parsed;
}

export type F3 = { category: Category; a: Product; b: Product; c: Product };

/**
 * Standard fixture F3 in a fresh category, created by `admin` and reread: A a fully filled, priced (`11.50`, MRP
 * `12.00`) and active Medicine; B an Equipment with empty optional fields, never priced; C a Medicine priced `100.00`
 * without MRP, left inactive. Names sort A, B, C.
 */
export async function createF3(admin: ApiActor): Promise<F3> {
  const mark = token();
  const category = await createCategory(admin, `Export F3 ${mark}`);
  const created = await activeProduct(admin, medicineDraft(category.id, {
    name: `Alpha export ${mark}`, description: 'Take after food.', saleUnit: 'Strip of 10 tablets',
  }), '11.50', '12.00');
  const unpriced = await createProduct(admin, equipmentDraft(category.id, { name: `Bravo export ${mark}`, manufacturer: null }));
  const inactive = await priceProduct(admin,
    await createProduct(admin, medicineDraft(category.id, { name: `Charlie export ${mark}` })), '100.00');
  return {
    category,
    a: await getProduct(admin, created.id),
    b: await getProduct(admin, unpriced.id),
    c: await getProduct(admin, inactive.id),
  };
}

/** The export dialog and its trigger, by role and accessible name. */
export function exportDialog(page: Page) {
  const dialog = page.getByRole('dialog', { name: exportCopy.title });
  return {
    open: page.getByRole('button', { name: exportCopy.export, exact: true }),
    dialog,
    format: dialog.getByRole('group', { name: exportCopy.format }),
    csv: dialog.getByRole('radio', { name: exportCopy.csv, exact: true }),
    xlsx: dialog.getByRole('radio', { name: exportCopy.xlsx, exact: true }),
    // The button's text changes to "Preparing export…" while busy, so one locator matches both names.
    download: dialog.getByRole('button', { name: new RegExp(`^(?:${exportCopy.download}|${exportCopy.preparing})$`) }),
    cancel: dialog.getByRole('button', { name: exportCopy.cancel, exact: true }),
    /** The dialog's one-line description of the file's content (`exportHint`). */
    hint: dialog.locator('.hint'),
    alert: dialog.getByRole('alert'),
    preparing: dialog.getByRole('status'),
    downloaded: page.getByRole('status').filter({ hasText: exportCopy.done }),
  };
}

/** Runs `action` and returns the one download it starts: the suggested file name and the saved bytes. */
export async function downloadFrom(page: Page, action: () => Promise<unknown>): Promise<{ fileName: string; bytes: Buffer }> {
  const [download] = await Promise.all([page.waitForEvent('download'), action()]);
  const saved = await download.path();
  return { fileName: download.suggestedFilename(), bytes: readFileSync(saved) };
}

/** Makes the synthetic Admin `username` a Customer with SQL, so a token already issued belongs to a Customer. */
export function demote(username: string): void {
  removeRole(username, 'ADMIN');
}

/** Revokes every session of the synthetic User `username` with SQL, storing the reason code a sign-out stores. */
export function revokeSessions(username: string): void {
  const schema = checkedTarget('revokeSessions', username);
  psql(`UPDATE ${schema}.user_sessions SET revoked_at = now(), revoked_reason = 'logout' WHERE user_id = (SELECT id FROM`
    + ` ${schema}.users WHERE username = '${username}');`);
}
