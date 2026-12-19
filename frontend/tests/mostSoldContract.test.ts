import { describe, expect, it, vi } from 'vitest';
import { ApiError } from '../src/lib/api';
import { loadStaffMostSold, projectStaffMostSold } from '../src/lib/mostSold';
import { projectPublicMostSoldProducts } from '../src/lib/storefront';
import { apiRoutes } from './fakeApi';
import contract from './fixtures/mostSoldContract.json';

vi.mock('server-only', () => ({}));

// Ticket 49 U-F1 contract examples (impl C1 to C4): the fixture's bodies are accepted unchanged by the planned production
// projections, keep their key orders and agree element by element (parity). The fixture is read only by the frontend tests,
// as `reportsContract.json` is; no backend test reads it.

/** A session whose `authenticatedFetch` sends through `apiRoutes`, so every request is recorded. */
function session(answer: () => Response) {
  const api = apiRoutes({ [contract.routes.staff]: answer });
  return { api, authenticatedFetch: async <T>(path: string, init: RequestInit, read: (response: Response) => Promise<T>) =>
    read(await api.fetch(new URL(path, 'https://api.example.test'), init)) };
}

describe('U-49-F1 contract examples', () => {
  it('names the two routes', () => {
    expect(contract.routes).toEqual({ public: '/api/most-sold-products', staff: '/api/staff/most-sold' });
  });

  it.each(Object.entries(contract.public))('reads the public %s body unchanged', (_name, body) => {
    expect(Object.keys(body)).toEqual(['items']);
    expect(projectPublicMostSoldProducts(body)).toEqual(body.items);
  });

  it('keeps the card keys of the public cards in the PublicProductCard order and shows no units', () => {
    for (const card of contract.public.calculated.items) {
      expect(Object.keys(card)).toEqual(['id', 'name', 'genericName', 'saleUnit', 'image', 'price']);
      expect(Object.keys(card.price)).toEqual(['sellingPrice', 'mrp', 'price', 'saving', 'discount']);
      expect(card).not.toHaveProperty('units');
    }
  });

  it.each(Object.entries(contract.staff))('reads the staff %s body unchanged, with the C2 key order', (_name, body) => {
    expect(Object.keys(body)).toEqual(['calculatedAt', 'windowStart', 'windowEnd', 'items']);
    expect(projectStaffMostSold(body)).toEqual(body);
    for (const row of body.items) expect(Object.keys(row)).toEqual(['productId', 'name', 'saleUnit', 'units']);
  });

  it('shows the never-calculated body as nulls with no items, and the window as the 30 inclusive days before the run', () => {
    expect(projectStaffMostSold(contract.staff.neverCalculated)).toEqual(
      { calculatedAt: null, windowStart: null, windowEnd: null, items: [] });
    expect(contract.staff.calculated.windowStart).toBe('2026-11-20');
    expect(contract.staff.calculated.windowEnd).toBe('2026-12-19');
  });

  it('agrees between the public and staff examples element by element (C4)', () => {
    expect(contract.staff.calculated.items.map((row) => row.productId))
      .toEqual(contract.public.calculated.items.map((card) => card.id));
    expect(contract.staff.calculated.items.map((row) => row.name))
      .toEqual(contract.public.calculated.items.map((card) => card.name));
  });

  it('loads the calculated body through a session and returns the C2 body', async () => {
    const { api, authenticatedFetch } = session(() => Response.json(contract.staff.calculated));
    await expect(loadStaffMostSold({ authenticatedFetch })).resolves.toEqual(contract.staff.calculated);
    expect(new URL(api.requests[0].url).pathname).toBe(contract.routes.staff);
  });

  it.each([
    [contract.errors.badRequest], [contract.errors.unauthenticated], [contract.errors.denied],
  ])('turns the $status example into a bounded ApiError', async ({ status, body }) => {
    const { authenticatedFetch } = session(() => Response.json(body, { status }));
    await expect(loadStaffMostSold({ authenticatedFetch })).rejects.toEqual(new ApiError(body.code, status));
  });
});
