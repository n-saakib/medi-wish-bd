import { randomBytes, randomUUID } from 'node:crypto';
import { expect, it, vi } from 'vitest';
vi.mock('server-only', () => ({}));
import type { ApiClientOptions } from '../src/lib/api';
import { requestCartQuote, type QuoteRequestLine } from '../src/lib/cartQuote';
import { createCatalogClient } from '../src/lib/catalog';
import { createCatalogExportClient } from '../src/lib/catalogExport';
import { createCatalogImportClient, templateColumns } from '../src/lib/catalogImport';
import { dhakaToday } from '../src/lib/discounts';
import { createProductImageClient } from '../src/lib/productImages';
import { searchPrices, searchProducts, searchSorts, type SearchRequest } from '../src/lib/productSearch';
import { createStorefrontClient } from '../src/lib/storefront';
import { HEADERS, parseCsv } from './browser/catalogExportSupport';
import { pngFixture } from './browser/imageFixtures';
import { testSchemaVariable } from './browser/testApi';
import { apiBase, expectEnvelope, freshUser, recordingFetch, refusal, seedProduct, send, signedIn } from './integrationSupport';

// The catalog clients against the packaged API: the public reads need nothing seeded; import, export and images make
// their own Product and look only at it, so they need the harness's staff roles.

const inHarness = Boolean(process.env[testSchemaVariable]);
const publicUuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const catalogKey = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.\d+\.\d{4}-\d{2}-\d{2}$/;
const isoDate = /^\d{4}-\d{2}-\d{2}$/;

/** A query no seeded Product can match: random hex letters outside every fixture word. */
function unmatched(): string {
  return `zq${randomUUID().replace(/-/g, '').slice(0, 10)}`;
}

function searchRequest(changes: Partial<SearchRequest> = {}): SearchRequest {
  return { q: unmatched(), categoryId: null, price: 'ANY', sort: 'BEST_MATCH', page: 0, ...changes };
}

it('ticket 17: the real storefront client projects categories and maps unknown reads to null', async () => {
  const client = createStorefrontClient({ baseUrl: apiBase() });

  const categories = await client.categories();
  if (categories === null) throw new Error('The public category list unexpectedly returned not-found.');
  for (const category of categories) {
    expect(Object.keys(category).sort()).toEqual(['id', 'name']);
    expect(category.id).toMatch(publicUuid);
    expect(category.name.length).toBeGreaterThan(0);
    expect(category.name.length).toBeLessThanOrEqual(80);
  }

  await expect(client.product(randomUUID())).resolves.toBeNull();
  await expect(client.product('not-a-uuid')).resolves.toBeNull();
  await expect(client.categoryPage(randomUUID(), 0)).resolves.toBeNull();

  await expect(client.catalogVersion()).resolves.toMatch(catalogKey);
});

// FI-01
it('ticket 18: the real storefront client projects the discounted Products read', async () => {
  const client = createStorefrontClient({ baseUrl: apiBase() });

  // Nothing here seeds a Discount, so the isolated schema normally has no offers: FI-01 proves the anonymous route and
  // the empty envelope. Real cards through the projector are proven by the browser case E2E-18-05.
  const offers = await client.discountedProducts();
  if (offers === null) throw new Error('The discounted Products read unexpectedly returned not-found.');
  expect(Array.isArray(offers)).toBe(true);
  for (const offer of offers) {
    expect(offer.id).toMatch(publicUuid);
    expect(offer.price.discount).not.toBeNull();
  }
});

it('ticket 19: the real search client reads a valid page for every price bucket, sort and an unknown category', async () => {
  const options = { baseUrl: apiBase() };
  for (const price of searchPrices) {
    for (const sort of searchSorts) {
      await expect(searchProducts(searchRequest({ price, sort }), new AbortController().signal, options))
        .resolves.toEqual({ items: [], page: 0, size: 24, totalItems: 0 });
    }
  }
  await expect(searchProducts(searchRequest({ categoryId: randomUUID(), page: 9 }), new AbortController().signal,
    options)).resolves.toEqual({ items: [], page: 9, size: 24, totalItems: 0 });
});

const oneLetter = 'Ω'; // in no message or request id, so an echo would show
const refusedLine = { productId: randomUUID(), quantity: 0 };

