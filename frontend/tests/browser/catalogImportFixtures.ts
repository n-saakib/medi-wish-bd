import { crc32, deflateRawSync } from 'node:zlib';
import { pngFixture } from './imageFixtures';

/**
 * Ticket 21 (catalog import) synthetic file builders: CSV and XLSX bytes made from rows, and the hazardous workbooks
 * the import must refuse. Pure and dependency-free (no Playwright import), so `tests/catalogImportFixtures.test.ts`
 * checks them with Vitest.
 */

/** The 15 template columns of plan §4.0.1, in template order. */
export const importHeader = [
  'id', 'version', 'kind', 'name', 'brandName', 'genericName', 'dosageForm', 'manufacturer', 'category', 'saleUnit',
  'description', 'requireValidation', 'active', 'sellingPrice', 'mrp',
] as const;
export type ImportColumn = typeof importHeader[number];

/** One file row: cells by template column; extra keys serve custom headers (for example `effectivePrice`). */
export type ImportRow = Partial<Record<ImportColumn, string>> & { [extra: string]: string | undefined };

/** A row with all 15 template cells; a column not given is blank. */
export function row(values: ImportRow): Record<ImportColumn, string> & ImportRow {
  const filled = Object.fromEntries(importHeader.map((column) => [column, ''])) as Record<ImportColumn, string>;
  for (const [column, value] of Object.entries(values)) if (value !== undefined) (filled as ImportRow)[column] = value;
  return filled;
}

/** `n` rows from `makeRow(index)`, index from 0. */
export function manyRows(n: number, makeRow: (index: number) => ImportRow): ImportRow[] {
  return Array.from({ length: n }, (_, index) => makeRow(index));
}

/**
 * The cell for header `name` in `values`: the exact key first, then the template column it names without case or
 * surrounding space, so a shuffled or mixed-case header still finds the row's values.
 */
function cell(values: ImportRow, name: string): string {
  if (values[name] !== undefined) return values[name] ?? '';
  const column = importHeader.find((candidate) => candidate.toLowerCase() === name.trim().toLowerCase());
  return (column && values[column]) ?? '';
}

export type CsvOptions = { header?: readonly string[]; bom?: boolean; lineEnd?: string };

