import { once } from 'node:events';
import { createServer, type IncomingHttpHeaders, type Server } from 'node:http';
import { crc32, deflateRawSync, inflateRawSync, inflateSync } from 'node:zlib';
import type { APIRequestContext, APIResponse } from '@playwright/test';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  adapterRequestId, classifyApiPath, expectNoCatalogLeak, expectSiteLog, isPrivateCacheControl, parseCv, startCatalogAdapter,
  summarize, versionPath, type CatalogAdapter,
} from './browser/catalogCacheSupport';
import { parseCsv, parseXlsx } from './browser/catalogExportSupport';
import {
  csv, doctypeWorkbook, duplicateEntry, legacyXls, macroWorkbook, manyEntries, notSpreadsheet, row, xlsx, zipBomb,
} from './browser/catalogImportFixtures';
import type { ApiActor } from './browser/catalogSupport';
import { msUntilAwayFromDhakaMidnight } from './browser/dhakaMidnight';
import {
  assertAwayFromDhakaMidnight, dhakaToday, dhakaTomorrow, discountApi, expectAppliedDiscountShape, expectDiscountError,
  expectDiscountJson, expectDiscountShape, getDiscountProduct, publicPrice, type AppliedDiscount, type Discount,
} from './browser/discountSupport';
import { inOffersOrder, savingCompare } from './browser/homeOffersSupport';
import {
  corruptPixelsJpeg, corruptPixelsPng, invalidUploads, jpegWithExif, maxImageBytes, outputOversizedPng,
  oversizedDimensionsPng, oversizedPng, pngSignature, pngWithMetadata, textAsPng, validGif, validJpeg, validPng, validWebp,
} from './browser/imageFixtures';
import { typo, word } from './browser/searchSupport';
import {
  completeLogLines, copyPattern, expectPublicCard, expectPublicCategoryPage, expectPublicJson, expectPublicNotFound,
  expectPublicPrice, expectPublicProduct, hasStatusLog, malformedIds, normalizedMain, orderedNames, paisa, publicDetailsKeys,
  publicOrder, publicProductKeys, showsMrp, type PublicCard, type PublicPriceView, type PublicProduct,
} from './browser/storefrontSupport';

// Unit tests of the catalog browser helpers: a lenient reader, oracle or recorder, or a fixture that is wrong for another
// reason than its own, would let a defect pass the specs. Each helper has its own top-level describe, so it can be
// deleted together with the helper.

