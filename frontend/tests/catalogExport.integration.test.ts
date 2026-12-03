import { expect, it } from 'vitest';

/** Real, fixture-free contract probe: no seeded actor or Product is required. */
function apiOrigin(): string {
  const value = process.env.MEDI_WISH_API_URL;
  if (!value) throw new Error('Set MEDI_WISH_API_URL to the running test backend before integration tests.');
  return value;
}

it('ticket 22: anonymous catalog export is refused with a bounded no-store 401 and a Bearer challenge', async () => {
  const response = await fetch(`${apiOrigin()}/api/staff/products/export?format=csv`,
    { signal: AbortSignal.timeout(10_000) });
  expect(response.status).toBe(401);
  expect(response.headers.get('www-authenticate')).toBe('Bearer');
  expect(response.headers.get('cache-control')).toBe('no-store');
  expect(response.headers.get('content-disposition')).toBeNull();
  const requestId = response.headers.get('x-request-id');
  expect(requestId).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/);
  expect(await response.json()).toEqual({ code: 'AUTHENTICATION_REQUIRED', message: expect.any(String), requestId });
});