function csvField(value: string): string {
  return /[",\r\n]/.test(value) ? `"${value.replace(/"/g, '""')}"` : value;
}

/** A UTF-8 CSV with RFC 4180 quoting; the header defaults to `importHeader` and each line ends with `lineEnd` (CRLF). */
export function csv(rows: readonly ImportRow[], options: CsvOptions = {}): Buffer {
  const { header = importHeader, bom = false, lineEnd = '\r\n' } = options;
  const lines = [header.map(csvField).join(','), ...rows.map((values) => header.map((name) => csvField(cell(values, name)))
    .join(','))];
  return Buffer.from(`${bom ? '﻿' : ''}${lines.map((line) => line + lineEnd).join('')}`, 'utf8');
}

/** A valid create row used to fill the hazard workbooks when the caller gives no rows. */
const sampleRow: ImportRow = {
  kind: 'EQUIPMENT', name: 'Synthetic import item', category: 'Synthetic category', saleUnit: '1 piece',
  requireValidation: 'false',
};

/**
 * A CSV of at least `bytes` bytes: the header and valid synthetic create rows whose descriptions pad the size. Used for
 * the body-size limit, so its row count is whatever the size needs.
 */
export function bigCsv(bytes: number): Buffer {
  const rows: ImportRow[] = [];
  const description = 'Synthetic padding text. '.repeat(160);
  const headerSize = csv([]).length;
  let size = headerSize;
  while (size < bytes) {
    const next = { ...sampleRow, name: `Synthetic padded item ${rows.length + 1}`, description };
    rows.push(next);
    size += csv([next]).length - headerSize;
  }
  const file = csv(rows);
  if (file.length < bytes) throw new Error('bigCsv did not reach the requested size');
  return file;
}

// ---- XLSX ----

type ZipEntry = { name: string; data: Buffer };

/** A zip archive with every entry deflated, UTF-8 names and no extra fields. */
function zip(entries: readonly ZipEntry[]): Buffer {
  const locals: Buffer[] = [];
  const centrals: Buffer[] = [];
  let offset = 0;
  for (const { name, data } of entries) {
    const fileName = Buffer.from(name, 'utf8');
    const compressed = deflateRawSync(data);
    const checksum = crc32(data);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(0x0800, 6);
    local.writeUInt16LE(8, 8);
    local.writeUInt16LE(0, 10);
    local.writeUInt16LE(0x21, 12);
    local.writeUInt32LE(checksum, 14);
    local.writeUInt32LE(compressed.length, 18);
    local.writeUInt32LE(data.length, 22);
    local.writeUInt16LE(fileName.length, 26);
    local.writeUInt16LE(0, 28);
    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(20, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt16LE(0x0800, 8);
    central.writeUInt16LE(8, 10);
    central.writeUInt16LE(0, 12);
    central.writeUInt16LE(0x21, 14);
    central.writeUInt32LE(checksum, 16);
    central.writeUInt32LE(compressed.length, 20);
    central.writeUInt32LE(data.length, 24);
    central.writeUInt16LE(fileName.length, 28);
    central.writeUInt32LE(offset, 42);
    locals.push(local, fileName, compressed);
    centrals.push(central, fileName);
    offset += local.length + fileName.length + compressed.length;
  }
  const directory = Buffer.concat(centrals);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(entries.length, 8);
  end.writeUInt16LE(entries.length, 10);
  end.writeUInt32LE(directory.length, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, directory, end]);
}

const mainNamespace = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main';
const relationshipTypes = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
const declaration = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';
const workbookType = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml';
const macroWorkbookType = 'application/vnd.ms-excel.sheet.macroEnabled.main+xml';

/** Escapes XML text; a carriage return becomes `&#13;`, since XML readers would otherwise turn CRLF into LF. */
function xmlText(value: string): string {
  return value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
    .replace(/\r/g, '&#13;');
}

/** The spreadsheet column letters for a 0-based index: 0 → A, 25 → Z, 26 → AA. */
export function columnLetter(index: number): string {
  let letters = '';
  for (let rest = index + 1; rest > 0; rest = Math.floor((rest - 1) / 26)) {
    letters = String.fromCharCode(65 + ((rest - 1) % 26)) + letters;
  }
  return letters;
}

export type XlsxFormula = { row: number; column: string; expression: string; cached: string };
export type XlsxOptions = {
  /** Replaces the header row (shuffled, missing, duplicate or extra names); cells map by the header used. */
  header?: readonly string[];
  /** Writes text through `xl/sharedStrings.xml` (`t="s"`) instead of inline strings. */
  sharedStrings?: boolean;
  /** Replaces one cell of the first sheet (sheet row number, header row 1) by a formula with a cached value. */
  formula?: XlsxFormula;
  /** Columns of the first sheet marked hidden. */
  hiddenColumns?: readonly string[];
  /** Rows of a second sheet, after the first, with the same header. */
  secondSheet?: readonly ImportRow[];
  /** Columns whose number-like values are written as numeric cells. */
  numericCells?: readonly string[];
};

type SheetSpec = { rows: readonly ImportRow[]; formula?: XlsxFormula; hiddenColumns?: readonly string[] };

/** Writes worksheet XML; `strings` collects shared strings when given. */
function sheetXml(header: readonly string[], sheet: SheetSpec, numericCells: readonly string[], strings?: string[]): string {
  const textCell = (reference: string, value: string) => {
    if (!strings) return `<c r="${reference}" t="inlineStr"><is><t xml:space="preserve">${xmlText(value)}</t></is></c>`;
    let index = strings.indexOf(value);
    if (index < 0) index = strings.push(value) - 1;
    return `<c r="${reference}" t="s"><v>${index}</v></c>`;
  };
  if (sheet.formula && (sheet.formula.row < 2 || sheet.formula.row > sheet.rows.length + 1
    || !header.includes(sheet.formula.column))) {
    throw new Error('The formula cell must be in a data row and a header column');
  }
  const lines = [header.map((name, index) => textCell(`${columnLetter(index)}1`, name)).join('')];
  sheet.rows.forEach((values, rowIndex) => {
    const sheetRow = rowIndex + 2;
    lines.push(header.map((name, index) => {
      const reference = `${columnLetter(index)}${sheetRow}`;
      const { formula } = sheet;
      if (formula && formula.row === sheetRow && formula.column === name) {
        const expression = xmlText(formula.expression.replace(/^=/, ''));
        return /^-?\d+(\.\d+)?$/.test(formula.cached)
          ? `<c r="${reference}"><f>${expression}</f><v>${formula.cached}</v></c>`
          : `<c r="${reference}" t="str"><f>${expression}</f><v>${xmlText(formula.cached)}</v></c>`;
      }
      const value = cell(values, name);
      if (value === '') return '';
      if (numericCells.includes(name) && /^-?\d+(\.\d+)?$/.test(value)) return `<c r="${reference}"><v>${value}</v></c>`;
      return textCell(reference, value);
    }).join(''));
  });
  const hidden = header.map((name, index) => (sheet.hiddenColumns?.includes(name) ? index + 1 : 0)).filter(Boolean);
  const cols = hidden.length === 0 ? ''
    : `<cols>${hidden.map((position) => `<col min="${position}" max="${position}" width="0" hidden="1"/>`).join('')}</cols>`;
  const data = lines.map((cells, index) => `<row r="${index + 1}">${cells}</row>`).join('');
  return `${declaration}<worksheet xmlns="${mainNamespace}">${cols}<sheetData>${data}</sheetData></worksheet>`;
}

type PartOptions = XlsxOptions & { macro?: boolean };

/** The workbook's zip entries, in a fixed order, before any hazard is added. */
function workbookEntries(rows: readonly ImportRow[], options: PartOptions = {}): ZipEntry[] {
  const { header = importHeader, sharedStrings = false, secondSheet, numericCells = [], macro = false } = options;
  const strings = sharedStrings ? [] as string[] : undefined;
  const sheets = [sheetXml(header, { rows, formula: options.formula, hiddenColumns: options.hiddenColumns }, numericCells,
    strings)];
  if (secondSheet) sheets.push(sheetXml(header, { rows: secondSheet }, numericCells, strings));

  const overrides = [
    `<Override PartName="/xl/workbook.xml" ContentType="${macro ? macroWorkbookType : workbookType}"/>`,
    ...sheets.map((_, index) => `<Override PartName="/xl/worksheets/sheet${index + 1}.xml"`
      + ' ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>'),
    ...(strings ? ['<Override PartName="/xl/sharedStrings.xml"'
      + ' ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sharedStrings+xml"/>'] : []),
  ];
  const contentTypes = `${declaration}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">`
    + '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>'
    + '<Default Extension="xml" ContentType="application/xml"/>'
    + (macro ? '<Default Extension="bin" ContentType="application/vnd.ms-office.vbaProject"/>' : '')
    + `${overrides.join('')}</Types>`;
  const rootRels = `${declaration}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">`
    + `<Relationship Id="rId1" Type="${relationshipTypes}/officeDocument" Target="xl/workbook.xml"/></Relationships>`;
  const workbook = `${declaration}<workbook xmlns="${mainNamespace}" xmlns:r="${relationshipTypes}"><sheets>`
    + sheets.map((_, index) => `<sheet name="Sheet${index + 1}" sheetId="${index + 1}" r:id="rId${index + 1}"/>`).join('')
    + '</sheets></workbook>';
  const relations = [
    ...sheets.map((_, index) => `<Relationship Id="rId${index + 1}" Type="${relationshipTypes}/worksheet"`
      + ` Target="worksheets/sheet${index + 1}.xml"/>`),
    ...(strings ? [`<Relationship Id="rId${sheets.length + 1}" Type="${relationshipTypes}/sharedStrings"`
      + ' Target="sharedStrings.xml"/>'] : []),
    ...(macro ? ['<Relationship Id="rIdVba" Type="http://schemas.microsoft.com/office/2006/relationships/vbaProject"'
      + ' Target="vbaProject.bin"/>'] : []),
  ];
  const workbookRels = `${declaration}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">`
    + `${relations.join('')}</Relationships>`;

  const entries: ZipEntry[] = [
    { name: '[Content_Types].xml', data: Buffer.from(contentTypes) },
    { name: '_rels/.rels', data: Buffer.from(rootRels) },
    { name: 'xl/workbook.xml', data: Buffer.from(workbook) },
    { name: 'xl/_rels/workbook.xml.rels', data: Buffer.from(workbookRels) },
    ...sheets.map((xml, index) => ({ name: `xl/worksheets/sheet${index + 1}.xml`, data: Buffer.from(xml) })),
  ];
  if (strings) {
    const items = strings.map((value) => `<si><t xml:space="preserve">${xmlText(value)}</t></si>`).join('');
    entries.push({ name: 'xl/sharedStrings.xml', data: Buffer.from(
      `${declaration}<sst xmlns="${mainNamespace}" count="${strings.length}" uniqueCount="${strings.length}">${items}</sst>`) });
  }
  return entries;
}

/** A minimal XLSX workbook whose first sheet holds the header and `rows`; inline strings unless `sharedStrings`. */
export function xlsx(rows: readonly ImportRow[], options: XlsxOptions = {}): Buffer {
  return zip(workbookEntries(rows, options));
}

// ---- Hazards: each must be refused as IMPORT_FILE_INVALID ----

/** A macro-enabled workbook: the macroEnabled main content type and an `xl/vbaProject.bin` entry. */
export function macroWorkbook(rows: readonly ImportRow[] = [sampleRow]): Buffer {
  return zip([...workbookEntries(rows, { macro: true }),
    { name: 'xl/vbaProject.bin', data: Buffer.from('Synthetic VBA project placeholder') }]);
}

/** A zip bomb: the normal workbook parts plus one entry that inflates to 40 MiB of zeros. */
export function zipBomb(rows: readonly ImportRow[] = [sampleRow]): Buffer {
  return zip([...workbookEntries(rows), { name: 'xl/media/zeros.bin', data: Buffer.alloc(40 * 1024 * 1024) }]);
}

/** A workbook with exactly `n` zip entries (the 5 normal parts plus small filler entries). */
export function manyEntries(n: number, rows: readonly ImportRow[] = [sampleRow]): Buffer {
  const entries = workbookEntries(rows);
  if (n < entries.length) throw new Error(`manyEntries needs at least ${entries.length} entries`);
  for (let index = entries.length; index < n; index += 1) {
    entries.push({ name: `xl/media/filler${index}.txt`, data: Buffer.from(`filler ${index}`) });
  }
  return zip(entries);
}

/** A workbook whose `xl/worksheets/sheet1.xml` entry appears twice. */
export function duplicateEntry(rows: readonly ImportRow[] = [sampleRow]): Buffer {
  const entries = workbookEntries(rows);
  const sheet = entries.find(({ name }) => name === 'xl/worksheets/sheet1.xml');
  if (!sheet) throw new Error('No first sheet');
  return zip([...entries, sheet]);
}

/** A workbook whose `sheet1.xml` declares a DOCTYPE with an entity, used in the first data row's `name` cell. */
export function doctypeWorkbook(rows: readonly ImportRow[] = [sampleRow]): Buffer {
  const placeholder = 'doctype-entity-placeholder';
  const entries = workbookEntries([{ ...rows[0], name: placeholder }, ...rows.slice(1)]);
  const sheet = entries.find(({ name }) => name === 'xl/worksheets/sheet1.xml');
  if (!sheet) throw new Error('No first sheet');
  sheet.data = Buffer.from(sheet.data.toString('utf8')
    .replace(declaration, `${declaration}<!DOCTYPE worksheet [<!ENTITY marker "Synthetic entity text">]>\n`)
    .replace(placeholder, '&marker;'));
  return zip(entries);
}

/** A legacy Excel 97–2003 (OLE2) signature, `D0 CF 11 E0 A1 B1 1A E1`, padded with zeros to 512 bytes. */
export function legacyXls(): Buffer {
  const bytes = Buffer.alloc(512);
  Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]).copy(bytes);
  return bytes;
}

/** A valid tiny PNG: real image bytes that are not a spreadsheet. */
export function notSpreadsheet(): Buffer {
  return pngFixture(2, 2, 21);
}
