import { describe, expect, it } from 'vitest';
import { ApiError } from '../src/lib/api';
import { loadWorkQueues, projectWorkQueues, queueHref } from '../src/lib/workQueues';
import { apiRoutes } from './fakeApi';
import contract from './fixtures/workQueuesContract.json';

// Ticket 48 W4 and U-48-H1: the shared contract examples (impl C1 to C4) read unchanged by the client, so the backend's
// JSON and the client's projection cannot drift apart. The Node twin of the JVM contract test.

/** A session whose `authenticatedFetch` sends through `apiRoutes`, so every request is recorded. */
function session(answer: () => Response) {
  const api = apiRoutes({ [contract.requests.route]: answer });
  return { api, authenticatedFetch: async <T>(path: string, init: RequestInit, read: (response: Response) => Promise<T>) =>
    read(await api.fetch(new URL(path, 'https://api.example.test'), init)) };
}

describe('U-48-H1 contract examples (Impl C1, C2, C3 and C4)', () => {
  it('names the route and the ten queues in the D3 order', () => {
    expect(contract.requests.route).toBe('/api/staff/work-queues');
    expect(contract.requests.queues).toEqual(['PLACED', 'CONFIRMED', 'READY_FOR_DELIVERY', 'OUT_FOR_DELIVERY', 'FAILED_DELIVERY',
      'REVIEW', 'CASH_TO_RECORD', 'REFUNDS', 'REFUNDS_TO_SEND', 'MESSAGES']);
  });

  it.each(Object.entries(contract.success))('reads the %s success body unchanged, with the C2 key order', (_name, body) => {
    expect(Object.keys(body)).toEqual(['asOf', 'agingBoundaryHours', 'queues', 'deliveryLoad']);
    expect(body.queues.map((entry) => entry.queue)).toEqual(contract.requests.queues);
    expect(projectWorkQueues(body)).toEqual(body);
  });

  it('shows the C3 empty store: ten zero queues, MESSAGES null and null, no delivery people', () => {
    const { queues, deliveryLoad } = contract.success.empty;
    expect(queues.filter((entry) => entry.queue !== 'MESSAGES')).toSatisfy((rest: typeof queues) => rest.every((entry) =>
      entry.count === 0 && entry.oldestSince === null && JSON.stringify(entry.aging) === '[0,0,0]'));
    expect(queues[9]).toEqual({ queue: 'MESSAGES', count: 0, oldestSince: null, aging: null });
    expect(deliveryLoad).toEqual({ people: [], totalPeople: 0 });
  });

  it('keeps every queue entry to the four C2 keys and every person to the three', () => {
    for (const body of Object.values(contract.success)) {
      for (const entry of body.queues) expect(Object.keys(entry)).toEqual(['queue', 'count', 'oldestSince', 'aging']);
      for (const person of body.deliveryLoad.people) expect(Object.keys(person)).toEqual(['username', 'ready', 'out']);
      expect(Object.keys(body.deliveryLoad)).toEqual(['people', 'totalPeople']);
    }
  });

  it('carries no id or Tracking Number anywhere in a body (D14)', () => {
    for (const body of Object.values(contract.success)) {
      expect(JSON.stringify(body)).not.toMatch(/MW-[A-Z0-9]{4}-[A-Z0-9]{4}|[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/);
    }
  });

  it('maps every queue to the C8 link, and OUT_FOR_DELIVERY to none', () => {
    for (const [name, href] of Object.entries(contract.requests.tabs)) {
      expect(queueHref(name as Parameters<typeof queueHref>[0])).toBe(href);
    }
    expect(contract.requests.tabs.OUT_FOR_DELIVERY).toBeNull();
  });

  it.each(['populated', 'empty', 'customBoundaries', 'truncatedLoad'] as const)('loads the %s example through a session', async (name) => {
    const body = contract.success[name];
    const { api, authenticatedFetch } = session(() => Response.json(body));
    await expect(loadWorkQueues({ authenticatedFetch })).resolves.toEqual(body);
    expect(new URL(api.requests[0].url).pathname).toBe(contract.requests.route);
    expect(new URL(api.requests[0].url).search).toBe('');
  });

  it.each([
    [contract.errors.badRequest], [contract.errors.unauthenticated], [contract.errors.denied], [contract.errors.internal],
  ])('turns the $status example into a bounded ApiError', async ({ status, body }) => {
    expect(Object.keys(body)).toEqual(['code', 'message', 'requestId']);
    const { authenticatedFetch } = session(() => Response.json(body, { status }));
    await expect(loadWorkQueues({ authenticatedFetch })).rejects.toEqual(new ApiError(body.code, status));
  });
});
