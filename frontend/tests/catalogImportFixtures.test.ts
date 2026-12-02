import { crc32, inflateRawSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import {
  bigCsv, columnLetter, csv, doctypeWorkbook, duplicateEntry, importHeader, legacyXls, macroWorkbook, manyEntries, manyRows,
  notSpreadsheet, row, xlsx, zipBomb,
} from './browser/catalogImportFixtures';

/** An independent zip reader: walks the central directory, then inflates each entry and checks its CRC-32. */
function unzip(bytes: Buffer): { name: string; data: Buffer }[] {
  let end = bytes.length - 22;
  while (end >= 0 && bytes.readUInt32LE(end) !== 0x06054b50) end -= 1;
  expect(end).toBeGreaterThanOrEqual(0);
  const count = bytes.readUInt16LE(end + 10);
  let offset = bytes.readUInt32LE(end + 16);
  const entries: { name: string; data: Buffer }[] = [];
  for (let index = 0; index < count; index += 1) {
    expect(bytes.readUInt32LE(offset)).toBe(0x02014b50);
    const method = bytes.readUInt16LE(offset + 10);
    const checksum = bytes.readUInt32LE(offset + 16);
    const compressedSize = bytes.readUInt32LE(offset + 20);
    const size = bytes.readUInt32LE(offset + 24);
    const nameLength = bytes.readUInt16LE(offset + 28);
    const extraLength = bytes.readUInt16LE(offset + 30);
    const commentLength = bytes.readUInt16LE(offset + 32);
    const local = bytes.readUInt32LE(offset + 42);
    const name = bytes.toString('utf8', offset + 46, offset + 46 + nameLength);
    expect(bytes.readUInt32LE(local)).toBe(0x04034b50);
    const start = local + 30 + bytes.readUInt16LE(local + 26) + bytes.readUInt16LE(local + 28);
    const stored = bytes.subarray(start, start + compressedSize);
    const data = method === 8 ? inflateRawSync(stored, { maxOutputLength: 64 * 1024 * 1024 }) : stored;
    expect(data.length).toBe(size);
    expect(crc32(data)).toBe(checksum);
    entries.push({ name, data });
    offset += 46 + nameLength + extraLength + commentLength;
  }
  return entries;
}

function entry(bytes: Buffer, name: string): string {
  const found = unzip(bytes).find((candidate) => candidate.name === name);
  if (!found) throw new Error(`No entry ${name}`);
  return found.data.toString('utf8');
}

function unescapeXml(text: string): string {
  return text.replace(/&#13;/g, '\r').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&amp;/g, '&');
}

/** Cell text by reference (`A1`), resolving inline and shared strings; numeric cells give their `<v>`. */
function cells(bytes: Buffer, sheet = 'xl/worksheets/sheet1.xml'): Record<string, string> {
  const xml = entry(bytes, sheet);
  const shared = unzip(bytes).some(({ name }) => name === 'xl/sharedStrings.xml')
    ? [...entry(bytes, 'xl/sharedStrings.xml').matchAll(/<si><t[^>]*>([\s\S]*?)<\/t><\/si>/g)].map((m) => unescapeXml(m[1]))
    : [];
  const result: Record<string, string> = {};
  for (const [, reference, attributes, body] of xml.matchAll(/<c r="([A-Z]+\d+)"([^>]*)>([\s\S]*?)<\/c>/g)) {
    const inline = /<t[^>]*>([\s\S]*?)<\/t>/.exec(body);
    const value = /<v>([\s\S]*?)<\/v>/.exec(body)?.[1] ?? '';
    if (inline) result[reference] = unescapeXml(inline[1]);
    else if (attributes.includes('t="s"')) result[reference] = shared[Number(value)];
    else result[reference] = value;
  }
  return result;
}

const workbookParts = [
  '[Content_Types].xml', '_rels/.rels', 'xl/workbook.xml', 'xl/_rels/workbook.xml.rels', 'xl/worksheets/sheet1.xml',
];
const tricky = row({ kind: 'MEDICINE', name: 'Synthetic, "quoted" & <tagged>', description: 'Line one\r\nline two',
  version: '3', category: 'Synthetic category' });

describe('catalog import CSV builder', () => {
  it('writes the 15 template columns in order and fills missing cells with blanks', () => {
    expect(importHeader).toHaveLength(15);
    expect(csv([row({ name: 'Plain' })]).toString('utf8'))
      .toBe(`${importHeader.join(',')}\r\n,,,Plain,,,,,,,,,,,\r\n`);
  });

  it('quotes commas, quotes and line breaks as RFC 4180 does', () => {
    const text = csv([tricky]).toString('utf8');
    expect(text).toContain(',"Synthetic, ""quoted"" & <tagged>",');
    expect(text).toContain(',"Line one\r\nline two",');
  });

  it('writes a BOM, another line end and a custom header whose names map without case', () => {
    const bytes = csv([row({ name: 'Mixed' })], { bom: true, lineEnd: '\n', header: ['NAME', 'kind', 'effectivePrice'] });
    expect([...bytes.subarray(0, 3)]).toEqual([0xef, 0xbb, 0xbf]);
    expect(bytes.subarray(3).toString('utf8')).toBe('NAME,kind,effectivePrice\nMixed,,\n');
  });

  it('builds rows in bulk and a CSV of at least the requested size', () => {
    expect(manyRows(3, (index) => ({ name: `Row ${index}` })).map(({ name }) => name)).toEqual(['Row 0', 'Row 1', 'Row 2']);
    const big = bigCsv(100_000);
    expect(big.length).toBeGreaterThanOrEqual(100_000);
    expect(big.toString('utf8').startsWith(importHeader.join(','))).toBe(true);
  });
});

describe('catalog import XLSX builder', () => {
  it('writes a zip with the five workbook parts whose cell text round-trips', () => {
    const bytes = xlsx([tricky]);
    expect(bytes.subarray(0, 4).toString('latin1')).toBe('PK\x03\x04');
    expect(unzip(bytes).map(({ name }) => name)).toEqual(workbookParts);
    const sheet = cells(bytes);
    importHeader.forEach((name, index) => expect(sheet[`${columnLetter(index)}1`]).toBe(name));
    expect(sheet.D2).toBe(tricky.name);
    expect(sheet.K2).toBe('Line one\r\nline two');
    expect(sheet.B2).toBe('3');
    expect(sheet.A2).toBeUndefined();
    expect(entry(bytes, 'xl/worksheets/sheet1.xml')).toContain('t="inlineStr"');
    // An XML reader turns a literal CRLF into LF, so the carriage return is written as a character reference.
    expect(entry(bytes, 'xl/worksheets/sheet1.xml')).toContain('Line one&#13;\nline two');
  });

  it('writes shared strings, a second sheet and numeric cells when asked', () => {
    const bytes = xlsx([tricky], { sharedStrings: true, secondSheet: [row({ name: 'Second sheet' })], numericCells: ['version'] });
    expect(unzip(bytes).map(({ name }) => name)).toEqual([...workbookParts, 'xl/worksheets/sheet2.xml', 'xl/sharedStrings.xml']);
    expect(entry(bytes, '[Content_Types].xml')).toContain('/xl/sharedStrings.xml');
    expect(entry(bytes, 'xl/_rels/workbook.xml.rels')).toContain('Target="sharedStrings.xml"');
    expect(entry(bytes, 'xl/workbook.xml')).toMatch(/sheetId="1"[\s\S]*sheetId="2"/);
    const sheet1 = entry(bytes, 'xl/worksheets/sheet1.xml');
    expect(sheet1).not.toContain('inlineStr');
    expect(sheet1).toContain('<c r="B2"><v>3</v></c>');
    expect(cells(bytes).D2).toBe(tricky.name);
    expect(cells(bytes, 'xl/worksheets/sheet2.xml').D2).toBe('Second sheet');
  });

  it('writes a formula cell with its cached value and hidden columns', () => {
    const bytes = xlsx([row({ name: 'Formula', sellingPrice: '9.00' })],
      { formula: { row: 2, column: 'sellingPrice', expression: '=0.5*2', cached: '1' }, hiddenColumns: ['sellingPrice', 'mrp'] });
    const sheet = entry(bytes, 'xl/worksheets/sheet1.xml');
    expect(sheet).toContain('<c r="N2"><f>0.5*2</f><v>1</v></c>');
    expect(sheet).toContain('<cols><col min="14" max="14" width="0" hidden="1"/><col min="15" max="15" width="0" hidden="1"/></cols>');
    expect(sheet).not.toContain('9.00');
  });

  it('maps cells by the header used', () => {
    const bytes = xlsx([row({ name: 'Shuffled', kind: 'EQUIPMENT' })], { header: ['kind', 'Name'] });
    expect(cells(bytes)).toEqual({ A1: 'kind', B1: 'Name', A2: 'EQUIPMENT', B2: 'Shuffled' });
  });
});

describe('catalog import hazard builders', () => {
  it('marks a macro workbook by content type and VBA project', () => {
    const bytes = macroWorkbook();
    expect(unzip(bytes).map(({ name }) => name)).toContain('xl/vbaProject.bin');
    expect(entry(bytes, '[Content_Types].xml')).toContain('application/vnd.ms-excel.sheet.macroEnabled.main+xml');
  });

  it('builds a zip bomb entry that inflates to at least 40 MiB', () => {
    const bytes = zipBomb();
    expect(bytes.length).toBeLessThan(1024 * 1024);
    const sizes = unzip(bytes).map(({ data }) => data.length);
    expect(Math.max(...sizes)).toBeGreaterThanOrEqual(40 * 1024 * 1024);
  });

  it('builds exactly the requested number of entries and a duplicate entry name', () => {
    expect(unzip(manyEntries(300))).toHaveLength(300);
    const names = unzip(duplicateEntry()).map(({ name }) => name);
    expect(names.filter((name) => name === 'xl/worksheets/sheet1.xml')).toHaveLength(2);
  });

  it('declares an entity in a DOCTYPE and uses it in a cell', () => {
    const sheet = entry(doctypeWorkbook(), 'xl/worksheets/sheet1.xml');
    expect(sheet).toMatch(/<!DOCTYPE worksheet \[<!ENTITY marker "[^"]+">\]>/);
    expect(sheet).toContain('&marker;');
  });

  it('builds a legacy XLS signature and real PNG bytes', () => {
    const legacy = legacyXls();
    expect(legacy).toHaveLength(512);
    expect([...legacy.subarray(0, 8)]).toEqual([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]);
    expect([...notSpreadsheet().subarray(0, 8)]).toEqual([137, 80, 78, 71, 13, 10, 26, 10]);
  });
});
