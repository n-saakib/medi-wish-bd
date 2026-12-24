import { expect, test, type Page } from '@playwright/test';
import { cartCopy } from './cartSupport';
import { checkoutPath } from './checkoutSupport';
import { guestEmailCopy, guestEmailRoutes } from './guestPasswordEmailSupport';
import { guestTrackingCopy, guestTrackingRoutes } from './guestTrackingSupport';
import { orderHistoryCopy, orderHistoryRoutes } from './orderHistorySupport';
import { register, signedInAdmin, syntheticCustomer } from './support';
import { apiUrl, frontendUrl } from './testApi';

const disallowedOrigin = frontendUrl.replace('127.0.0.1', 'localhost');

/**
 * Holds the next request to an API path until the returned function is called, to observe busy states; the request
 * then continues, or fails as a network error when `fail` is set.
 */
async function holdNext(page: Page, path: string): Promise<(fail?: boolean) => void> {
  let release!: (fail: boolean) => void;
  const released = new Promise<boolean>((resolve) => { release = resolve; });
  await page.route(`${apiUrl}${path}`, async (route) => {
    await (await released ? route.abort() : route.continue());
  }, { times: 1 });
  return (fail = false) => release(fail);
}

/**
 * No horizontal scroll, a label for every input, and, from a freshly loaded page, Tab visiting every visible control in
 * page order with a focus ring.
 */
async function expectAccessibleLayout(page: Page): Promise<void> {
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBe(0);
  expect(await page.locator('input').evaluateAll((inputs) =>
    inputs.filter((input) => (input as HTMLInputElement).labels?.length === 0).length)).toBe(0);

  // Only a decorative link, both aria-hidden and tabindex="-1", is outside the Tab order (the card's image link); any
  // other link with tabindex="-1" still has to be reached and fails the walk.
  // A radio group is one Tab stop: its checked radio, or its first one when none is checked.
  const controls = await page.locator('a[href]:not([aria-hidden="true"][tabindex="-1"]), button:not([disabled]), input, summary')
    .evaluateAll((elements) => elements.filter((element) => {
      if (element.getClientRects().length === 0) return false;
      if (!(element instanceof HTMLInputElement) || element.type !== 'radio') return true;
      const group = elements.filter((other): other is HTMLInputElement =>
        other instanceof HTMLInputElement && other.type === 'radio' && other.name === element.name);
      return element === (group.find((radio) => radio.checked) ?? group[0]);
    }).map((element) => element.outerHTML));
  for (const control of controls) {
    await page.keyboard.press('Tab');
    expect(await page.evaluate(() => {
      const focused = document.activeElement as HTMLElement;
      const style = getComputedStyle(focused);
      return { control: focused.outerHTML, ring: style.outlineStyle !== 'none' && parseFloat(style.outlineWidth) > 0 };
    })).toEqual({ control, ring: true });
  }
}

