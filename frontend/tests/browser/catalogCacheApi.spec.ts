import { randomUUID } from 'node:crypto';
import {
  activeProduct, catalogBody, createCategory, createProduct, expect, expectApiError, expectJson, getProduct, medicineDraft,
  priceProduct, sendJson, test, token, updateCategory, updateProduct, type Category, type Product,
} from './catalogSupport';
import {
  bumpCatalogVersion, catalogVersion, expectBump, parseCv, versionNumber, versionPath, type CatalogVersion,
} from './catalogCacheSupport';
import { applyImport, exportRow, expectReport, freshRow, newMedicineRow } from './catalogImportSupport';
import { csv } from './catalogImportFixtures';
import {
  discountApi, discountDraft, expectDiscountJson, publicPrice, type Discount,
} from './discountSupport';
import { pngFixture } from './imageFixtures';
import {
  listImages, removeImage, reorderImages, updateAlt, uploadImage, type ImageView,
} from './productImageSupport';
import { searchApi } from './searchSupport';
import { publicCatalog } from './storefrontSupport';

/**
 * Ticket 20 T5 API cases (E2E-20-01…06): the anonymous catalog version read, and the version fan-out of every catalog
 * command, no-op, replay, refusal and concurrent pair, against the real jar and PostgreSQL. Written test-first: they
 * fail until `GET /api/catalog/version` exists (it answers 401 before Ticket 20).
 */
const t5 = (cross: string[] = []) => ({ tag: ['@t20', '@t20-T5', '@t20-api', ...cross] });

/** A body as JSON, or null when it is not JSON. */
async function jsonOrNull(response: { text: () => Promise<string> }): Promise<unknown> {
  try {
    return JSON.parse(await response.text()) as unknown;
  } catch {
    return null;
  }
}

test('E2E-20-01 the version read is anonymous, uncached and identifies the database', t5(['@cross-17-20']),
  async ({ actors, api }) => {
    const first = await catalogVersion(api);

    const customer = await actors('customer');
    const signed = await api.get(versionPath, { headers: { ...(await customer.authorization()), Cookie: 'x=y' } });
    expect(signed.status(), 'a signed-in read with a cookie').toBe(200);
    expect(signed.headers()['set-cookie'], 'no cookie is set').toBeUndefined();
    const fresh = await catalogVersion(api);
    expect(await signed.json()).toEqual(fresh);
    expect(fresh).toEqual(first);

    const odd = await api.get(`${versionPath}?cv=1&x=%00`);
    expect(odd.status(), 'unknown parameters are ignored').toBe(200);
    expect(await odd.json()).toEqual(fresh);

    for (const method of ['POST', 'PUT', 'DELETE'] as const) {
      const response = await sendJson(api, method, versionPath);
      expect(response.status(), `${method} is not a read`).not.toBe(200);
      const body = await jsonOrNull(response);
      expect(body !== null && typeof body === 'object' && 'version' in body, `${method} has no version`).toBe(false);
    }

    const again = await catalogVersion(api);
    expect((await catalogVersion(api)).version, 'a read never bumps').toBe(again.version);

    await expectBump(api, async () => { expect(bumpCatalogVersion(), 'the SQL helper found the table').toBe(true); }, 1,
      'SQL helper bump');
  });

test('E2E-20-02 each Product and Category command increases the version by exactly one',
  t5(['@cross-14-20', '@cross-17-20']), async ({ actors, api }) => {
    const admin = await actors('admin');
    const c2 = await createCategory(admin);
    let c!: Category;
    let p!: Product;
    await expectBump(api, async () => { c = await createCategory(admin); }, 1, 'create category');
    await expectBump(api, async () => { c = await updateCategory(admin, c, { name: `Renamed ${token()}` }); }, 1,
      'rename category');
    await expectBump(api, async () => { p = await createProduct(admin, medicineDraft(c.id)); }, 1, 'create product');
    await expectBump(api, async () => { p = await priceProduct(admin, p, '120.00', '150.00'); }, 1, 'price product');
    await expectBump(api, async () => { p = await updateProduct(admin, p, { active: true }); }, 1, 'activate product');
    await expectBump(api, async () => { p = await updateProduct(admin, p, { name: `Moved ${token()}`, categoryId: c2.id }); },
      1, 'move product');
    await expectBump(api, async () => { c = await updateCategory(admin, c, { active: false }); }, 1, 'deactivate category');
    await expectBump(api, async () => { c = await updateCategory(admin, c, { active: true }); }, 1, 'reactivate category');
    await expectBump(api, async () => { p = await updateProduct(admin, p, { active: false }); }, 1, 'deactivate product');
  });

