import { deflateRawSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import type { Product, ProductSummary } from './browser/catalogSupport';
import {
  cellOf, DERIVED_HEADERS, derivedOf, expectedDerived, expectedRow, HEADERS, parseCsv, parseXlsx, STORED_HEADERS,
  TEXT_HEADERS,
} from './browser/catalogExportSupport';

const bom = Buffer.from([0xef, 0xbb, 0xbf]);

function csv(text: string): Buffer {
  return Buffer.concat([bom, Buffer.from(text, 'utf8')]);
}

/** A minimal ZIP archive: `deflate` entries are compressed with raw deflate, the others stored. */
function zip(files: { name: string; text: string; deflate: boolean }[]): Buffer {
  const locals: Buffer[] = [];
  const centrals: Buffer[] = [];
  let offset = 0;
  for (const file of files) {
    const raw = Buffer.from(file.text, 'utf8');
    const data = file.deflate ? deflateRawSync(raw) : raw;
    const name = Buffer.from(file.name, 'utf8');
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(file.deflate ? 8 : 0, 8);
    local.writeUInt32LE(data.length, 18);
    local.writeUInt32LE(raw.length, 22);
    local.writeUInt16LE(name.length, 26);
    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(20, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt16LE(file.deflate ? 8 : 0, 10);
    central.writeUInt32LE(data.length, 20);
    central.writeUInt32LE(raw.length, 24);
    central.writeUInt16LE(name.length, 28);
    central.writeUInt32LE(offset, 42);
    locals.push(local, name, data);
    centrals.push(central, name);
    offset += local.length + name.length + data.length;
  }
  const directory = Buffer.concat(centrals);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(files.length, 8);
  end.writeUInt16LE(files.length, 10);
  end.writeUInt32LE(directory.length, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, directory, end]);
}

describe('Ticket 22 CSV reader', () => {
  it('P-1 reads the BOM, quoted commas, doubled quotes, CRLF inside a cell, empty cells and Bengali text', () => {
    const rows = parseCsv(csv('id,name,description,brand\r\n'
      + '1,"Napa, 500","He said ""x"", then\r\nleft",নাপা\r\n'
      + '2,,"",\r\n'));
    expect(rows).toEqual([
      ['id', 'name', 'description', 'brand'],
      ['1', 'Napa, 500', 'He said "x", then\r\nleft', 'নাপা'],
      ['2', '', '', ''],
    ]);
    expect(parseCsv(csv('a,b\r\n1,2'))).toEqual([['a', 'b'], ['1', '2']]);
  });

  it('P-2 refuses a missing BOM, an unterminated quote and a short record', () => {
    expect(() => parseCsv(Buffer.from('a,b\r\n1,2\r\n', 'utf8'))).toThrow(/BOM/);
    expect(() => parseCsv(csv('a,b\r\n1,"open\r\n'))).toThrow(/unterminated/);
    expect(() => parseCsv(csv('a,b\r\n1\r\n'))).toThrow(/has 1 cells/);
    expect(() => parseCsv(csv('a,b\n1,2\n'))).toThrow(/CRLF/);
    expect(() => parseCsv(csv('a,b\r\n"1"x,2\r\n'))).toThrow(/closing quote/);
  });
});

describe('Ticket 22 XLSX reader', () => {
  it('P-3 reads the sheet name, an inline string, a shared string, the cell types and the formula count', () => {
    const bytes = zip([
      { name: '[Content_Types].xml', text: '<?xml version="1.0"?><Types/>', deflate: false },
      {
        name: 'xl/workbook.xml', deflate: true,
        text: '<?xml version="1.0"?><workbook xmlns:r="r"><sheets>'
          + '<sheet name="Products &amp; more" sheetId="1" r:id="rId1"/></sheets></workbook>',
      },
      {
        name: 'xl/_rels/workbook.xml.rels', deflate: false,
        text: '<?xml version="1.0"?><Relationships><Relationship Id="rId1" Type="ws" Target="worksheets/sheet1.xml"/>'
          + '</Relationships>',
      },
      {
        name: 'xl/sharedStrings.xml', deflate: true,
        text: '<?xml version="1.0"?><sst count="1"><si><t xml:space="preserve">নাপা &lt;b&gt;_x0041_</t></si></sst>',
      },
      {
        name: 'xl/worksheets/sheet1.xml', deflate: true,
        text: '<?xml version="1.0"?><worksheet><sheetData>'
          + '<row r="1"><c r="A1" t="inlineStr"><is><t>=1+1</t></is></c><c r="B1" t="s"><v>0</v></c>'
          + '<c r="D1"><f>SUM(1,2)</f><v>3</v></c></row>'
          + '</sheetData></worksheet>',
      },
    ]);
    const parsed = parseXlsx(bytes);
    expect(parsed.sheetName).toBe('Products & more');
    expect(parsed.rows).toEqual([['=1+1', 'নাপা <b>_x0041_', '', '3']]);
    expect([...parsed.cellTypes].sort()).toEqual(['inlineStr', 'n', 's']);
    expect(parsed.formulaCount).toBe(1);
  });
});

describe('Ticket 22 expected row', () => {
  const product = {
    id: '00000000-0000-4000-8000-000000000022', kind: 'MEDICINE', name: '=1+1', brandName: '+A', genericName: "'D",
    dosageForm: 'Tablet 500 mg', manufacturer: '@B', categoryName: '＝Pain', saleUnit: '-C',
    description: '\tTab first', requireValidation: true, active: false, sellingPrice: '-11.50', mrp: null, version: 7,
  } as unknown as Product;

  it('P-4 guards exactly the trigger characters in text columns and never the typed columns', () => {
    expect(expectedRow(product, 'csv')).toEqual([
      '00000000-0000-4000-8000-000000000022', '7', 'MEDICINE', "'=1+1", "'+A", "''D", 'Tablet 500 mg', "'@B",
      "'＝Pain", "'-C", "'\tTab first", 'true', 'false', '-11.50', '', '', '', '', '', '',
    ]);
    expect(expectedRow(product, 'xlsx')).toEqual([
      '00000000-0000-4000-8000-000000000022', '7', 'MEDICINE', '=1+1', '+A', "'D", 'Tablet 500 mg', '@B', '＝Pain',
      '-C', '\tTab first', 'true', 'false', '-11.50', '', '', '', '', '', '',
    ]);
    for (const [start, guarded] of [
      ['=', true], ['+', true], ['-', true], ['@', true], ['\t', true], ['\r', true], ['\n', true],
      ['＝', true], ['＋', true], ['－', true], ['＠', true], ["'", true],
      ['a', false], [' ', false], ['1', false], ['ন', false],
    ] as const) {
      const name = `${start}x`;
      expect(expectedRow({ ...product, name } as Product, 'csv')[HEADERS.indexOf('name')], JSON.stringify(start)).toBe(guarded ? `'${name}` : name);
    }
    expect(expectedRow({ ...product, brandName: null } as Product, 'csv')[HEADERS.indexOf('brandName')]).toBe('');
    expect(TEXT_HEADERS.map((header) => HEADERS.indexOf(header))).toEqual([3, 4, 5, 6, 7, 8, 9, 10]);
  });

  it('P-7 never guards a derived cell, even one that starts with a trigger character; text columns stay guarded', () => {
    const hostile = {
      ...product, effectivePrice: '-1.00',
      appliedDiscount: { id: 'x', targetType: '=PRODUCT', targetName: 'y', kind: '+FLAT', value: '@5.00', saving: '-1.00' },
    } as unknown as Product;
    const row = expectedRow(hostile, 'csv');
    expect(row).toHaveLength(20);
    expect(derivedOf(row)).toEqual(['-1.00', '=PRODUCT', '+FLAT', '@5.00', '-1.00']);
    expect(derivedOf(row)).toEqual(derivedOf(expectedRow(hostile, 'xlsx')));
    expect(cellOf(HEADERS, row, 'name')).toBe("'=1+1");
    expect(cellOf(HEADERS, row, 'derived.discountKind')).toBe('+FLAT');
    expect(() => cellOf(STORED_HEADERS, row, 'derived.effectivePrice')).toThrow('The header has no derived.effectivePrice column');
  });
});

describe('Ticket 22.01 derived columns', () => {
  it('P-5 HEADERS is the 15 stored names then the 5 derived names, without duplicates', () => {
    expect(STORED_HEADERS).toEqual([
      'id', 'version', 'kind', 'name', 'brandName', 'genericName', 'dosageForm', 'manufacturer', 'category', 'saleUnit',
      'description', 'requireValidation', 'active', 'sellingPrice', 'mrp',
    ]);
    expect(DERIVED_HEADERS).toEqual([
      'derived.effectivePrice', 'derived.discountTargetType', 'derived.discountKind', 'derived.discountValue',
      'derived.discountSaving',
    ]);
    expect(HEADERS).toEqual([...STORED_HEADERS, ...DERIVED_HEADERS]);
    expect(HEADERS).toHaveLength(20);
    expect(new Set(HEADERS).size).toBe(20);
  });

  it('P-6 expectedDerived gives the list strings, empty cells for absent values and never "null"', () => {
    const summary = (effectivePrice: string | null, appliedDiscount: ProductSummary['appliedDiscount']) =>
      ({ effectivePrice, appliedDiscount }) as ProductSummary;
    const cases: [ProductSummary, string[]][] = [
      [summary(null, null), ['', '', '', '', '']],
      [summary('80.00', null), ['80.00', '', '', '', '']],
      [summary('90.00', { id: 'd1', targetType: 'PRODUCT', targetName: 'A', kind: 'PERCENTAGE', value: '10', saving: '10.00' }),
        ['90.00', 'PRODUCT', 'PERCENTAGE', '10', '10.00']],
      [summary('45.00', { id: 'd2', targetType: 'CATEGORY', targetName: 'P', kind: 'FLAT', value: '5.00', saving: '5.00' }),
        ['45.00', 'CATEGORY', 'FLAT', '5.00', '5.00']],
    ];
    for (const [item, expected] of cases) {
      const derived = expectedDerived(item);
      expect(derived).toEqual(expected);
      for (const cell of derived) expect(['null', 'undefined']).not.toContain(cell);
    }
  });
});
