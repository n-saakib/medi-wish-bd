// @vitest-environment jsdom
import { act, createElement } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { TrackedOrderView, TrackOrder } from '../src/orders/GuestTracking';
import { apiErrorResponse, apiRoutes, deferred, optionFor, orderDetailBody } from './fakeApi';
import { renderWithSession, requiredElement, settle, unmountAll } from './renderWithSession';

const router = vi.hoisted(() => ({ push: vi.fn() }));
vi.mock('next/navigation', () => ({ useRouter: () => router, usePathname: () => '/track' }));
vi.mock('next/link', () => ({ default: ({ href, children, ...props }: React.AnchorHTMLAttributes<HTMLAnchorElement> & { href: string }) =>
  createElement('a', { href, ...props }, children) }));
vi.mock(import('../src/lib/session'), async (importOriginal) => ({
  ...await importOriginal(), csrfToken: vi.fn().mockResolvedValue('csrf'),
}));

type Routes = Parameters<typeof apiRoutes>[0];
type Route = Routes[string];

/** The Ticket 33 detail body without its `id`: the `GET current` shape (plan D11). */
const tracked = Object.fromEntries(Object.entries(orderDetailBody(4)).filter(([key]) => key !== 'id')) as
  Omit<ReturnType<typeof orderDetailBody>, 'id'>;
const trackingNumber = 'MW-7K3Q-92XD';
const password = 'H4F7-PQ2M-X9QZ';
let api: ReturnType<typeof apiRoutes>;

function serve(routes: Routes) {
  api = apiRoutes(routes);
  vi.stubGlobal('fetch', api.fetch);
}
const sent = (method: string) => api.requests.filter((request) => request.method === method);

beforeEach(() => router.push.mockClear());
afterEach(async () => {
  await unmountAll();
  vi.unstubAllGlobals();
});

function input(view: HTMLElement, label: string): HTMLInputElement {
  const target = [...view.querySelectorAll('label')].find((item) => item.textContent === label);
  return requiredElement<HTMLInputElement>(view, `#${target?.htmlFor}`);
}

async function type(field: HTMLInputElement, value: string) {
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(field, value);
    field.dispatchEvent(new Event('input', { bubbles: true }));
  });
}

async function submit(view: HTMLElement, values: [string, string] = [trackingNumber, password]) {
  await type(input(view, 'Tracking Number'), values[0]);
  await type(input(view, 'Password'), values[1]);
  await act(async () => requiredElement<HTMLButtonElement>(view, 'button[type="submit"]').click());
  await settle();
}

const clockPath = 'path[d="M12 7v5l3 2"]';
const trackAnother = (view: HTMLElement) => [...view.querySelectorAll('button')]
  .find((candidate) => candidate.textContent === 'Track another order') as HTMLButtonElement;
const alerts = (view: HTMLElement) => [...view.querySelectorAll('[role="alert"]')].map((alert) => alert.textContent);