test('E2E-20-03 each Discount, image and import command increases the version by exactly one',
  t5(['@cross-15-20', '@cross-16-20', '@cross-21-20']), async ({ actors, api }) => {
    const admin = await actors('admin');
    const c = await createCategory(admin);
    const p = await activeProduct(admin, medicineDraft(c.id), '200.00');

    let d!: Discount;
    await expectBump(api, async () => {
      d = await discountApi(admin).create(discountDraft('PRODUCT', p.id, { kind: 'PERCENTAGE', value: '10' }));
    }, 1, 'create discount');
    await expectBump(api, async () => { d = await discountApi(admin).update(d, { value: '12' }); }, 1,
      'update discount');
    await expectBump(api, async () => { d = await discountApi(admin).end(d); }, 1, 'end discount');

    let i1!: ImageView;
    await expectBump(api, async () => {
      i1 = await expectJson<ImageView>(await uploadImage(api, admin, p.id, pngFixture(32, 24, 20)), 201);
    }, 1, 'upload image');
    await expectBump(api, async () => {
      expect((await updateAlt(admin, p.id, i1, `Front ${token()}`)).ok()).toBe(true);
    }, 1, 'alt text');
    const i2 = await expectJson<ImageView>(await uploadImage(api, admin, p.id, pngFixture(32, 24, 21)), 201);
    await expectBump(api, async () => {
      expect((await reorderImages(admin, p.id, [i2.id, i1.id], [i1.id, i2.id])).ok()).toBe(true);
    }, 1, 'reorder images');
    await expectBump(api, async () => {
      expect((await uploadImage(api, admin, p.id, pngFixture(32, 24, 22), { replaces: i1.id })).ok()).toBe(true);
    }, 1, 'replace image');
    await expectBump(api, async () => { expect((await removeImage(admin, p.id, i2.id)).ok()).toBe(true); }, 1,
      'remove image');

    const a = await activeProduct(admin, medicineDraft(c.id), '50.00');
    const b = await activeProduct(admin, medicineDraft(c.id), '60.00');
    const rows = [
      newMedicineRow(c.name),
      await freshRow(admin, a.id, { name: `Imported ${token()}` }),
      await freshRow(admin, b.id, { name: `Imported ${token()}` }),
    ];
    await expectBump(api, async () => {
      await expectReport(await applyImport(api, admin, randomUUID(), 'cache.csv', csv(rows)),
        { applied: true, created: 1, updated: 2 });
    }, 1, 'one import, three rows');
  });

