import { catalogBody, createCategory, expect, expectApiError, getProduct, test, token, updateProduct, activeProduct,
  medicineDraft } from './catalogSupport';
import { catalogVersion, versionNumber } from './catalogCacheSupport';
import { openStorefront, storefront } from './storefrontSupport';

/**
 * Ticket 20 T7 smoke cases (E2E-20-25, 26) on the main site (3115): a staff edit shows on the next load of the Product
 * page with exactly one version bump, and an anonymous edit is refused and changes nothing.
 */
const t7 = { tag: ['@t20', '@t20-T7', '@smoke', '@smoke-20'] };

test('E2E-20-25 Smoke: an edit shows on the next load of the Product page', t7, async ({ actors, api, page }) => {
  const admin = await actors('admin');
  const c = await createCategory(admin, `Smoke ${token()}`);
  const p = await activeProduct(admin, medicineDraft(c.id), '50.00');
  const view = storefront(page);
  await openStorefront(page, `/products/${p.id}`);
  await expect(view.heading).toHaveText(p.name);
  const before = await catalogVersion(api);
  const newName = `Smoke renamed ${token()}`;
  // The smoke target covers the journey only (edit → next load shows it), not fixture setup.
  const started = Date.now();
  await updateProduct(admin, p, { name: newName });
  await openStorefront(page, `/products/${p.id}`);
  await expect(view.heading).toHaveText(newName);
  expect(Date.now() - started, 'smoke target: edit to visible').toBeLessThan(20_000);
  const after = await catalogVersion(api);
  expect(after.generation).toBe(before.generation);
  expect(versionNumber(after) - versionNumber(before), 'one edit bumps once').toBe(1n);
});

test('E2E-20-26 Smoke: an anonymous edit is refused and changes nothing', t7, async ({ actors, api, page }) => {
  const admin = await actors('admin');
  const c = await createCategory(admin, `Smoke ${token()}`);
  const p = await activeProduct(admin, medicineDraft(c.id), '50.00');
  const view = storefront(page);
  await openStorefront(page, `/products/${p.id}`);
  const before = await catalogVersion(api);
  await expectApiError(await api.put(`/api/staff/products/${p.id}`, { data: catalogBody(p, { name: `Anon ${token()}` }) }),
    401, 'AUTHENTICATION_REQUIRED');
  expect((await catalogVersion(api)).version, 'the version did not move').toBe(before.version);
  expect((await getProduct(admin, p.id)).name).toBe(p.name);
  await openStorefront(page, `/products/${p.id}`);
  await expect(view.heading).toHaveText(p.name);
});