describe('/track form (U-F3)', () => {
  it('focuses the heading and posts nothing identifying before hydration: method post and nameless inputs', async () => {
    serve({});
    const view = await renderWithSession(createElement(TrackOrder));
    expect(document.activeElement).toBe(requiredElement(view, 'h1'));
    expect(requiredElement(view, 'h1').textContent).toBe('Track your order');
    const form = requiredElement<HTMLFormElement>(view, 'form');
    expect(form.getAttribute('method')).toBe('post');
    expect([...form.querySelectorAll('input')].map((field) => [field.name, field.autocomplete, field.type]))
      .toEqual([['', 'off', 'text'], ['', 'off', 'password']]);
    expect(view.textContent).toContain('Lost your password? Contact Medi Wish support to get a new password.');
    expect(requiredElement(view, 'a').getAttribute('href')).toBe('/account/orders');
    expect(view.textContent).not.toContain('Forgot password?');
  });

  it('marks bad fields, focuses the first and sends nothing', async () => {
    serve({});
    const view = await renderWithSession(createElement(TrackOrder));
    await submit(view, ['', '']);
    expect(alerts(view)).toEqual(['Enter the Tracking Number as shown, like MW-7K3Q-92XD.',
      'Enter the 12-character password, like XXXX-XXXX-XXXX.']);
    expect(input(view, 'Tracking Number').getAttribute('aria-invalid')).toBe('true');
    expect(input(view, 'Tracking Number').getAttribute('aria-describedby')).toBe('track-trackingNumber-error');
    expect(document.activeElement).toBe(input(view, 'Tracking Number'));
    await submit(view, [trackingNumber, 'short']);
    expect(document.activeElement).toBe(input(view, 'Password'));
    expect(api.requests).toHaveLength(0);
  });

  it('shows Checking… while the lookup runs, sends it once, then opens /track/order', async () => {
    const answer = deferred<Response>();
    serve({ '/api/guest-orders/lookup': () => answer.promise });
    const view = await renderWithSession(createElement(TrackOrder));
    await submit(view);
    const button = requiredElement<HTMLButtonElement>(view, 'button[type="submit"]');
    expect([button.textContent, button.disabled, button.getAttribute('aria-busy')]).toEqual(['Checking…', true, 'true']);
    await act(async () => requiredElement<HTMLFormElement>(view, 'form').requestSubmit());
    answer.resolve(new Response(null, { status: 204 }));
    await settle();
    expect(sent('POST')).toHaveLength(1);
    expect(router.push).toHaveBeenCalledWith('/track/order');
  });

  it('keeps the Tracking Number and clears the password on a mismatch, with the alert focused', async () => {
    serve({ '/api/guest-orders/lookup': () => apiErrorResponse(401, 'AUTHENTICATION_FAILED') });
    const view = await renderWithSession(createElement(TrackOrder));
    await submit(view);
    expect(alerts(view)).toEqual(['Tracking Number and password don’t match.']);
    expect(document.activeElement).toBe(view.querySelector('.alert'));
    expect(input(view, 'Tracking Number').value).toBe(trackingNumber);
    expect(input(view, 'Password').value).toBe('');
    expect(router.push).not.toHaveBeenCalled();
  });

  it.each([
    ['a 429', () => apiErrorResponse(429, 'TOO_MANY_ATTEMPTS'), 'Too many tries. Wait 10 minutes and try again.', 'alert-warn'],
    ['a 403 (CSRF)', () => apiErrorResponse(403, 'ACCESS_DENIED'), 'We couldn’t reach Medi Wish. Try again.', 'alert-danger'],
    ['a 400', () => apiErrorResponse(400, 'INVALID_REQUEST'), 'Check the Tracking Number and password and try again.', 'alert-danger'],
    ['a 5xx', () => apiErrorResponse(503, 'SERVICE_UNAVAILABLE'), 'We couldn’t reach Medi Wish. Try again.', 'alert-danger'],
    ['a network failure', () => { throw new TypeError('offline'); }, 'We couldn’t reach Medi Wish. Try again.', 'alert-danger'],
  ])('shows %s as its alert and keeps both fields', async (_, route: Route, text, tone) => {
    serve({ '/api/guest-orders/lookup': route });
    const view = await renderWithSession(createElement(TrackOrder));
    await submit(view);
    expect(alerts(view)).toEqual([text]);
    expect(view.querySelector('.alert')?.classList.contains(tone)).toBe(true);
    expect(view.querySelector(`.alert ${clockPath}`) !== null).toBe(tone === 'alert-warn');
    expect([input(view, 'Tracking Number').value, input(view, 'Password').value]).toEqual([trackingNumber, password]);
    expect(requiredElement<HTMLButtonElement>(view, 'button[type="submit"]').disabled).toBe(false);
  });

  it('does not navigate when the lookup answers after the user left the page', async () => {
    const answer = deferred<Response>();
    serve({ '/api/guest-orders/lookup': () => answer.promise });
    const view = await renderWithSession(createElement(TrackOrder));
    await submit(view);
    await unmountAll();
    answer.resolve(new Response(null, { status: 204 }));
    await settle();
    expect(router.push).not.toHaveBeenCalled();
  });
});