it.each([
  { client: 'searchProducts', input: oneLetter, call: (options: ApiClientOptions) =>
    searchProducts(searchRequest({ q: oneLetter }), new AbortController().signal, options) },
  { client: 'requestCartQuote', input: refusedLine.productId, call: (options: ApiClientOptions) =>
    requestCartQuote([refusedLine], new AbortController().signal, options) },
])('tickets 19 and 23: $client maps a refused request to INVALID_REQUEST without the input', async ({ client, input, call }) => {
  const recorder = recordingFetch();
  expect(await refusal(client, () => call({ baseUrl: apiBase(), fetch: recorder.fetch })))
    .toEqual({ status: 400, code: 'INVALID_REQUEST' });
  expectEnvelope(recorder.last(), 400, 'INVALID_REQUEST', [input]);
});

it('ticket 23: the real quote client reads an empty cart and unknown Products as UNAVAILABLE lines with nulls', async () => {
  const options = { baseUrl: apiBase() };
  const empty = await requestCartQuote([], new AbortController().signal, options);
  expect(empty).toMatchObject({ lines: [], summary: { items: '0.00', saving: '0.00', availableLines: 0, unavailableLines: 0 } });
  expect(empty.pricedOn).toMatch(isoDate);

  const lines: QuoteRequestLine[] = [{ productId: randomUUID(), quantity: 3 }, { productId: randomUUID(), quantity: 99 }];
  const quote = await requestCartQuote(lines, new AbortController().signal, options);
  expect(quote.lines).toEqual(lines.map(({ productId, quantity }) => ({
    productId, quantity, status: 'UNAVAILABLE', product: null, price: null, lineTotal: null, lineSaving: null,
  })));
  expect(quote.summary).toEqual({ items: '0.00', saving: '0.00', availableLines: 0, unavailableLines: 2 });
  expect(quote.pricedOn).toMatch(isoDate);
});

// A page uses the image URL directly, so no client reads it.
it('story 15: an unknown public image is a bounded no-store 404 for GET and has no body for HEAD', async () => {
  const answer = await send(`/api/public/product-images/${randomUUID()}.png`);
  expectEnvelope(answer, 404, 'NOT_FOUND');
  expect(answer.body.message).toBe('The requested resource was not found.');

  const head = await send(`/api/public/product-images/${randomUUID()}.jpg`, { method: 'HEAD' });
  expect(head.status).toBe(404);
  expect(head.headers.get('cache-control')).toBe('no-store');
  expect(head.headers.get('x-request-id')).toBeTruthy();
  expect(head.text).toBe('');
});

it.skipIf(!inHarness)('ticket 21: an Admin previews and applies an import, and the same request again adds nothing',
  async () => {
    const price = '12.50';
    const seededId = await seedProduct(price);
    const admin = await freshUser('importadm', 'ADMIN');
    let session = await signedIn(admin);
    const { categoryName } = await createCatalogClient(session).loadProduct(seededId);
    const name = `Imported equipment ${randomBytes(4).toString('hex')}`;
    // A blank `active` keeps the new Product inactive.
    const cells: Partial<Record<typeof templateColumns[number], string>> = {
      kind: 'EQUIPMENT', name, category: categoryName, saleUnit: '1 piece', requireValidation: 'false',
      sellingPrice: price,
    };
    const file = new File([`${templateColumns.join(',')}\r\n`
      + `${templateColumns.map((column) => cells[column] ?? '').join(',')}\r\n`], 'synthetic.csv', { type: 'text/csv' });
    const id = randomUUID();
    const report = { rows: 1, created: 1, updated: 0, unchanged: 0, priceCellsIgnored: 0, derivedCellsIgnored: 0,
      problemRows: 0, problems: [] };

    await expect(createCatalogImportClient(session).preview(file)).resolves.toEqual({ applied: false, ...report });
    await expect(createCatalogClient(session).listProducts({ q: name })).resolves.toMatchObject({ totalItems: 0 });

    session = await signedIn(admin);
    const applied = await createCatalogImportClient(session).apply(id, file);
    expect(applied).toEqual({ applied: true, ...report });
    const listed = await createCatalogClient(session).listProducts({ q: name });
    expect(listed.totalItems).toBe(1);
    expect(listed.items.map((item) => item.sellingPrice)).toEqual([price]);

    session = await signedIn(admin);
    await expect(createCatalogImportClient(session).apply(id, file)).resolves.toEqual(applied);
    await expect(createCatalogClient(session).listProducts({ q: name })).resolves.toMatchObject({ totalItems: 1 });
  }, 120_000);