describe('catalogCacheSupport', () => {
  const uuid = '0f1e2d3c-4b5a-4687-9a0b-1c2d3e4f5a6b';
  const generation = '7c0e6a52-3f0b-4d55-9a51-1b2f0c3d4e5f';

  describe('isPrivateCacheControl', () => {
    it('accepts private answers and refuses shareable, null and empty values', () => {
      expect(isPrivateCacheControl('no-store')).toBe(true);
      expect(isPrivateCacheControl('private, no-cache, no-store, max-age=0, must-revalidate')).toBe(true);
      expect(isPrivateCacheControl('NO-STORE')).toBe(true);
      expect(isPrivateCacheControl('public, max-age=60')).toBe(false);
      expect(isPrivateCacheControl('no-store, public')).toBe(false);
      expect(isPrivateCacheControl('private, s-maxage=10')).toBe(false);
      expect(isPrivateCacheControl('no-store, immutable')).toBe(false);
      expect(isPrivateCacheControl('no-cache')).toBe(false);
      expect(isPrivateCacheControl(null)).toBe(false);
      expect(isPrivateCacheControl('')).toBe(false);
    });
  });

  describe('classifyApiPath', () => {
    it('names each kind and treats an upper-case id as other', () => {
      expect(classifyApiPath(versionPath)).toBe('version');
      expect(classifyApiPath('/api/categories')).toBe('categories');
      expect(classifyApiPath(`/api/categories/${uuid}/products`)).toBe('categoryPage');
      expect(classifyApiPath(`/api/products/${uuid}`)).toBe('product');
      expect(classifyApiPath('/api/discounted-products')).toBe('offers');
      expect(classifyApiPath('/api/most-sold-products')).toBe('mostSold');
      expect(classifyApiPath('/api/most-sold-products/x')).toBe('other');
      expect(classifyApiPath('/api/staff/most-sold')).toBe('other');
      expect(classifyApiPath(`/api/products/${uuid}/price`)).toBe('price');
      expect(classifyApiPath('/api/products/search')).toBe('search');
      expect(classifyApiPath(`/api/public/product-images/${uuid}.png`)).toBe('image');
      expect(classifyApiPath('/api/user/me')).toBe('other');
      expect(classifyApiPath(`/api/products/${uuid.toUpperCase()}`)).toBe('other');
    });
  });

  describe('parseCv', () => {
    it('reads a valid key and returns null for a missing, two-part, too long or padded one', () => {
      expect(parseCv(`?page=0&cv=${generation}.42.2026-12-04`))
        .toEqual({ generation, version: '42', businessDate: '2026-12-04' });
      expect(parseCv('?page=0')).toBeNull();
      expect(parseCv('?cv=42.2026-12-04')).toBeNull();
      expect(parseCv(`?cv=${generation}.${'1'.repeat(20)}.2026-12-04`)).toBeNull();
      expect(parseCv(`?cv=${generation}.42.2026-12-04x`)).toBeNull();
    });
  });

  describe('summarize', () => {
    it('reports lower medians and the max, and throws on no samples', () => {
      expect(summarize([7])).toEqual({ p50: 7, max: 7, n: 1 });
      expect(summarize([3, 1, 2])).toEqual({ p50: 2, max: 3, n: 3 });
      expect(summarize([40, 10, 30, 20])).toEqual({ p50: 20, max: 40, n: 4 });
      expect(() => summarize([])).toThrow();
    });
  });

  it('expectNoCatalogLeak refuses one wrong value per check', () => {
    const forbidden = { ids: [uuid], names: ['Synthetic Name'] };
    // Only the message is held to the word "catalog"; a logger name may carry it.
    expect(() => expectNoCatalogLeak([{ message: 'request served', logger: 'CatalogCache' }, 'ready'], forbidden, 'accepted'))
      .not.toThrow();
    for (const [what, entries] of [
      ['no log entry at all', []],
      ['an id', [{ message: 'served', productId: uuid }]],
      ['a name', ['served Synthetic Name']],
      ['a cache key', ['served ?cv=1']],
      ['an API path', [{ message: 'served', path: '/api/products' }]],
      ['a token', ['Authorization: Bearer x']],
      ['catalog text in a message', [{ message: 'Catalog read' }]],
      ['catalog text in a plain line', ['catalog read']],
    ] as const) {
      expect(() => expectNoCatalogLeak([...entries], forbidden, what), what).toThrow();
    }
  });

  it('expectSiteLog refuses one wrong value per check', () => {
    const warn = 'catalog version unavailable; serving uncached';
    expect(() => expectSiteLog(`ready\r\n  ${warn}  \nFailed to set fetch cache`, 1, 'accepted')).not.toThrow();
    for (const [what, output, warnings] of [
      ['a warning where none is due', warn, 0],
      ['a missing warning', 'ready', 1],
      ['two warnings', `${warn}\n${warn}`, 1],
      ['text appended to the warning', `${warn}: http://127.0.0.1/x`, 1],
    ] as const) {
      expect(() => expectSiteLog(output, warnings, what), what).toThrow();
    }
  });

  describe('startCatalogAdapter', () => {
    type Received = { method: string; url: string; headers: IncomingHttpHeaders };
    let stub: Server;
    let received: Received[];
    let adapter: CatalogAdapter | undefined;
    const productPath = `/api/products/${uuid}`;
    const versionBody = { generation, version: '42', businessDate: '2026-12-04' };

    beforeEach(async () => {
      received = [];
      stub = createServer((request, response) => {
        received.push({ method: request.method ?? '', url: request.url ?? '', headers: request.headers });
        const body = request.url?.startsWith(versionPath) ? versionBody : { id: uuid };
        response.writeHead(200, { 'Content-Type': 'application/json', 'X-Request-ID': 'upstream-id',
          'Cache-Control': 'no-store', 'X-Other': 'dropped' });
        response.end(JSON.stringify(body));
      });
      stub.listen(0, '127.0.0.1');
      await once(stub, 'listening');
      const address = stub.address();
      if (!address || typeof address === 'string') throw new Error('no stub port');
      adapter = await startCatalogAdapter({ upstream: `http://127.0.0.1:${address.port}`, slowMs: 500 });
    });

    afterEach(async () => {
      await adapter?.close();
      adapter = undefined;
      stub.closeAllConnections();
      await new Promise<void>((resolve) => stub.close(() => resolve()));
    });

    const call = (path: string, init: RequestInit = {}) => fetch(adapter!.origin + path, init);

    it('forwards a GET with only Accept, returns three headers and records header presence only', async () => {
      const response = await call(`${productPath}?cv=${generation}.42.2026-12-04`, {
        headers: { Accept: 'application/json', Authorization: 'Bearer secret', Cookie: 'a=b' },
      });
      expect(response.status).toBe(200);
      expect(await response.json()).toEqual({ id: uuid });
      expect(response.headers.get('x-request-id')).toBe('upstream-id');
      expect(response.headers.get('cache-control')).toBe('no-store');
      expect(response.headers.get('content-type')).toContain('application/json');
      expect(response.headers.get('x-other')).toBeNull();
      expect(received[0]).toMatchObject({ method: 'GET', url: `${productPath}?cv=${generation}.42.2026-12-04` });
      expect(received[0].headers.accept).toBe('application/json');
      expect(received[0].headers.authorization).toBeUndefined();
      expect(received[0].headers.cookie).toBeUndefined();
      expect(adapter!.seen()).toEqual([{ method: 'GET', kind: 'product', path: productPath, authorization: true,
        cookie: true, cvPresent: true, cv: { generation, version: '42', businessDate: '2026-12-04' } }]);
      expect(JSON.stringify(adapter!.seen())).not.toContain('secret');
      expect(adapter!.reads('product')).toBe(1);
      adapter!.reset();
      expect(adapter!.seen()).toEqual([]);
      // A malformed cv is recorded as present but unparsed.
      expect((await call(`${productPath}?cv=evil`)).status).toBe(200);
      expect(adapter!.seen()[0]).toMatchObject({ kind: 'product', cv: null, cvPresent: true });
    });

    it('each version mode fails in its own way', async () => {
      adapter!.mode('version-500');
      const failed = await call(versionPath);
      expect(failed.status).toBe(500);
      expect(failed.headers.get('x-request-id')).toBe(adapterRequestId);
      expect(await failed.json()).toEqual({ code: 'INTERNAL_ERROR', message: 'x', requestId: adapterRequestId });
      expect((await call(productPath)).status, 'other paths pass').toBe(200);
      expect(adapter!.reads('version')).toBe(1);

      received.length = 0;
      adapter!.mode('version-malformed');
      const malformed = await call(versionPath);
      expect(malformed.status).toBe(200);
      expect(await malformed.json()).toEqual({ version: 'x' });
      expect(received).toHaveLength(0);

      adapter!.mode('version-down');
      await expect(call(versionPath)).rejects.toThrow();
      expect((await call(productPath)).status).toBe(200);

      // Wide margins (1 000 ms delay vs a 600 ms bound) so a loaded Windows host does not flake.
      adapter!.versionDelay(1_000);
      adapter!.mode('version-slow');
      let started = performance.now();
      expect((await call(versionPath)).status).toBe(200);
      expect(performance.now() - started).toBeGreaterThanOrEqual(990);
      started = performance.now();
      expect((await call(productPath)).status).toBe(200);
      expect(performance.now() - started, 'only the version answer is delayed').toBeLessThan(600);
    });
  });
});

