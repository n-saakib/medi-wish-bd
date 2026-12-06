import { once } from 'node:events';
import { createServer, type Server } from 'node:http';
import type { Page } from '@playwright/test';
import { expect, test } from './catalogSupport';
import { startStorefront } from './storefrontServer';
import { copyPattern, storefront, storefrontCopy, unknownId } from './storefrontSupport';
import { outageSitePort } from './testApi';

/**
 * Ticket 17 T6 API outage (plan T6, E3, V-5, V-9): a second `next start` from the same production build, pointed at a
 * closed API port, must answer the catalog pages with a 5xx error page (never not-found, never an empty state) and keep
 * the home page working without the category bar or the Categories section. Needs the `.next` build the main
 * webServer made; uses port 3116 (shifted like every test port, see `testApi`). A final case restarts that owned server against an ephemeral loopback API adapter
 * returning correlated NOT_FOUND, proving the category collection cannot become a successful empty directory.
 */
const t6 = { tag: ['@t17', '@t17-T6', '@t17-ui', '@regression'] };
const outagePort = outageSitePort;
const outageOrigin = `http://127.0.0.1:${outagePort}`;

test.describe.configure({ mode: 'serial' });

let server: Awaited<ReturnType<typeof startStorefront>> | undefined;
let apiAdapter: Server | undefined;

async function startServer(apiOrigin = 'http://127.0.0.1:9') {
  server = await startStorefront(outagePort, apiOrigin);
}

async function stopServer() {
  const running = server;
  server = undefined;
  await running?.stop();
}

test.beforeAll(async () => {
  test.setTimeout(90_000);
  await startServer();
});

test.afterAll(async () => {
  test.setTimeout(30_000);
  try {
    await stopServer();
  } finally {
    const adapter = apiAdapter;
    if (adapter) {
      await new Promise<void>((resolve, reject) => adapter.close((error) => error ? reject(error) : resolve()));
      apiAdapter = undefined;
    }
  }
});

/** Opens `pathname` on the outage server and returns the document status. */
async function openOutage(page: Page, pathname: string): Promise<number> {
  const response = await page.goto(`${outageOrigin}${pathname}`);
  expect(response, `a response for ${pathname}`).not.toBeNull();
  return response!.status();
}

for (const [label, pathname] of [
  ['/categories', () => '/categories'],
  ['a category page', () => `/categories/${unknownId()}`],
  ['a details page', () => `/products/${unknownId()}`],
] as const) {
  test(`E2E-17-21 ${label} answers 5xx with the error page while the API is down`, t6, async ({ page }) => {
    const view = storefront(page);
    expect(await openOutage(page, pathname()), 'an outage is a server error').toBeGreaterThanOrEqual(500);
    await expect(view.errorTitle).toBeVisible();
    await expect(view.main.getByText(copyPattern(storefrontCopy.errorText))).toBeVisible();
    await expect(view.tryAgain).toBeVisible();
    await expect(view.notFoundTitle).toHaveCount(0);
    await expect(view.emptyTitle).toHaveCount(0);
    await expect(view.main.getByText(storefrontCopy.noCategories, { exact: true })).toHaveCount(0);
    await expect(view.main).not.toContainText(/digest|ECONNREFUSED|fetch failed|127\.0\.0\.1:9/);
  });
}

test('E2E-17-21 the home page still answers 200 without the category bar or the Categories section', t6,
  async ({ page }) => {
    const view = storefront(page);
    expect(await openOutage(page, '/')).toBe(200);
    await expect(view.main).toBeVisible();
    await expect(view.categoryNav).toHaveCount(0);
    await expect(view.homeCategories).toHaveCount(0);
    await expect(view.errorTitle).toHaveCount(0);
  });

test('E2E-17-21 /categories answers 5xx when the API returns correlated NOT_FOUND', t6, async ({ page }) => {
  test.setTimeout(90_000);
  await stopServer();
  const requestId = '17000000-0000-4000-8000-000000000021';
  let categoryRequests = 0;
  apiAdapter = createServer((request, response) => {
    if (request.url === '/api/categories') categoryRequests += 1;
    response.writeHead(404, { 'Content-Type': 'application/json', 'X-Request-ID': requestId });
    response.end(JSON.stringify({ code: 'NOT_FOUND', message: 'The requested resource was not found.', requestId }));
  });
  apiAdapter.listen(0, '127.0.0.1');
  await once(apiAdapter, 'listening');
  const address = apiAdapter.address();
  if (!address || typeof address === 'string') throw new Error('The catalog API adapter did not bind a TCP port');
  await startServer(`http://127.0.0.1:${address.port}`);
  categoryRequests = 0;
  const view = storefront(page);
  expect(await openOutage(page, '/categories'), 'an absent category collection is a server error')
    .toBeGreaterThanOrEqual(500);
  expect(categoryRequests, 'the production page reached the controlled category API').toBeGreaterThan(0);
  await expect(view.errorTitle).toBeVisible();
  await expect(view.main.getByText(copyPattern(storefrontCopy.errorText))).toBeVisible();
  await expect(view.tryAgain).toBeVisible();
  await expect(view.notFoundTitle).toHaveCount(0);
  await expect(view.emptyTitle).toHaveCount(0);
  await expect(view.main.getByText(storefrontCopy.noCategories, { exact: true })).toHaveCount(0);
  await expect(view.main).not.toContainText(/digest|NOT_FOUND|Public category list|17000000-0000-4000-8000-000000000021/);
});