describe('/track/order view (U-F3)', () => {
  it('shows loading, then the Order with its heading focused and Track another order', async () => {
    const answer = deferred<Response>();
    serve({ '/api/guest-orders/current': () => answer.promise });
    const view = await renderWithSession(createElement(TrackedOrderView));
    expect(requiredElement(view, '[role="status"]').textContent).toBe('Loading your order…');
    answer.resolve(Response.json(tracked));
    await settle();
    const heading = requiredElement(view, 'h1');
    expect(heading.textContent).toBe(tracked.trackingNumber);
    expect(document.activeElement).toBe(heading);
    expect([...view.querySelectorAll('button')].map((button) => button.textContent)).toEqual(['Cancel order', 'Track another order']);
    expect(view.querySelectorAll('a')).toHaveLength(0);
  });

  it('shows a rejected Order only as Cancelled, with no reason or approval wording (Ticket 37 U-F4, OQ4)', async () => {
    serve({ '/api/guest-orders/current': () => Response.json({ ...tracked, status: 'CANCELLED', cancellation: optionFor('CANCELLED') }) });
    const view = await renderWithSession(createElement(TrackedOrderView));
    await settle();
    expect(requiredElement(view, '.chip').textContent).toBe('Cancelled');
    expect(view.textContent).not.toMatch(/approv|reject|reason|refund/i);
  });

  it.each([
    ['OUT_FOR_DELIVERY', ['done', 'done', 'done', 'current', 'todo'], 'Out for delivery'],
    ['FAILED_DELIVERY', ['done', 'done', 'done', 'current', 'todo'], 'Delivery attempt failed'],
    ['DELIVERED', ['done', 'done', 'done', 'done', 'done'], 'Delivered'],
  ])('shows the progress tracker for a tracked %s Order (Ticket 41 U-F2)', async (status, expected, text) => {
    serve({ '/api/guest-orders/current': () => Response.json({ ...tracked, status, cancellation: optionFor(status) }) });
    const view = await renderWithSession(createElement(TrackedOrderView));
    await settle();
    expect(requiredElement(view, 'section[aria-label="Progress"]')).not.toBeNull();
    expect([...view.querySelectorAll('ol.progress > li')].map((step) =>
      step.classList.contains('is-current') ? 'current' : step.classList.contains('is-done') ? 'done' : 'todo')).toEqual(expected);
    expect(requiredElement(view, '.chip').textContent).toBe(text);
  });

  it('shows a Returned tracked Order with no tracker (Ticket 41 OD7)', async () => {
    serve({ '/api/guest-orders/current': () => Response.json({ ...tracked, status: 'RETURNED', cancellation: optionFor('RETURNED') }) });
    const view = await renderWithSession(createElement(TrackedOrderView));
    await settle();
    expect(requiredElement(view, '.chip').textContent).toBe('Returned');
    expect(view.querySelector('ol.progress')).toBeNull();
  });

  it('shows the form with the notice in place without access, and a match reloads the Order here', async () => {
    let access = false;
    serve({
      '/api/guest-orders/current': () => (access ? Response.json(tracked) : apiErrorResponse(401, 'AUTHENTICATION_REQUIRED')),
      '/api/guest-orders/lookup': () => { access = true; return new Response(null, { status: 204 }); },
    });
    const view = await renderWithSession(createElement(TrackedOrderView));
    expect(requiredElement(view, 'h1').textContent).toBe('Track your order');
    expect(requiredElement(view, '.alert-info').textContent).toBe('Enter your Tracking Number and password again.');
    await submit(view);
    await settle();
    expect(router.push).not.toHaveBeenCalled();
    expect(requiredElement(view, 'h1').textContent).toBe(tracked.trackingNumber);
    expect(sent('GET').map((request) => new URL(request.url).pathname)).toEqual(['/api/guest-orders/current', '/api/guest-orders/current']);
  });

  it('focuses the in-place form heading and shows a refusal there without leaving', async () => {
    serve({
      '/api/guest-orders/current': () => apiErrorResponse(401, 'AUTHENTICATION_REQUIRED'),
      '/api/guest-orders/lookup': () => apiErrorResponse(429, 'TOO_MANY_ATTEMPTS'),
    });
    const view = await renderWithSession(createElement(TrackedOrderView));
    expect(document.activeElement).toBe(requiredElement(view, 'h1'));
    await submit(view);
    expect(alerts(view)).toEqual(['Too many tries. Wait 10 minutes and try again.']);
    expect(requiredElement(view, 'h1').textContent).toBe('Track your order');
    expect(sent('GET')).toHaveLength(1);
    expect(router.push).not.toHaveBeenCalled();
  });

  it('shows a failed read with Try again, which reads again', async () => {
    let fail = true;
    serve({ '/api/guest-orders/current': () => (fail ? apiErrorResponse(500, 'INTERNAL_ERROR') : Response.json(tracked)) });
    const view = await renderWithSession(createElement(TrackedOrderView));
    expect(alerts(view)).toEqual(['We couldn’t reach Medi Wish. Try again.']);
    expect(view.textContent).not.toContain('Track your order');
    fail = false;
    await act(async () => requiredElement<HTMLButtonElement>(view, '.cart-error button').click());
    await settle();
    expect(requiredElement(view, 'h1').textContent).toBe(tracked.trackingNumber);
  });

  it('Track another order sends DELETE and leaves only after the 204', async () => {
    const ended = deferred<Response>();
    serve({ '/api/guest-orders/current': (request) => (request.method === 'DELETE' ? ended.promise : Response.json(tracked)) });
    const view = await renderWithSession(createElement(TrackedOrderView));
    await act(async () => trackAnother(view).click());
    expect(sent('DELETE')).toHaveLength(1);
    expect(sent('DELETE')[0].headers.get('X-XSRF-TOKEN')).toBe('csrf');
    expect(router.push).not.toHaveBeenCalled();
    const button = trackAnother(view);
    expect(button.disabled).toBe(true);
    await act(async () => button.click());
    expect(sent('DELETE')).toHaveLength(1);
    ended.resolve(new Response(null, { status: 204 }));
    await settle();
    expect(router.push).toHaveBeenCalledWith('/track');
  });

  it('does not navigate when ending access answers after the user left the page', async () => {
    const ended = deferred<Response>();
    serve({ '/api/guest-orders/current': (request) => (request.method === 'DELETE' ? ended.promise : Response.json(tracked)) });
    const view = await renderWithSession(createElement(TrackedOrderView));
    await act(async () => trackAnother(view).click());
    await unmountAll();
    ended.resolve(new Response(null, { status: 204 }));
    await settle();
    expect(router.push).not.toHaveBeenCalled();
  });

  it('keeps the Order and shows the alert when ending access fails', async () => {
    serve({
      '/api/guest-orders/current': (request) => (request.method === 'DELETE' ? apiErrorResponse(503, 'SERVICE_UNAVAILABLE')
        : Response.json(tracked)),
    });
    const view = await renderWithSession(createElement(TrackedOrderView));
    await act(async () => trackAnother(view).click());
    await settle();
    expect(router.push).not.toHaveBeenCalled();
    expect(requiredElement(view, 'h1').textContent).toBe(tracked.trackingNumber);
    expect(alerts(view)).toEqual(['We couldn’t reach Medi Wish. Try again.']);
    expect(document.activeElement).toBe(view.querySelector('.alert'));
    expect(trackAnother(view).disabled).toBe(false);
  });
});