describe('catalogExportSupport', () => {
  const bom = Buffer.from([0xef, 0xbb, 0xbf]);

  function withBom(text: string): Buffer {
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
      const rows = parseCsv(withBom('id,name,description,brand\r\n'
        + '1,"Napa, 500","He said ""x"", then\r\nleft",নাপা\r\n'
        + '2,,"",\r\n'));
      expect(rows).toEqual([
        ['id', 'name', 'description', 'brand'],
        ['1', 'Napa, 500', 'He said "x", then\r\nleft', 'নাপা'],
        ['2', '', '', ''],
      ]);
      expect(parseCsv(withBom('a,b\r\n1,2'))).toEqual([['a', 'b'], ['1', '2']]);
    });

    it('P-2 refuses a missing BOM, an unterminated quote and a short record', () => {
      expect(() => parseCsv(Buffer.from('a,b\r\n1,2\r\n', 'utf8'))).toThrow(/BOM/);
      expect(() => parseCsv(withBom('a,b\r\n1,"open\r\n'))).toThrow(/unterminated/);
      expect(() => parseCsv(withBom('a,b\r\n1\r\n'))).toThrow(/has 1 cells/);
      expect(() => parseCsv(withBom('a,b\n1,2\n'))).toThrow(/CRLF/);
      expect(() => parseCsv(withBom('a,b\r\n"1"x,2\r\n'))).toThrow(/closing quote/);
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
});

describe('catalogImportFixtures', () => {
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
    return text.replace(/&#13;/g, '\r').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"')
      .replace(/&amp;/g, '&');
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

  it('each workbook and CSV option really changes the file', () => {
    const text = csv([row({ name: 'Mixed' })], { bom: true, lineEnd: '\n', header: ['NAME', 'kind', 'effectivePrice'] });
    expect([...text.subarray(0, 3)]).toEqual([0xef, 0xbb, 0xbf]);
    expect(text.subarray(3).toString('utf8')).toBe('NAME,kind,effectivePrice\nMixed,,\n');

    const workbookParts = [
      '[Content_Types].xml', '_rels/.rels', 'xl/workbook.xml', 'xl/_rels/workbook.xml.rels', 'xl/worksheets/sheet1.xml',
    ];
    const tricky = row({ kind: 'MEDICINE', name: 'Synthetic, "quoted" & <tagged>', description: 'Line one\r\nline two',
      version: '3', category: 'Synthetic category' });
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

    const formula = entry(xlsx([row({ name: 'Formula', sellingPrice: '9.00' })],
      { formula: { row: 2, column: 'sellingPrice', expression: '=0.5*2', cached: '1' }, hiddenColumns: ['sellingPrice', 'mrp'] }),
    'xl/worksheets/sheet1.xml');
    expect(formula).toContain('<c r="N2"><f>0.5*2</f><v>1</v></c>');
    expect(formula)
      .toContain('<cols><col min="14" max="14" width="0" hidden="1"/><col min="15" max="15" width="0" hidden="1"/></cols>');
    expect(formula).not.toContain('9.00');
  });

  describe('catalog import hazard builders', () => {
    /** Which of the refusal reasons an archive carries. */
    function hazards(bytes: Buffer) {
      const parts = unzip(bytes);
      const names = parts.map(({ name }) => name);
      return {
        macro: names.includes('xl/vbaProject.bin'), duplicate: new Set(names).size !== names.length,
        doctype: parts.some(({ data }) => data.includes('<!DOCTYPE')),
        bomb: parts.some(({ data }) => data.length >= 40 * 1024 * 1024),
      };
    }
    const none = { macro: false, duplicate: false, doctype: false, bomb: false };

    it('hazard workbooks are readable archives that carry only their own hazard', () => {
      const macro = macroWorkbook();
      expect(hazards(macro)).toEqual({ ...none, macro: true });
      expect(entry(macro, '[Content_Types].xml')).toContain('application/vnd.ms-excel.sheet.macroEnabled.main+xml');

      const bomb = zipBomb();
      expect(bomb.length).toBeLessThan(1024 * 1024);
      expect(hazards(bomb)).toEqual({ ...none, bomb: true });

      expect(unzip(manyEntries(300))).toHaveLength(300);
      expect(hazards(manyEntries(300))).toEqual(none);
      const duplicate = duplicateEntry();
      expect(unzip(duplicate).filter(({ name }) => name === 'xl/worksheets/sheet1.xml')).toHaveLength(2);
      expect(hazards(duplicate)).toEqual({ ...none, duplicate: true });

      const doctype = doctypeWorkbook();
      expect(hazards(doctype)).toEqual({ ...none, doctype: true });
      const sheet = entry(doctype, 'xl/worksheets/sheet1.xml');
      expect(sheet).toMatch(/<!DOCTYPE worksheet \[<!ENTITY marker "[^"]+">\]>/);
      expect(sheet).toContain('&marker;');

      const legacy = legacyXls();
      expect(legacy).toHaveLength(512);
      expect([...legacy.subarray(0, 8)]).toEqual([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]);
      expect([...notSpreadsheet().subarray(0, 8)]).toEqual([137, 80, 78, 71, 13, 10, 26, 10]);
    });
  });
});

describe('discountSupport', () => {
  const productId = '00000000-0000-4000-8000-000000000016';
  const view: Discount = {
    id: '00000000-0000-4000-8000-000000000017', targetType: 'PRODUCT', targetId: productId,
    targetName: 'Synthetic thermometer', productCount: null, kind: 'PERCENTAGE', value: '10',
    startsOn: '2030-01-15', endsOn: null, status: 'ACTIVE', version: 0,
    updatedAt: '2030-01-15T01:00:00Z', updatedByUsername: 'discount.admin',
  };

  function reply(body: unknown, status = 200, headers: Record<string, string> = {}): APIResponse {
    return {
      status: () => status,
      headers: () => ({ 'cache-control': 'no-store', 'content-type': 'application/json', 'x-request-id': 'fixture-16', ...headers }),
      json: async () => body,
    } as unknown as APIResponse;
  }

  describe('Ticket 16 test date fixtures', () => {
    it.each([
      ['2026-10-09T17:59:59Z', '2026-10-09', '2026-10-10'],
      ['2026-10-09T18:00:00Z', '2026-10-10', '2026-10-11'],
    ])('uses Dhaka dates at %s', (instant, today, tomorrow) => {
      const now = new Date(instant);
      expect(dhakaToday(now)).toBe(today);
      expect(dhakaTomorrow(now)).toBe(tomorrow);
    });

    it.each([
      ['17:55:00.000', 10 * 60_000 + 1000], ['18:05:00.000', 1000], ['17:54:59.999', 0], ['18:05:00.001', 0],
    ])('waits from %s UTC until a second past the guard window', (time, wait) => {
      const now = new Date(`2026-10-09T${time}Z`);
      expect(msUntilAwayFromDhakaMidnight(now)).toBe(wait);
      if (wait > 0) {
        expect(msUntilAwayFromDhakaMidnight(new Date(now.getTime() + wait)), 'the wait ends outside the window').toBe(0);
        expect(() => assertAwayFromDhakaMidnight(now)).toThrow(/17:55–18:05 UTC/);
      }
    });
  });

  describe('Ticket 16 test wire helpers', () => {
    it('expectDiscountShape refuses one wrong value per check', () => {
      expect(() => expectDiscountShape(view)).not.toThrow();
      // Thirty-six characters with wrong group lengths.
      const malformed = '000000000-000-4000-8000-000000000017';
      expect(malformed).toHaveLength(36);
      for (const [what, change] of [
        ['an extra key', { diagnostic: 'private' }],
        ['a malformed id', { id: malformed }],
        ['a malformed targetId', { targetId: malformed }],
        ['an unknown targetType', { targetType: 'ORDER', productCount: 0 }],
        ['an unknown kind', { kind: 'COUPON', value: '10.00' }],
        ['a percentage with a fraction', { value: '10.00' }],
        ['a zero flat value', { kind: 'FLAT', value: '0.00' }],
        ['a flat value that is too long', { kind: 'FLAT', value: '10000000.00' }],
        ['a flat value with a leading zero', { kind: 'FLAT', value: '020.00' }],
        ['an unknown status', { status: 'PAUSED' }],
        ['a start date that does not exist', { startsOn: '2031-02-29' }],
        ['an end date that does not exist', { endsOn: '2030-02-30' }],
        ['a negative version', { version: -1 }],
        ['an instant on a day that does not exist', { updatedAt: '2030-02-30T01:00:00Z' }],
        ['hour 24', { updatedAt: '2030-01-15T24:00:00Z' }],
        ['an instant without a time', { updatedAt: '2030-01-15TgarbageZ' }],
        ['an updatedByUsername that is not text', { updatedByUsername: false }],
        ['an empty targetName', { targetName: '' }],
        ['a productCount on a Product discount', { productCount: 0 }],
        ['a Category discount without a productCount', { targetType: 'CATEGORY', productCount: null }],
      ] as const) {
        expect(() => expectDiscountShape({ ...view, ...change } as unknown as Discount), what).toThrow();
      }
    });

    it('bounds applied staff discount keys and rejects invalid nullable projections', () => {
      const applied: AppliedDiscount = { id: view.id, targetType: 'PRODUCT', targetName: view.targetName,
        kind: 'PERCENTAGE', value: '10', saving: '15.00' };
      expect(() => expectAppliedDiscountShape(null)).not.toThrow();
      expect(() => expectAppliedDiscountShape(applied)).not.toThrow();
      expect(() => expectAppliedDiscountShape({ ...applied, kind: 'FLAT', value: '20.00', saving: '20.00' })).not.toThrow();
      for (const invalid of [false, 0, '', undefined,
        { ...applied, actorUserId: view.id }, { ...applied, endedAt: view.updatedAt },
        { ...applied, id: '000000000-000-4000-8000-000000000017' },
        { ...applied, targetType: 'ORDER' }, { ...applied, kind: 'COUPON' },
        { ...applied, targetName: false }, { ...applied, targetName: '' },
        { ...applied, value: '10.00' }, { ...applied, kind: 'FLAT', value: '020.00' },
        { ...applied, kind: 'FLAT', value: '20.00' },
        { ...applied, saving: '0.00' }, { ...applied, saving: '01.00' }, { ...applied, saving: '10000000.00' },
      ]) expect(() => expectAppliedDiscountShape(invalid as AppliedDiscount | null)).toThrow();
    });

    it('refuses corrupt public price projections while accepting null and valid discounts', async () => {
      const body = { productId, sellingPrice: '150.00', mrp: null, price: '150.00', saving: '0.00', discount: null };
      const http = { get: vi.fn().mockResolvedValue(reply(body)) };
      const client = http as unknown as APIRequestContext;
      expect(await publicPrice(client, productId)).toEqual(body);
      const discount = { targetType: 'PRODUCT', kind: 'FLAT', value: '20.00' };
      http.get.mockResolvedValue(reply({ ...body, price: '130.00', saving: '20.00', mrp: '160.00', discount }));
      await publicPrice(client, productId);
      for (const change of [
        { productId: view.id }, { mrp: false }, { mrp: '10000000.00' }, { mrp: '0.00' },
        { price: '0.00' }, { sellingPrice: '01.00' }, { saving: '-1.00' }, { mrp: '149.99' },
        { price: '149.99', saving: '0.00' }, { price: '150.01', saving: '0.00' },
        { price: '135.00', saving: '15.00', discount: null },
        { discount }, { price: '135.00', saving: '14.99', discount },
        { price: '135.00', saving: '15.00', discount },
        ...[false, 0, '', undefined].map((discount) => ({ discount })),
        { discount: { ...discount, targetType: 'ORDER' } }, { discount: { ...discount, kind: 'COUPON' } },
        { discount: { ...discount, value: '0.00' } }, { discount: { ...discount, id: view.id } },
      ]) {
        http.get.mockResolvedValue(reply({ ...body, ...change }));
        await expect(publicPrice(client, productId)).rejects.toThrow();
      }
    });

    it('bounds staff Product and derived-history keys and requires stored-field nulls', async () => {
      const event = {
        actorUsername: null, changeType: 'DISCOUNT_STARTED', occurredAt: '2030-01-14T18:00:00Z',
        oldSellingPrice: null, newSellingPrice: null, oldMrp: null, newMrp: null,
        oldRequireValidation: null, newRequireValidation: null,
        discount: { targetType: 'PRODUCT', kind: 'PERCENTAGE', value: '10' },
      };
      const product = {
        id: productId, kind: 'EQUIPMENT', name: 'Synthetic thermometer', brandName: null, genericName: null,
        dosageForm: null, manufacturer: null, categoryId: view.id, categoryName: 'Synthetic equipment', saleUnit: 'Each',
        sellingPrice: '150.00', mrp: null, active: true, requireValidation: false, status: 'ACTIVE', description: null,
        version: 0, updatedAt: view.updatedAt, updatedByUsername: null, effectivePrice: '135.00',
        appliedDiscount: { id: view.id, targetType: 'PRODUCT', targetName: view.targetName,
          kind: 'PERCENTAGE', value: '10', saving: '15.00' },
        history: [event],
      };
      const actor = { get: vi.fn().mockResolvedValue(reply(product)) };
      await getDiscountProduct(actor as unknown as ApiActor, productId);
      for (const change of [
        { diagnostic: 'private' }, { id: view.id }, { effectivePrice: null }, { effectivePrice: '135.01' },
        { effectivePrice: '0.00' }, { sellingPrice: '150.0' }, { mrp: '149.99' }, { appliedDiscount: null },
        { sellingPrice: null }, { sellingPrice: null, effectivePrice: null },
        { appliedDiscount: { ...product.appliedDiscount, kind: 'FLAT', value: '20.00' } },
        { history: [{ ...event, changeType: 'COUPON_APPLIED', discount: null }] },
        ...['', null, {}, { length: 0 }, false, 0, undefined].map((history) => ({ history })),
        ...[false, 0, '', undefined].map((appliedDiscount) => ({ appliedDiscount })),
        { appliedDiscount: { id: view.id, targetType: 'PRODUCT', targetName: view.targetName,
          kind: 'PERCENTAGE', value: '10', saving: '15.00', actorUserId: view.id } }, { history: Array(21).fill(event) },
        { history: [{ ...event, discountId: view.id }] }, { history: [{ ...event, newMrp: '150.00' }] },
        { history: [{ ...event, oldRequireValidation: false }] }, { history: [{ ...event, discount: null }] },
        { history: [{ ...event, discount: { ...event.discount, value: '10.00' } }] },
        { history: [{ ...event, changeType: 'CREATED' }] },
      ]) {
        actor.get.mockResolvedValue(reply({ ...product, ...change }));
        await expect(getDiscountProduct(actor as unknown as ApiActor, productId)).rejects.toThrow();
      }
      for (const change of [
        { effectivePrice: '150.00', appliedDiscount: null },
        { effectivePrice: '130.00', appliedDiscount: { ...product.appliedDiscount, kind: 'FLAT', value: '20.00', saving: '20.00' } },
        { sellingPrice: null, effectivePrice: null, appliedDiscount: null },
        { history: [{ ...event, changeType: 'CREATED', discount: null }] },
        { history: [{ ...event, changeType: 'DISCOUNT_ENDED' }] }, { history: [] },
      ]) {
        actor.get.mockResolvedValue(reply({ ...product, ...change }));
        await getDiscountProduct(actor as unknown as ApiActor, productId);
      }
      actor.get.mockResolvedValue(reply({ ...product, sellingPrice: '0.05', effectivePrice: '0.02',
        appliedDiscount: { ...product.appliedDiscount, value: '50', saving: '0.03' } }));
      await getDiscountProduct(actor as unknown as ApiActor, productId);
    });

    it('uses the plan page defaults and validates tab counts and exact page shape', async () => {
      const page = { items: [view], page: 0, size: 20, totalItems: 1, counts: { active: 1, scheduled: 0 } };
      const actor = { get: vi.fn().mockResolvedValue(reply(page)) };
      expect(await discountApi(actor as unknown as ApiActor).list('ACTIVE')).toEqual(page);
      expect(actor.get).toHaveBeenCalledWith('/api/staff/discounts?status=ACTIVE&page=0&size=20');
      actor.get.mockResolvedValue(reply({ ...page, page: 2, size: 50, items: [] }));
      await discountApi(actor as unknown as ApiActor).list('ACTIVE', 2, 50);
      expect(actor.get).toHaveBeenLastCalledWith('/api/staff/discounts?status=ACTIVE&page=2&size=50');
      const empty = { ...page, items: [], totalItems: 0, counts: { active: 0, scheduled: 0 } };
      actor.get.mockResolvedValue(reply(empty));
      expect(await discountApi(actor as unknown as ApiActor).list('ACTIVE')).toEqual(empty);
      for (const items of ['', null, {}, { length: 0 }, false, 0, undefined]) {
        actor.get.mockResolvedValue(reply({ ...empty, items }));
        await expect(discountApi(actor as unknown as ApiActor).list('ACTIVE')).rejects.toThrow();
      }
      actor.get.mockResolvedValue(reply({ ...page, counts: { active: -1, scheduled: 0 } }));
      await expect(discountApi(actor as unknown as ApiActor).list('ACTIVE')).rejects.toThrow();
      actor.get.mockResolvedValue(reply({ ...page, diagnostics: 'private' }));
      await expect(discountApi(actor as unknown as ApiActor).list('ACTIVE')).rejects.toThrow();
    });

    it('requires no-store and request correlation for successful responses', async () => {
      expect(await expectDiscountJson(reply(view), 200)).toEqual(view);
      await expect(expectDiscountJson(reply(view, 200, { 'cache-control': 'public' }), 200)).rejects.toThrow();
      await expect(expectDiscountJson(reply(view, 200, { 'x-request-id': '' }), 200)).rejects.toThrow();
    });

    it('holds 400 errors to exactly the same bounded envelope as other errors', async () => {
      const error = { code: 'INVALID_REQUEST', message: 'The request is invalid.', requestId: 'fixture-16' };
      await expectDiscountError(reply(error, 400), 400, 'INVALID_REQUEST');
      await expect(expectDiscountError(reply({ ...error, fields: ['value'] }, 400), 400, 'INVALID_REQUEST')).rejects.toThrow();
      await expect(expectDiscountError(reply({ ...error, requestId: 'wrong' }, 400), 400, 'INVALID_REQUEST')).rejects.toThrow();
    });
  });
});

describe('homeOffersSupport', () => {
  function priced(sellingPrice: string, saving: string): PublicPriceView {
    const price = ((Number(sellingPrice.replace('.', '')) - Number(saving.replace('.', ''))) / 100).toFixed(2);
    return { sellingPrice, mrp: null, price, saving, discount: { targetType: 'PRODUCT', kind: 'FLAT', value: saving } };
  }

  function card(name: string, sellingPrice: string, saving: string): PublicCard {
    return { id: '00000000-0000-4000-8000-000000000018', name, genericName: null, saleUnit: '1 piece', image: null,
      price: priced(sellingPrice, saving) };
  }

  describe('savingCompare', () => {
    it('compares exactly: 3.30 of 9.99 beats 33 of 100 and loses to 10 of 30', () => {
      expect(savingCompare(priced('9.99', '3.30'), priced('100.00', '33.00'))).toBeLessThan(0);
      expect(savingCompare(priced('30.00', '10.00'), priced('9.99', '3.30'))).toBeLessThan(0);
    });
  });

  describe('inOffersOrder', () => {
    it('rejects name order over share, byte order and a reversed tie', () => {
      expect(inOffersOrder([])).toBe(true);
      expect(inOffersOrder([card('zz', '30.00', '10.00'), card('aa', '100.00', '33.00'), card('ab', '80.00', '20.00'),
        card('Ac', '120.00', '30.00'), card('Ac', '40.00', '10.00')])).toBe(true);
      expect(inOffersOrder([card('aa', '100.00', '33.00'), card('zz', '30.00', '10.00')])).toBe(false);
      expect(inOffersOrder([card('Ac', '120.00', '30.00'), card('ab', '80.00', '20.00')])).toBe(false);
      expect(inOffersOrder([card('b', '80.00', '20.00'), card('a', '80.00', '20.00')])).toBe(false);
    });
  });
});

describe('imageFixtures', () => {
  /** Parse the emitted RGB PNG independently; Node's native CRC checks every chunk's integrity. */
  function inspect(bytes: Buffer) {
    expect(bytes.subarray(0, 8)).toEqual(pngSignature);
    const chunks: { type: string; data: Buffer }[] = [];
    let offset = 8;
    while (offset < bytes.length) {
      const size = bytes.readUInt32BE(offset);
      const end = offset + 8 + size;
      expect(end + 4).toBeLessThanOrEqual(bytes.length);
      expect(bytes.readUInt32BE(end)).toBe(crc32(bytes.subarray(offset + 4, end)));
      chunks.push({ type: bytes.toString('ascii', offset + 4, offset + 8), data: bytes.subarray(offset + 8, end) });
      offset = end + 4;
    }
    expect(offset).toBe(bytes.length);
    expect(chunks.map(({ type }) => type)).toEqual(['IHDR', 'IDAT', 'IEND']);
    const header = chunks[0].data;
    expect(header.subarray(8)).toEqual(Buffer.from([8, 2, 0, 0, 0]));
    const width = header.readUInt32BE(0);
    const height = header.readUInt32BE(4);
    const rows = inflateSync(chunks[1].data);
    const stride = width * 3 + 1;
    expect(rows).toHaveLength(stride * height);
    for (let y = 0; y < height; y += 1) expect(rows[y * stride]).toBe(0);
    return { width, height };
  }

  describe('synthetic image fixtures', () => {
    it('corrupt pixels differ from truncation: complete framing and CRC reach an invalid DEFLATE stream', () => {
      const bytes = corruptPixelsPng();
      let offset = 8;
      const types: string[] = [];
      while (offset < bytes.length) {
        const size = bytes.readUInt32BE(offset);
        const end = offset + 8 + size;
        expect(end + 4).toBeLessThanOrEqual(bytes.length);
        const type = bytes.toString('ascii', offset + 4, offset + 8);
        types.push(type);
        expect(bytes.readUInt32BE(end)).toBe(crc32(bytes.subarray(offset + 4, end)));
        if (type === 'IDAT') expect(() => inflateSync(bytes.subarray(offset + 8, end))).toThrow();
        offset = end + 4;
      }
      expect(offset).toBe(bytes.length);
      expect(types).toEqual(['IHDR', 'IDAT', 'IEND']);
    });

    it('unsupported fixtures are complete 2 × 2 GIF/WebP images rather than undecodable headers', () => {
      const gif = validGif();
      expect(gif.subarray(0, 6).toString()).toBe('GIF89a');
      expect([gif.readUInt16LE(6), gif.readUInt16LE(8)]).toEqual([2, 2]);
      expect(gif.subarray(-1)).toEqual(Buffer.from([0x3b]));
      const webp = validWebp();
      expect(webp.subarray(0, 4).toString()).toBe('RIFF');
      expect(webp.readUInt32LE(4) + 8).toBe(webp.length);
      expect(webp.subarray(8, 16).toString()).toBe('WEBPVP8 ');
      expect(webp.readUInt32LE(16) + 20).toBe(webp.length);
      expect(webp.subarray(23, 26)).toEqual(Buffer.from([0x9d, 1, 0x2a]));
      expect([webp.readUInt16LE(26) & 0x3fff, webp.readUInt16LE(28) & 0x3fff]).toEqual([2, 2]);
    });

    // The API answers 400 for an undecodable file too, so each refused fixture must be wrong for its own reason only.
    it('oversize and dimensions fixtures cross the accepted boundary by exactly one', () => {
      expect(maxImageBytes).toBe(3_145_728);
      expect(oversizedPng()).toHaveLength(3_145_729);
      expect(oversizedPng().subarray(0, validPng().length)).toEqual(validPng());
      expect(inspect(oversizedDimensionsPng()).width).toBe(4097);
      // Over the output cap (the JDK re-encodes it to more than 3 MiB), yet a complete decodable input below the input cap.
      const output = outputOversizedPng();
      expect(output.length).toBeLessThanOrEqual(maxImageBytes);
      expect(output.length).toBeGreaterThan(maxImageBytes * 0.99);
      expect(inspect(output)).toEqual({ width: 1024, height: 1023 });

      const cases = invalidUploads();
      expect(new Set(cases.map(({ label }) => label)).size).toBe(cases.length);
      expect(cases.map(({ label }) => label)).toEqual(expect.arrayContaining([
        'empty file', '3 MiB plus one byte', 'PNG declared JPEG', 'PNG with JPEG extension',
        'PNG with only declared MIME mismatch', 'JPEG with only declared MIME mismatch',
        'truncated PNG', 'JPEG declared PNG', 'JPEG with PNG extension', 'truncated JPEG',
        'corrupt JPEG pixel scan', 'width above 4096', 'height above 4096', 'GIF', 'SVG', 'WebP',
      ]));
      expect(textAsPng().subarray(0, 8)).not.toEqual(pngSignature);
      expect(inspect(cases.find(({ label }) => label === 'height above 4096')!.bytes)).toEqual({ width: 1, height: 4097 });
    });

    it('corrupt JPEG retains complete header segments, frame dimensions and EOI with an invalid pixel scan', () => {
      const source = validJpeg();
      const bytes = corruptPixelsJpeg();
      expect(bytes).toHaveLength(source.length);
      expect(bytes.subarray(0, 2)).toEqual(Buffer.from([255, 216]));
      expect(bytes.subarray(-2)).toEqual(Buffer.from([255, 217]));
      let offset = 2;
      const markers: number[] = [];
      while (bytes[offset + 1] !== 0xda) {
        expect(bytes[offset]).toBe(0xff);
        const marker = bytes[offset + 1];
        markers.push(marker);
        const size = bytes.readUInt16BE(offset + 2);
        expect(size).toBeGreaterThanOrEqual(2);
        expect(offset + 2 + size).toBeLessThan(bytes.length);
        if (marker === 0xc0) {
          expect(bytes.readUInt16BE(offset + 5)).toBe(6);
          expect(bytes.readUInt16BE(offset + 7)).toBe(8);
        }
        offset += 2 + size;
      }
      expect(markers).toContain(0xc0);
      expect(markers).toContain(0xc4);
      const pixels = offset + 2 + bytes.readUInt16BE(offset + 2);
      expect(bytes.subarray(pixels, pixels + 2)).toEqual(Buffer.from([255, 216]));
      expect(bytes.subarray(0, pixels)).toEqual(source.subarray(0, pixels));
      expect(bytes.subarray(pixels + 2)).toEqual(source.subarray(pixels + 2));
    });

    it('metadata fixtures stay valid images that carry the marker', () => {
      const marker = 'synthetic-polyglot-marker';
      const png = pngWithMetadata(marker);
      const end = 33 + 8 + png.readUInt32BE(33);
      expect(png.toString('ascii', 37, 41)).toBe('tEXt');
      expect(png.readUInt32BE(end)).toBe(crc32(png.subarray(37, end)));
      expect(png.subarray(41, end).toString()).toBe(`Synthetic\0${marker}`);
      expect(png.subarray(-marker.length).toString()).toBe(marker);
      // Removing just the added chunk and suffix recovers the original complete valid PNG.
      expect(Buffer.concat([png.subarray(0, 33), png.subarray(end + 4, -marker.length)])).toEqual(validPng());

      const exifMarker = 'synthetic-exif-marker';
      const jpeg = jpegWithExif(exifMarker);
      expect(jpeg.subarray(2, 4)).toEqual(Buffer.from([255, 225]));
      const size = jpeg.readUInt16BE(4);
      expect(jpeg.toString('ascii', 6, 12)).toBe('Exif\0\0');
      expect(jpeg.subarray(12, 16)).toEqual(Buffer.from([73, 73, 42, 0]));
      expect(jpeg.subarray(6, size + 4).includes(Buffer.from(exifMarker))).toBe(true);
      expect(Buffer.concat([jpeg.subarray(0, 2), jpeg.subarray(size + 4)])).toEqual(validJpeg());
    });

    it('isolates declared MIME mismatch for PNG with only declared MIME mismatch with complete correctly named bytes', () => {
      const fixture = invalidUploads().find((candidate) => candidate.label === 'PNG with only declared MIME mismatch');
      expect(fixture).toBeDefined();
      const { bytes, name, mimeType } = fixture!;
      // `inspect` reads the actual type from the bytes, independently of the supplied MIME type and filename.
      expect(inspect(bytes)).toEqual({ width: 32, height: 24 });
      expect(name?.split('.').at(-1)).toBe('png');
      expect(mimeType).toBe('image/jpeg');
    });
  });
});

describe('searchSupport', () => {
  describe('Ticket 19 search words', () => {
    it('changes exactly one letter and never returns its input', () => {
      for (const value of [...Array.from({ length: 20 }, word), 'abcdxfghij']) {
        const changed = typo(value);
        expect(changed).not.toBe(value);
        expect(changed).toHaveLength(value.length);
        expect([...changed].filter((letter, index) => letter !== value[index])).toHaveLength(1);
      }
    });
  });
});

describe('storefrontSupport', () => {
  const productId = '0000000a-0000-4000-8000-00000000ab17';
  const categoryId = '00000000-0000-4000-8000-000000000171';
  const plain: PublicPriceView = { sellingPrice: '120.00', mrp: null, price: '120.00', saving: '0.00', discount: null };
  const percent: PublicPriceView = {
    sellingPrice: '150.00', mrp: '160.00', price: '135.00', saving: '15.00',
    discount: { targetType: 'PRODUCT', kind: 'PERCENTAGE', value: '10' },
  };
  const flat: PublicPriceView = {
    sellingPrice: '150.00', mrp: null, price: '135.00', saving: '15.00',
    discount: { targetType: 'CATEGORY', kind: 'FLAT', value: '15.00' },
  };
  const card: PublicCard = {
    id: productId, name: 'Synthetic tablet', genericName: 'Paracetamol', saleUnit: 'Strip of 10', image: null, price: plain,
  };
  const details: PublicProduct = {
    id: productId, name: 'Synthetic tablet', brandName: 'Brand', genericName: 'Paracetamol', dosageForm: 'Tablet',
    manufacturer: 'Maker', saleUnit: 'Strip of 10', description: 'Line one\nLine two', requireValidation: true,
    category: { id: categoryId, name: 'Pain relief' },
    images: [{ url: `/api/public/product-images/${categoryId}.png`, altText: null, width: 640, height: 480 }],
    price: percent,
  };

  function reply(body: unknown, status = 200, headers: Record<string, string | undefined> = {}): APIResponse {
    return {
      status: () => status,
      url: () => 'http://127.0.0.1:18115/api/test',
      headers: () => ({ 'cache-control': 'no-store', 'content-type': 'application/json', 'x-request-id': 'fixture-17', ...headers }),
      json: async () => body,
    } as unknown as APIResponse;
  }

  describe('Ticket 17 storefront display fixtures', () => {
    it('matches copy with either apostrophe, exactly', () => {
      const pattern = copyPattern('We couldn’t find that page.');
      expect(pattern.test('We couldn’t find that page.')).toBe(true);
      expect(pattern.test("We couldn't find that page.")).toBe(true);
      expect(pattern.test('We couldn’t find that pageX')).toBe(false);
      expect(pattern.test('Oh. We couldn’t find that page.')).toBe(false);
      expect(copyPattern('a (b) [c] $d').test('a (b) [c] $d')).toBe(true);
      expect(normalizedMain).toBeTypeOf('function');
      expect(publicDetailsKeys).toBe(publicProductKeys);
    });
  });

  describe('Ticket 17 ordering fixtures', () => {
    it('makes names whose lower-case order differs from byte order', () => {
      const names = orderedNames('Shelf', 30);
      expect(names.slice(0, 4)).toEqual(['Shelf aa', 'Shelf Ab', 'Shelf ac', 'Shelf Ad']);
      expect(names[26]).toBe('Shelf ba');
      expect(new Set(names.map((name) => name.toLowerCase())).size).toBe(30);
      expect([...names].sort()).not.toEqual(names);
      const items = names.map((name, index) => ({ id: `id-${String(99 - index)}`, name }));
      expect(publicOrder([...items].reverse()).map((item) => item.name)).toEqual(names);
      expect(() => orderedNames('x', 677)).toThrow();
      // Equal names are ordered by id.
      expect(publicOrder([{ id: 'b', name: 'Same' }, { id: 'a', name: 'same' }]).map((item) => item.id)).toEqual(['a', 'b']);
      // The upper-case id is the valid id, so a spec that sends it really tests the upper-case rule.
      const ids = malformedIds(productId);
      expect(ids.upper).toBe(productId.toUpperCase());
      expect(ids.short).toHaveLength(35);
      expect(ids.long).toHaveLength(37);
    });
  });

  describe('Ticket 17 public contract guards', () => {
    it('accepts consistent prices and rejects inconsistent ones', () => {
      for (const price of [plain, percent, flat]) expect(() => expectPublicPrice(price)).not.toThrow();
      expect(() => expectPublicPrice({ ...percent, saving: '14.00' })).toThrow();
      expect(() => expectPublicPrice({ ...plain, saving: '1.00', price: '119.00' })).toThrow();
      expect(() => expectPublicPrice({ ...flat, discount: { ...flat.discount!, value: '10.00' } })).toThrow();
      expect(() => expectPublicPrice({ ...plain, mrp: '100.00' })).toThrow();
      expect(() => expectPublicPrice({ ...plain, productId } as PublicPriceView)).toThrow();
      expect(() => expectPublicPrice({ ...plain, sellingPrice: '120.0', price: '120.0', saving: '0.0' }),
        'amounts with one fraction digit').toThrow();
      // The MRP shows only when it is above the current price.
      expect(showsMrp(plain)).toBe(false);
      expect(showsMrp(percent)).toBe(true);
      expect(showsMrp({ ...plain, mrp: '120.00' })).toBe(false);
      expect(paisa('1000.05')).toBe(100005n);
      expect(() => paisa('1.5')).toThrow();
    });

    it('rejects staff fields and malformed cards', () => {
      expect(() => expectPublicCard(card)).not.toThrow();
      expect(() => expectPublicCard({ ...card, version: 0 } as PublicCard)).toThrow();
      expect(() => expectPublicCard({ ...card, id: productId.toUpperCase() })).toThrow();
      expect(() => expectPublicCard({ ...card, image: { url: '/images/x.png', altText: null, width: 1, height: 1 } }))
        .toThrow();
    });

    it('checks the page envelope and item count', () => {
      const view = { category: { id: categoryId, name: 'Pain relief' }, items: [card], page: 0, size: 24, totalItems: 1 };
      expect(() => expectPublicCategoryPage(view, 0)).not.toThrow();
      expect(() => expectPublicCategoryPage({ ...view, totalItems: 2 }, 0)).toThrow();
      expect(() => expectPublicCategoryPage({ ...view, size: 20 }, 0)).toThrow();
      expect(() => expectPublicCategoryPage({ ...view, items: [], totalItems: 0 }, 0)).not.toThrow();
      expect(() => expectPublicCategoryPage({ ...view, items: [card, card], totalItems: 2 }, 0)).toThrow();
    });

    it('checks the details shape', () => {
      expect(() => expectPublicProduct(details)).not.toThrow();
      expect(() => expectPublicProduct({ ...details, category: null, genericName: null, dosageForm: null })).not.toThrow();
      expect(() => expectPublicProduct({ ...details, active: true } as PublicProduct)).toThrow();
    });

    it('asserts public headers', async () => {
      await expect(expectPublicJson(reply({ categories: [] }))).resolves.toEqual({ categories: [] });
      await expect(expectPublicJson(reply({}, 200, { 'cache-control': 'private' }))).rejects.toThrow();
      await expect(expectPublicJson(reply({}, 200, { 'set-cookie': 'a=b' }))).rejects.toThrow();
      await expect(expectPublicJson(reply({}, 200, { 'x-request-id': 'bad id' }))).rejects.toThrow();
      await expect(expectPublicJson(reply({}, 404))).rejects.toThrow();
    });

    it('asserts the exact not-found envelope', async () => {
      const body = { code: 'NOT_FOUND', message: 'The requested resource was not found.', requestId: 'fixture-17' };
      await expect(expectPublicNotFound(reply(body, 404))).resolves.toEqual({ code: body.code, message: body.message });
      await expect(expectPublicNotFound(reply({ ...body, requestId: 'other' }, 404))).rejects.toThrow();
      for (const requestId of ['bad id', 'x'.repeat(65)]) {
        await expect(expectPublicNotFound(reply({ ...body, requestId }, 404, { 'x-request-id': requestId })))
          .rejects.toThrow();
      }
      await expect(expectPublicNotFound(reply({ ...body, detail: 'inactive' }, 404))).rejects.toThrow();
      await expect(expectPublicNotFound(reply(body, 400))).rejects.toThrow();
    });
  });

  describe('API log reading', () => {
    const line = (requestId: string, message: string) => JSON.stringify({ requestId, message, log: { level: 'INFO' } });
    const done = line('req-1', 'HTTP response status=200');

    it('finds the correlated status line once it is complete', () => {
      expect(completeLogLines('')).toBe('');
      expect(completeLogLines('{"a":')).toBe('');
      expect(completeLogLines(`${done}\n{"requestId":"req-2","mess`)).toBe(`${done}\n`);
      expect(completeLogLines(`${done}\r\n`)).toBe(`${done}\r\n`);
      expect(hasStatusLog(`Started\n${done}\n`, 'req-1', 200)).toBe(true);
      expect(hasStatusLog(`${done}\r\n`, 'req-1', 200)).toBe(true);
      // The last line is still being written: no parse error, and not counted until its newline arrives.
      expect(hasStatusLog(`Started\n${done.slice(0, 20)}`, 'req-1', 200)).toBe(false);
      expect(hasStatusLog(`Started\n${done}`, 'req-1', 200)).toBe(false);
    });

    it('requires the same request id and status', () => {
      expect(hasStatusLog(`${done}\n`, 'req-2', 200)).toBe(false);
      expect(hasStatusLog(`${done}\n`, 'req-1', 204)).toBe(false);
      expect(hasStatusLog(`${line('req-1', 'HTTP request')}\n`, 'req-1', 200)).toBe(false);
      // A malformed complete line is still an error.
      expect(() => hasStatusLog('{"requestId":\n', 'req-1', 200)).toThrow(SyntaxError);
    });
  });
});