it.skipIf(!inHarness)('ticket 22: an Admin downloads the filtered catalog as CSV and as a workbook', async () => {
  const before = dhakaToday();
  const price = '23.75';
  const id = await seedProduct(price);
  const admin = await freshUser('exportadm', 'ADMIN');
  const session = await signedIn(admin);
  const { name } = await createCatalogClient(session).loadProduct(id);
  const exports = createCatalogExportClient(session);
  // The file name carries the Dhaka date, which may change while the test runs.
  const expectNamed = (fileName: string, extension: string) => expect([before, dhakaToday()]
    .map((day) => `medi-wish-catalog-${day.replaceAll('-', '')}.${extension}`)).toContain(fileName);

  const csv = await exports.download('csv', { q: name });
  expectNamed(csv.fileName, 'csv');
  const bytes = Buffer.from(await csv.blob.arrayBuffer());
  expect(bytes.toString('utf8').endsWith('\r\n'), 'a final CRLF').toBe(true);
  // `parseCsv` refuses a file without the BOM.
  const [header, ...rows] = parseCsv(bytes);
  expect(header).toEqual(HEADERS);
  expect(rows).toHaveLength(1);
  expect(Object.fromEntries(HEADERS.map((column, index) => [column, rows[0][index]]))).toMatchObject({
    id, name, sellingPrice: price, 'derived.effectivePrice': price, 'derived.discountTargetType': '',
    'derived.discountKind': '', 'derived.discountValue': '', 'derived.discountSaving': '',
  });

  const workbook = await exports.download('xlsx', { q: name });
  expectNamed(workbook.fileName, 'xlsx');
  expect(Buffer.from(await workbook.blob.arrayBuffer()).subarray(0, 4).toString('latin1')).toBe('PK\u0003\u0004');
}, 120_000);

it.skipIf(!inHarness)('story 15: a Moderator uploads, describes, reorders and removes Product images, and the public '
  + 'image follows; a stale text is 409', async () => {
  const productId = await seedProduct('10.00');
  const moderator = await freshUser('imagemod', 'MODERATOR');
  let images = createProductImageClient(await signedIn(moderator));
  const [first, second] = [randomUUID(), randomUUID()];
  const png = (seed: number) =>
    new File([new Uint8Array(pngFixture(32, 24, seed))], `synthetic-${seed}.png`, { type: 'image/png' });

  await images.upload({ productId, id: first, file: png(15) });
  await images.upload({ productId, id: second, file: png(16) });
  const uploaded = await images.list(productId);
  expect(uploaded.images.map(({ id, position, version }) => ({ id, position, version })))
    .toEqual([{ id: first, position: 0, version: 0 }, { id: second, position: 1, version: 0 }]);

  await expect(images.updateAlt(productId, first, 'Synthetic front', 0))
    .resolves.toMatchObject({ id: first, altText: 'Synthetic front', version: 1 });
  expect(await refusal('a text at the old version', () => images.updateAlt(productId, first, 'Synthetic back', 0)))
    .toEqual({ status: 409, code: 'STALE_UPDATE' });

  images = createProductImageClient(await signedIn(moderator));
  const reordered = await images.reorder({ productId, imageIds: [second, first], expectedImageIds: [first, second] });
  expect(reordered.images.map(({ id, position, altText }) => ({ id, position, altText }))).toEqual([
    { id: second, position: 0, altText: null }, { id: first, position: 1, altText: 'Synthetic front' },
  ]);
  await images.remove(productId, first);
  const { images: left } = await images.list(productId);
  expect(left.map(({ id, position }) => ({ id, position }))).toEqual([{ id: second, position: 0 }]);

  const kept = await send(left[0].url);
  expect(kept.status).toBe(200);
  expect(kept.headers.get('content-type')).toBe('image/png');
  expect(kept.headers.get('cache-control')).toBe('public, max-age=60');
  expect(kept.headers.get('x-content-type-options')).toBe('nosniff');
  const removed = uploaded.images.find((image) => image.id === first)!;
  expect((await send(removed.url)).status).toBe(404);
}, 120_000);
