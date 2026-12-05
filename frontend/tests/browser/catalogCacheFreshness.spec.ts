import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { performance } from 'node:perf_hooks';
import { activeProduct, createCategory, expect, medicineDraft, test, token, updateProduct } from './catalogSupport';
import {
  fetchCacheFilesSince, startCachedSite, startCatalogAdapter, summarize, versionPath,
} from './catalogCacheSupport';
import { openStorefront, storefront } from './storefrontSupport';

/**
 * Ticket 20 T7 measurements (E2E-20-27, 31), in file order. Only correctness is asserted (statuses, the new name, the first
 * reload showing the change, no fetch-cache file); the numbers are attached as evidence. No SLA is invented.
 */
const t7 = { tag: ['@t20', '@t20-T7', '@t20-measure'] };
const frontendRoot = path.join(import.meta.dirname, '../..');

// In file order on the run's single worker, but not 'serial': one red case must not skip the other.
test.describe.configure({ mode: 'default' });

function revision(): string {
  return execFileSync('git', ['rev-parse', 'HEAD'], { cwd: frontendRoot, encoding: 'utf8' }).trim();
}

function buildId(): string {
  return readFileSync(path.join(frontendRoot, '.next', 'BUILD_ID'), 'utf8').trim();
}

/** Resident memory of one process in bytes (`tasklist` Mem Usage on Windows, `ps` RSS elsewhere). */
function residentBytes(pid: number): number {
  if (process.platform === 'win32') {
    const line = execFileSync('tasklist', ['/FI', `PID eq ${pid}`, '/FO', 'CSV', '/NH'], { encoding: 'utf8' }).trim();
    const columns = line.split('","').map((column) => column.replace(/^"|"$/g, ''));
    const kilobytes = Number((columns[4] ?? '').replace(/[^0-9]/g, ''));
    if (!Number.isFinite(kilobytes) || kilobytes <= 0) throw new Error(`No memory reading for site process ${pid}`);
    return kilobytes * 1024;
  }
  return Number(execFileSync('ps', ['-o', 'rss=', '-p', String(pid)], { encoding: 'utf8' }).trim()) * 1024;
}

test('E2E-20-27 catalog-edit freshness is measured as commit-to-visible', t7, async ({ actors, page }, testInfo) => {
  test.setTimeout(180_000);
  const admin = await actors('admin');
  const c = await createCategory(admin, `Fresh ${token()}`);
  let p = await activeProduct(admin, medicineDraft(c.id), '50.00');
  const view = storefront(page);
  await openStorefront(page, `/products/${p.id}`);
  const samples: number[] = [];
  const reloadCounts: number[] = [];
  for (let index = 0; index < 20; index += 1) {
    const newName = `Fresh ${index} ${token()}`;
    p = await updateProduct(admin, p, { name: newName });
    const t0 = performance.now();
    let reloads = 0;
    await expect.poll(async () => {
      reloads += 1;
      await openStorefront(page, `/products/${p.id}`);
      return view.heading.textContent();
    }, { intervals: [0, 50, 100, 250], timeout: 10_000 }).toBe(newName);
    samples.push(performance.now() - t0);
    reloadCounts.push(reloads);
  }
  const { p50, max } = summarize(samples);
  await testInfo.attach('catalog-edit-freshness.json', {
    contentType: 'application/json',
    body: JSON.stringify({
      kind: 'catalog-edit-freshness', edits: 20, p50Ms: Math.round(p50), maxMs: Math.round(max), reloads: reloadCounts,
      revision: revision(), buildId: buildId(),
      note: 'not keystroke latency (Tickets 19/59); not dashboard freshness (Q32); no CDN selected',
    }, null, 2),
  });
  expect(reloadCounts, 'U3: the first reload shows the change every time').toEqual(Array(20).fill(1));
});

test('E2E-20-31 version-read latency and cached-site memory are recorded', t7, async ({ actors, api, page }, testInfo) => {
  test.setTimeout(300_000);
  const admin = await actors('admin');
  const c = await createCategory(admin, `Measure ${token()}`);
  let p = await activeProduct(admin, medicineDraft(c.id), '50.00');

  const latencies: number[] = [];
  for (let index = 0; index < 100; index += 1) {
    const started = performance.now();
    const response = await api.get(versionPath);
    latencies.push(performance.now() - started);
    expect(response.status(), `version read ${index + 1}`).toBe(200);
  }
  const version = summarize(latencies);

  const adapter = await startCatalogAdapter();
  let site: Awaited<ReturnType<typeof startCachedSite>> | undefined;
  try {
    site = await startCachedSite(adapter.origin);
    if (site.pid === undefined) throw new Error('The cached site has no process id');
    const since = Date.now();
    const view = storefront(page);
    await openStorefront(page, `${site.origin}/products/${p.id}`);
    const rssBeforeBytes = residentBytes(site.pid);
    for (let index = 0; index < 100; index += 1) {
      const newName = `Measure ${index} ${token()}`;
      p = await updateProduct(admin, p, { name: newName });
      await openStorefront(page, `${site.origin}/products/${p.id}`);
      await expect(view.heading).toHaveText(newName);
    }
    const rssAfterBytes = residentBytes(site.pid);
    const files = fetchCacheFilesSince(since);
    await testInfo.attach('catalog-cache-resources.json', {
      contentType: 'application/json',
      body: JSON.stringify({
        kind: 'catalog-cache-resources', versionReads: 100, versionP50Ms: Math.round(version.p50),
        versionMaxMs: Math.round(version.max), edits: 100, rssBeforeBytes, rssAfterBytes,
        cacheMaxMemorySizeBytes: 52_428_800, fetchCacheFiles: files.length, revision: revision(), buildId: buildId(),
        note: 'no SLA; memory is expected to grow toward cacheMaxMemorySize (50 MB) and stay there; that plateau is the '
          + 'LRU bound, not a leak',
      }, null, 2),
    });
    expect(files, 'no fetch-cache file is written').toEqual([]);
  } finally {
    try { await site?.stop(); } finally { await adapter.close(); }
  }
});
