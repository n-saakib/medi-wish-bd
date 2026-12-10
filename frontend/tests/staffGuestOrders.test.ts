import { describe, expect, it } from 'vitest';
import { ApiError } from '../src/lib/api';
import { formatGuestMobile, normalizeGuestMobile, projectGuestOrderPage, searchGuestOrders } from '../src/lib/staffGuestOrders';
import { apiErrorResponse, apiRoutes } from './fakeApi';

const item = {
  id: '0a1b2c3d-4e5f-4a6b-8c7d-000000000001', trackingNumber: 'MW-7K3Q-92XD', placedAt: '2026-12-06T09:15:30.123456Z',
  recipientName: 'Synthetic Recipient', mobile: '01711000000', status: 'CONFIRMED', total: '1480.00',
};
const page = (items: unknown[], extra: Record<string, unknown> = {}) => ({ items, page: 0, size: 20, totalItems: items.length, ...extra });
const without = (value: Record<string, unknown>, key: string) => Object.fromEntries(Object.entries(value).filter(([name]) => name !== key));

/** A session whose `authenticatedFetch` sends through `apiRoutes`, so every path, method and body is recorded. */
function session(answer: () => Response) {
  const api = apiRoutes({ '/api/staff/guest-orders/search': answer });
  return {
    api,
    authenticatedFetch: async <T>(path: string, init: RequestInit, read: (response: Response) => Promise<T>) =>
      read(await api.fetch(new URL(path, 'https://api.example.test'), init)),
  };
}

describe('normalizeGuestMobile (plan D4)', () => {
  it.each(['01711000000', '+8801711000000', '8801711000000', '880 1711-000000', '+880 1711-000000', '+88 01711-000000',
    ' 01711 000000 '])('accepts %j as 01711000000', (value) => {
    expect(normalizeGuestMobile(value)).toBe('01711000000');
  });

  it.each(['0171', '017110000000', '+881711000000', '01711+000000', '0171.1000000', '(0171)1000000', '০১৭১১০০০০০০০',
    '0171100000a', '', ' ', '0'.repeat(33), '+01711000000', '+8801711', '88017110000000'])('refuses %j', (value) => {
    expect(normalizeGuestMobile(value)).toBeNull();
  });

  it('shows an 11-digit mobile as +880 1711-000000', () => {
    expect(formatGuestMobile('01711000000')).toBe('+880 1711-000000');
  });
});

describe('projectGuestOrderPage', () => {
  it('keeps only the contract keys', () => {
    expect(projectGuestOrderPage(page([item]))).toEqual({ items: [item], page: 0, size: 20, totalItems: 1 });
  });

  it('accepts a Cancelled (rejected) guest Order (Ticket 37 U-F4)', () => {
    expect(projectGuestOrderPage(page([{ ...item, status: 'CANCELLED' }]))?.items[0].status).toBe('CANCELLED');
  });

  it.each(['FAILED_DELIVERY', 'DELIVERED', 'RETURNED'])('accepts a %s guest Order (Ticket 41 U-F1)', (status) => {
    expect(projectGuestOrderPage(page([{ ...item, status }]))?.items[0].status).toBe(status);
  });

  it.each([
    ['an extra page key', { ...page([item]), extra: 1 }],
    ['an extra item key', page([{ ...item, email: 'a@b.test' }])],
    ['a missing item key', page([without(item, 'mobile')])],
    ['an unknown status', page([{ ...item, status: 'SHIPPED' }])],
    ['a short mobile', page([{ ...item, mobile: '0171100000' }])],
    ['a bad total', page([{ ...item, total: '1480' }])],
    ['an empty recipient', page([{ ...item, recipientName: '' }])],
    ['a long recipient', page([{ ...item, recipientName: 'x'.repeat(101) }])],
    ['a bad Tracking Number', page([{ ...item, trackingNumber: 'MW-IIII-0000' }])],
    ['more items than the size', page([item, item], { size: 1 })],
    ['no body', null],
  ])('refuses a page with %s', (_, body) => {
    expect(projectGuestOrderPage(body)).toBeUndefined();
  });
});

describe('searchGuestOrders', () => {
  it('POSTs only the given filters and the page, never in the URL', async () => {
    const client = session(() => Response.json(page([item], { page: 1, totalItems: 21 })));
    // Page 1 of 21 holds one item.
    await expect(searchGuestOrders(client, { mobile: '01711000000', trackingNumber: 'MW-7K3Q-92XD' }, 1))
      .resolves.toMatchObject({ page: 1, totalItems: 21 });
    const [request] = client.api.requests;
    expect(request.method).toBe('POST');
    expect(new URL(request.url).search).toBe('');
    expect(request.headers.get('Content-Type')).toBe('application/json');
    expect(JSON.parse(await request.clone().text())).toEqual({ mobile: '01711000000', trackingNumber: 'MW-7K3Q-92XD', page: 1 });
  });

  it('omits an empty filter', async () => {
    const client = session(() => Response.json(page([])));
    await searchGuestOrders(client, {}, 0);
    expect(JSON.parse(await client.api.requests[0].clone().text())).toEqual({ page: 0 });
    await searchGuestOrders(client, { mobile: undefined, trackingNumber: '' }, 0);
    expect(JSON.parse(await client.api.requests[1].clone().text())).toEqual({ page: 0 });
  });

  it.each([
    ['another page number', page([item], { page: 1, totalItems: 21 }), 0],
    ['fewer items than its count', page([item], { totalItems: 2 }), 0],
    ['an item of another mobile', page([{ ...item, mobile: '01811000000' }]), 0],
    ['a page different from the requested one', page([item], { page: 2, totalItems: 41 }), 1],
    ['a malformed body', { items: 'x' }, 0],
  ])('refuses a page with %s', async (_, body, number) => {
    const client = session(() => Response.json(body));
    await expect(searchGuestOrders(client, { mobile: '01711000000' }, number)).rejects.toEqual(new ApiError('INVALID_RESPONSE', 200));
  });

  it('refuses an item whose Tracking Number is not the filter echo', async () => {
    const client = session(() => Response.json(page([{ ...item, trackingNumber: 'MW-8K3Q-92XD' }])));
    await expect(searchGuestOrders(client, { trackingNumber: 'MW-7K3Q-92XD' }, 0))
      .rejects.toEqual(new ApiError('INVALID_RESPONSE', 200));
  });

  it.each([[400, 'INVALID_REQUEST'], [403, 'ACCESS_DENIED'], [500, 'INTERNAL_ERROR']])('rejects a %i with its bounded code', async (status, code) => {
    const client = session(() => apiErrorResponse(status, code));
    await expect(searchGuestOrders(client, {}, 0)).rejects.toEqual(new ApiError(code, status));
  });
});