test('E2E-20-04 replays, no-ops and refused commands leave the version unchanged',
  t5(['@cross-15-20', '@cross-16-20', '@cross-21-20']), async ({ actors, api }) => {
    const admin = await actors('admin');
    const moderator = await actors('moderator');
    const customer = await actors('customer');
    let c = await createCategory(admin);
    let p = await activeProduct(admin, medicineDraft(c.id), '200.00', '220.00');

    // Setup (outside every measurement): an ended Discount, an import, an image with a known id, a stale view.
    const ending = await activeProduct(admin, medicineDraft(c.id), '100.00');
    const ended = await discountApi(admin).end(await discountApi(admin).create(discountDraft('PRODUCT', ending.id)));
    const importId = randomUUID();
    const importFile = csv([newMedicineRow(c.name)]);
    await expectReport(await applyImport(api, admin, importId, 'replay.csv', importFile), { applied: true, created: 1 });
    const imageId = randomUUID();
    const imageBytes = pngFixture(32, 24, 23);
    expect((await uploadImage(api, admin, p.id, imageBytes, { id: imageId, altText: 'Front' })).status()).toBe(201);
    expect((await uploadImage(api, admin, p.id, pngFixture(32, 24, 24))).status()).toBe(201);
    const staleP = p;
    p = await updateProduct(admin, p, { name: `Current ${token()}` });
    const live = await discountApi(admin).create(discountDraft('PRODUCT', p.id, { kind: 'PERCENTAGE', value: '5' }));
    const c0 = await createCategory(admin);
    const draft0 = medicineDraft(c.id);
    const p0 = await createProduct(admin, draft0);
    const target = await activeProduct(admin, medicineDraft(c.id), '80.00');
    const draftD0 = discountDraft('PRODUCT', target.id);
    const d0 = await discountApi(admin).create(draftD0);

    await expectBump(api, () => discountApi(admin).end(ended), 0, 'end an ended Discount');
    await expectBump(api, async () => {
      await expectReport(await applyImport(api, admin, importId, 'replay.csv', importFile), { applied: true });
    }, 0, 'import replay');
    await expectBump(api, async () => {
      expect((await uploadImage(api, admin, p.id, imageBytes, { id: imageId, altText: 'Front' })).ok()).toBe(true);
    }, 0, 'image upload replay');
    await expectBump(api, async () => {
      await expectApiError(await admin.put(`/api/staff/products/${p.id}`, catalogBody(staleP, { name: `Stale ${token()}` })),
        409, 'STALE_UPDATE');
    }, 0, 'stale update');
    await expectBump(api, async () => {
      await expectApiError(await moderator.put(`/api/staff/products/${p.id}/pricing`,
        { sellingPrice: '1.00', mrp: null, version: p.version }), 403, 'ACCESS_DENIED');
      await expectApiError(await customer.post('/api/staff/categories', { id: randomUUID(), name: `Denied ${token()}` }),
        403, 'ACCESS_DENIED');
      await expectApiError(await sendJson(api, 'PUT', `/api/staff/products/${p.id}`, catalogBody(p)), 401,
        'AUTHENTICATION_REQUIRED');
    }, 0, 'refused commands');
    await expectBump(api, async () => {
      await expectApiError(await admin.post('/api/staff/products', medicineDraft(c.id, { name: undefined })), 400,
        'INVALID_REQUEST');
    }, 0, 'invalid create');
    await expectBump(api, async () => {
      await publicCatalog(api).categories();
      await publicCatalog(api).product(p.id);
      await searchApi(api).search({ q: p.name });
      await publicPrice(api, p.id);
    }, 0, 'public reads');
    await expectBump(api, async () => {
      p = await updateProduct(admin, p, {});
      p = await priceProduct(admin, p, p.sellingPrice, p.mrp);
      c = await updateCategory(admin, c, {});
      await discountApi(admin).update(live, {});
    }, 0, 'no-op updates');
    await expectBump(api, async () => {
      const category = await expectJson<Category>(await admin.post('/api/staff/categories', { id: c0.id, name: c0.name }), 200);
      expect([category.id, category.version]).toEqual([c0.id, c0.version]);
      const product = await expectJson<Product>(await admin.post('/api/staff/products', draft0), 200);
      expect([product.id, product.version]).toEqual([p0.id, p0.version]);
      const discount = await expectDiscountJson<Discount>(await admin.post('/api/staff/discounts', draftD0), 200);
      expect([discount.id, discount.version]).toEqual([d0.id, d0.version]);
    }, 0, 'create replays');
    const order = (await listImages(admin, p.id)).images.map((image) => image.id);
    await expectBump(api, async () => { expect((await reorderImages(admin, p.id, order, order)).ok()).toBe(true); }, 0,
      'reorder to the same order');
    const unchanged = [exportRow(await getProduct(admin, p.id)), exportRow(await getProduct(admin, target.id))];
    await expectBump(api, async () => {
      await expectReport(await applyImport(api, admin, randomUUID(), 'unchanged.csv', csv(unchanged)),
        { applied: true, created: 0, updated: 0, unchanged: 2 });
    }, 0, 'all-unchanged import');
  });