// No style sheet breakpoint lies between 320 and 375 px, so the narrowest row is 320 px.
for (const width of [320, 768, 1280]) {
  test.describe(`${width} px`, () => {
    test.use({ viewport: { width, height: 800 } });

    test('pages keep their layout, keyboard order, labels, live regions and busy states at 320, 768 and 1280 px', async ({ page }) => {
      const customer = syntheticCustomer();

      await page.goto('/');
      await expect(page.getByRole('link', { name: 'Sign in' })).toBeVisible();
      await expectAccessibleLayout(page);

      // Ticket 25: a guest with an empty cart sees the empty state on /checkout, not the form.
      await page.goto(checkoutPath);
      await expect(page.getByRole('heading', { name: cartCopy.empty, exact: true })).toBeVisible();
      await expectAccessibleLayout(page);

      // Ticket 30: /track (empty form) focuses its h1 on arrival, so the walk first resets the sequential focus starting
      // point: scroll to the top and click viewport (1, 1), the non-focusable header padding before the logo.
      await page.goto(guestTrackingRoutes.formPage);
      await expect(page.getByRole('heading', { level: 1, name: guestTrackingCopy.title, exact: true })).toBeFocused();
      await page.evaluate(() => window.scrollTo(0, 0));
      await page.mouse.click(1, 1);
      expect(await page.evaluate(() => document.activeElement === document.body), 'the walk starts from the page top').toBe(true);
      await expectAccessibleLayout(page);

      await page.goto('/register');
      await expect(page.getByRole('heading', { name: 'Create an account' })).toBeVisible();
      await expectAccessibleLayout(page);
      const registration = await holdNext(page, '/api/auth/register');
      const registered = register(page, customer);
      await expect(page.getByRole('button', { name: 'Creating account…' })).toBeDisabled();
      registration();
      await registered;

      const restore = await holdNext(page, '/api/auth/refresh');
      await page.reload();
      await expect(page.getByRole('status')).toHaveText('Checking your session…');
      restore();
      await expect(page.getByText(customer.mobile, { exact: true })).toBeVisible();
      await expectAccessibleLayout(page);

      // Ticket 33: the new Customer's My orders shows the empty state.
      await page.goto(orderHistoryRoutes.listPage);
      await expect(page.getByRole('heading', { name: orderHistoryCopy.emptyTitle, exact: true })).toBeVisible();
      await expectAccessibleLayout(page);
      await page.goto('/account');
      await expect(page.getByText(customer.mobile, { exact: true })).toBeVisible();

      const failedLogout = await holdNext(page, '/api/auth/logout');
      await page.getByRole('button', { name: 'Sign out' }).click();
      await expect(page.getByRole('button', { name: 'Signing out…' })).toBeDisabled();
      failedLogout(true);
      const signOutFailed = page.getByRole('alert').filter({ hasText: 'Sign-out could not be completed.' });
      await expect(signOutFailed).toBeFocused();
      expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBe(0);
      const logout = await holdNext(page, '/api/auth/logout');
      await signOutFailed.getByRole('button', { name: 'Try again' }).click();
      await expect(signOutFailed.getByRole('button', { name: 'Signing out…' })).toBeDisabled();
      logout();
      await expect(page.getByRole('status')).toHaveText('You have been signed out.');

      await page.goto('/sign-in');
      await expect(page.getByRole('heading', { name: 'Sign in' })).toBeVisible();
      await expectAccessibleLayout(page);
      // Ticket 07: the "Forgot?" link beside the Password label is the Tab stop between the two fields.
      const forgot = page.getByRole('link', { name: 'Forgot?', exact: true });
      await expect(forgot).toHaveAttribute('href', '/recover-access');
      await page.getByLabel('Mobile, email or username').focus();
      await page.keyboard.press('Tab');
      await expect(forgot).toBeFocused();
      await page.keyboard.press('Tab');
      await expect(page.getByLabel('Password')).toBeFocused();
      await page.getByLabel('Mobile, email or username').fill(customer.username);
      await page.getByLabel('Password').fill(`${customer.password}-wrong`);
      const signIn = await holdNext(page, '/api/auth/login');
      await page.getByRole('button', { name: 'Sign in' }).click();
      await expect(page.getByRole('button', { name: 'Signing in…' })).toBeDisabled();
      signIn();
      await expect(page.getByRole('alert').filter({ hasText: 'Those details don’t match an account.' })).toBeVisible();
    });

    // Ticket 32: the Admin's Store settings page (one card; Save stays disabled, so the walk skips it).
    test('the Admin settings page keeps its layout, labels and keyboard order at 320, 768 and 1280 px', async ({ page }) => {
      await signedInAdmin(page);
      await page.goto(guestEmailRoutes.settingsPage);
      await expect(page.getByRole('heading', { level: 1, name: guestEmailCopy.settingsHeading, exact: true })).toBeVisible();
      // Ticket 38's cancellation cutoff radios arrive with their own read; walk the page once one is checked.
      await expect(page.getByRole('radio', { checked: true })).toBeVisible();
      await expectAccessibleLayout(page);
    });
  });
}

test('the API answers an allowed preflight and rejects a disallowed origin, seen through DevTools', {
  tag: ['@chrome-only'],
}, async ({ page, browser }) => {
  const cdp = await page.context().newCDPSession(page);
  const requests = new Map<string, { method: string; path: string; pageOrigin: string; status?: number; bytes?: number }>();
  // The page's origin, because Chromium adds the Origin header after this event.
  cdp.on('Network.requestWillBeSent', ({ requestId, request, documentURL }) => {
    if (request.url.startsWith(apiUrl)) {
      requests.set(requestId, { method: request.method, path: new URL(request.url).pathname, pageOrigin: new URL(documentURL).origin });
    }
  });
  const recordStatus = (requestId: string, status: number) => {
    const request = requests.get(requestId);
    if (request) request.status = status;
  };
  cdp.on('Network.responseReceived', ({ requestId, response }) => recordStatus(requestId, response.status));
  // The only status event for a response that CORS then blocks.
  cdp.on('Network.responseReceivedExtraInfo', ({ requestId, statusCode }) => recordStatus(requestId, statusCode));
  cdp.on('Network.loadingFinished', ({ requestId, encodedDataLength }) => {
    const request = requests.get(requestId);
    if (request) request.bytes = encodedDataLength;
  });
  await cdp.send('Network.enable');

  await register(page, syntheticCustomer());
  await expect(page.getByRole('heading', { name: 'Your account' })).toBeVisible();
  await expect.poll(() => [...requests.values()].filter(({ method }) => method === 'OPTIONS')
    .map(({ path, status }) => `${status} ${path}`)).toContain('200 /api/user/me');

  // The same frontend under a host name the API does not allow: its session check is answered with the bounded 403
  // before any handler runs. A real loopback server, because Chrome's local-network rules block a fulfilled page.
  await page.goto(disallowedOrigin);
  await expect.poll(() => [...requests.values()].some(({ pageOrigin, method, path, status }) =>
    pageOrigin === disallowedOrigin && `${status} ${method} ${path}` === '403 GET /api/auth/csrf')).toBe(true);

  console.log(JSON.stringify({
    channel: test.info().project.name,
    version: browser.version(),
    responses: [...requests.values()].map(({ method, path, status, bytes }) =>
      `${status} ${method} ${path} ${bytes === undefined ? 'size not reported' : `${bytes} B`}`),
  }));
});