test('E2E-20-05 the five reads ignore cv, including malformed values', t5(['@cross-17-20', '@cross-18-20']),
  async ({ actors, api }) => {
    const version = await catalogVersion(api);
    const valid = `${version.generation}.${version.version}.${version.businessDate}`;
    expect(parseCv(`?cv=${valid}`), 'the key the site sends').not.toBeNull();

    const admin = await actors('admin');
    const c = await createCategory(admin);
    const p = await activeProduct(admin, medicineDraft(c.id), '75.00');
    const paths = ['/api/categories', `/api/categories/${c.id}/products`, `/api/products/${p.id}`, '/api/discounted-products',
      '/api/most-sold-products'];
    const joined = (path: string, query: string) => `${path}${path.includes('?') ? '&' : '?'}${query}`;
    for (const path of paths) {
      const plain = await api.get(path);
      expect(plain.status(), path).toBe(200);
      const expected = await plain.json() as unknown;
      for (const value of [valid, 'x'.repeat(300), '%E0%A6%95', '%00', '1.2.3.4', '../../']) {
        const keyed = await api.get(joined(path, `cv=${value}`));
        expect(keyed.status(), `${path} with cv=${value.slice(0, 20)}`).toBe(200);
        expect(keyed.headers()['cache-control'], path).toBe('no-store');
        expect(await keyed.json(), `${path} with cv=${value.slice(0, 20)}`).toEqual(expected);
      }
    }
    const paged = await api.get(`/api/categories/${c.id}/products?page=0&cv=${valid}`);
    expect(paged.status()).toBe(200);
    expect((await paged.json() as { page: number }).page).toBe(0);
  });

test('E2E-20-06 concurrent commands each bump once; a refused or no-op twin bumps nothing', t5(['@cross-14-20']),
  async ({ actors, api }) => {
    const admin = await actors('admin');
    const c = await createCategory(admin);
    let a = await activeProduct(admin, medicineDraft(c.id), '40.00');
    const b = await activeProduct(admin, medicineDraft(c.id), '45.00');
    const path = `/api/staff/products/${a.id}`;

    await expectBump(api, async () => {
      await Promise.all([updateProduct(admin, a, { name: `Twin a ${token()}` }), updateProduct(admin, b, { name: `Twin b ${token()}` })]);
    }, 2, 'two different Products in parallel');

    a = await getProduct(admin, a.id);
    await expectBump(api, async () => {
      const responses = await Promise.all([admin.put(path, catalogBody(a, { name: `One ${token()}` })),
        admin.put(path, catalogBody(a, { name: `Two ${token()}` }))]);
      expect(responses.map((response) => response.status()).sort()).toEqual([200, 409]);
      await expectApiError(responses.find((response) => response.status() === 409)!, 409, 'STALE_UPDATE');
    }, 1, 'different names at one version');

    a = await getProduct(admin, a.id);
    const same = `Same ${token()}`;
    await expectBump(api, async () => {
      const responses = await Promise.all([admin.put(path, catalogBody(a, { name: same })),
        admin.put(path, catalogBody(a, { name: same }))]);
      expect(responses.map((response) => response.status())).toEqual([200, 200]);
    }, 1, 'the same name twice at one version');

    a = await getProduct(admin, a.id);
    const before = versionNumber(await catalogVersion(api));
    const edit = updateProduct(admin, a, { name: `Raced ${token()}` });
    // Reads racing the edit may see either side of it, never anything else (no torn or doubled bump).
    const during: Promise<CatalogVersion>[] = Array.from({ length: 5 }, () => catalogVersion(api));
    await edit;
    for (const view of await Promise.all(during)) {
      expect([before, before + 1n], 'a read racing the edit sees the version before or after it')
        .toContain(versionNumber(view));
    }
    // Reads issued after the edit's 200 see it.
    const after: Promise<CatalogVersion>[] = Array.from({ length: 5 }, () => catalogVersion(api));
    for (const view of await Promise.all(after)) {
      expect(versionNumber(view), 'a read issued after the edit completed sees it').toBe(before + 1n);
    }
  });
