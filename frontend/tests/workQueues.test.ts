import { describe, expect, it } from 'vitest';
import { ApiError } from '../src/lib/api';
import { ageParts, loadWorkQueues, projectWorkQueues, queueHref, workQueuesRefreshMs } from '../src/lib/workQueues';
import { apiRoutes } from './fakeApi';
import contract from './fixtures/workQueuesContract.json';

// Ticket 48 U-F1 (impl 11.1) with the e2e plan's section 7 additions: the work-queue client's request, its strict projection of
// the C2 and C3 bodies, the drill-down links (C8) and the age parts. The page's behaviour, including the Waiting time bucket
// labels (which the plan builds from `agingBoundaryHours` in the view, not in `lib/workQueues.ts`), is in DashboardView.test.tsx.

const route = '/api/staff/work-queues';
const populated = contract.success.populated;
const empty = contract.success.empty;
const names = contract.requests.queues;

/** A session whose `authenticatedFetch` sends through `apiRoutes`, so every request is recorded. */
function session(answer: () => Response | Promise<Response>) {
  const api = apiRoutes({ [route]: answer });
  return { api, authenticatedFetch: async <T>(path: string, init: RequestInit, read: (response: Response) => Promise<T>) =>
    read(await api.fetch(new URL(path, 'https://api.example.test'), init)) };
}
const copy = <T>(value: T): T => JSON.parse(JSON.stringify(value)) as T;
type Body = typeof populated;
/** A copy of the populated body changed by `change`. */
function changed(change: (body: Body) => void): Body {
  const body = copy(populated);
  change(body);
  return body;
}

describe('U-F1 request', () => {
  it('refreshes every 30 seconds', () => {
    expect(workQueuesRefreshMs).toBe(30_000);
  });

  it('reads with one GET to the route and no query, and returns the projection', async () => {
    const { api, authenticatedFetch } = session(() => Response.json(populated));
    await expect(loadWorkQueues({ authenticatedFetch })).resolves.toEqual(populated);
    expect(api.requests).toHaveLength(1);
    expect(api.requests[0].method).toBe('GET');
    expect(new URL(api.requests[0].url).pathname).toBe(route);
    expect(new URL(api.requests[0].url).search).toBe('');
  });

  it.each([
    ['400', contract.errors.badRequest], ['401', contract.errors.unauthenticated], ['403', contract.errors.denied],
    ['500', contract.errors.internal],
  ])('turns the %s example into a bounded ApiError and never retries it', async (_name, { status, body }) => {
    const { api, authenticatedFetch } = session(() => Response.json(body, { status }));
    await expect(loadWorkQueues({ authenticatedFetch })).rejects.toEqual(new ApiError(body.code, status));
    expect(api.requests).toHaveLength(1);
  });

  it.each([
    ['a body that does not pass the projection', () => Response.json({ ...populated, extra: 1 })],
    ['a 204', () => new Response(null, { status: 204 })],
    ['text', () => new Response('not json', { status: 200 })],
  ])('treats %s as an invalid response', async (_name, answer) => {
    const { authenticatedFetch } = session(answer);
    await expect(loadWorkQueues({ authenticatedFetch })).rejects.toMatchObject({ code: 'INVALID_RESPONSE' });
  });
});

describe('U-F1 projection', () => {
  it.each([
    ['the populated body (six-digit fraction)', populated],
    ['the empty store (no fraction)', empty],
    ['other boundaries (three-digit fraction)', contract.success.customBoundaries],
    ['a truncated delivery load', contract.success.truncatedLoad],
  ])('accepts %s and keeps it unchanged', (_name, body) => {
    expect(projectWorkQueues(body)).toEqual(body);
  });

  it('keeps the ten queue names in order and MESSAGES as null and null', () => {
    const projected = projectWorkQueues(populated)!;
    expect(projected.queues.map((entry) => entry.queue)).toEqual(names);
    expect(projected.queues[9]).toEqual({ queue: 'MESSAGES', count: 3, oldestSince: null, aging: null });
    expect(projectWorkQueues(empty)!.queues.every((entry) => entry.count === 0)).toBe(true);
  });

  it('accepts a nine-digit fraction and an oldestSince a few milliseconds after asOf', () => {
    const body = changed((value) => {
      value.asOf = '2026-12-19T04:41:07.123456789Z';
      value.queues[0].oldestSince = '2026-12-19T04:41:07.130Z';
    });
    expect(projectWorkQueues(body)).toEqual(body);
  });

  it.each([
    ['a missing queue', (body: Body) => { body.queues.splice(3, 1); }],
    ['an extra queue', (body: Body) => { body.queues.push({ queue: 'PLACED', count: 0, oldestSince: null, aging: [0, 0, 0] }); }],
    ['reordered queues', (body: Body) => { body.queues.reverse(); }],
    ['two queues swapped', (body: Body) => { [body.queues[0], body.queues[1]] = [body.queues[1], body.queues[0]]; }],
    ['an unknown queue name', (body: Body) => { body.queues[0].queue = 'DELIVERED'; }],
    ['a lower-case queue name', (body: Body) => { body.queues[0].queue = 'placed'; }],
    ['an extra top-level key', (body: Body) => { Object.assign(body, { generatedAt: body.asOf }); }],
    ['a missing top-level key', (body: Body) => { Reflect.deleteProperty(body, 'deliveryLoad'); }],
    ['an extra queue key', (body: Body) => { Object.assign(body.queues[0], { trackingNumber: 'MW-7K3Q-92XD' }); }],
    ['a missing queue key', (body: Body) => { Reflect.deleteProperty(body.queues[1], 'aging'); }],
    ['an extra person key', (body: Body) => { Object.assign(body.deliveryLoad.people[0], { id: 'x' }); }],
    ['an extra deliveryLoad key', (body: Body) => { Object.assign(body.deliveryLoad, { eligible: 1 }); }],
    ['aging that does not sum to the count', (body: Body) => { body.queues[0].aging = [11, 0, 0]; }],
    ['aging of two buckets', (body: Body) => { body.queues[0].aging = [6, 6] as unknown as number[]; }],
    ['aging of four buckets', (body: Body) => { body.queues[0].aging = [6, 3, 2, 1] as unknown as number[]; }],
    ['a negative aging bucket', (body: Body) => { body.queues[0].aging = [13, -1, 0]; }],
    ['a fractional count', (body: Body) => { body.queues[0].count = 12.5; }],
    ['a negative count', (body: Body) => { body.queues[7].count = -1; body.queues[7].aging = [0, 0, 0]; }],
    ['a count as a string', (body: Body) => { (body.queues[0] as { count: unknown }).count = '12'; }],
    ['an oldestSince with a count of 0', (body: Body) => { body.queues[7].oldestSince = '2026-12-18T12:00:00Z'; }],
    ['no oldestSince with a count above 0', (body: Body) => { body.queues[0].oldestSince = null; }],
    ['a malformed oldestSince', (body: Body) => { body.queues[0].oldestSince = '2026-12-18 22:01:44'; }],
    ['an oldestSince in a zone other than Z', (body: Body) => { body.queues[0].oldestSince = '2026-12-18T22:01:44+06:00'; }],
    ['an oldestSince with four fraction digits', (body: Body) => { body.queues[0].oldestSince = '2026-12-18T22:01:44.1234Z'; }],
    ['MESSAGES with an aging array', (body: Body) => { body.queues[9].aging = [3, 0, 0]; }],
    ['MESSAGES with an oldestSince', (body: Body) => { body.queues[9].oldestSince = '2026-12-18T12:00:00Z'; }],
    ['another queue with null aging', (body: Body) => { (body.queues[0] as { aging: unknown }).aging = null; }],
    ['an asOf without Z', (body: Body) => { body.asOf = '2026-12-19T04:41:07.123456'; }],
    ['an asOf with four fraction digits', (body: Body) => { body.asOf = '2026-12-19T04:41:07.1234Z'; }],
    ['an asOf in a zone other than Z', (body: Body) => { body.asOf = '2026-12-19T10:41:07+06:00'; }],
    ['boundaries that do not increase', (body: Body) => { body.agingBoundaryHours = [72, 24]; }],
    ['equal boundaries', (body: Body) => { body.agingBoundaryHours = [24, 24]; }],
    ['a zero boundary', (body: Body) => { body.agingBoundaryHours = [0, 24]; }],
    ['a negative boundary', (body: Body) => { body.agingBoundaryHours = [-1, 24]; }],
    ['a fractional boundary', (body: Body) => { body.agingBoundaryHours = [1.5, 24]; }],
    ['three boundaries', (body: Body) => { body.agingBoundaryHours = [24, 72, 96]; }],
    ['one boundary', (body: Body) => { body.agingBoundaryHours = [24] as unknown as number[]; }],
    ['51 people', (body: Body) => {
      body.deliveryLoad.people = Array.from({ length: 51 }, (_, index) => ({ username: `rider.${index}`, ready: 1, out: 0 }));
      body.deliveryLoad.totalPeople = 51;
    }],
    ['totalPeople below the people listed', (body: Body) => { body.deliveryLoad.totalPeople = 1; }],
    ['a person with ready + out of 0', (body: Body) => {
      body.deliveryLoad.people.push({ username: 'rider.idle', ready: 0, out: 0 });
      body.deliveryLoad.totalPeople = 3;
    }],
    ['a negative person count', (body: Body) => { body.deliveryLoad.people[1].ready = -1; body.deliveryLoad.people[1].out = 4; }],
    ['people whose load increases', (body: Body) => { body.deliveryLoad.people.reverse(); }],
    ['an empty username', (body: Body) => { body.deliveryLoad.people[0].username = ''; }],
    ['a 51-character username', (body: Body) => { body.deliveryLoad.people[0].username = 'u'.repeat(51); }],
    ['a numeric username', (body: Body) => { (body.deliveryLoad.people[0] as { username: unknown }).username = 12; }],
  ])('refuses %s', (_name, change) => {
    expect(projectWorkQueues(changed(change))).toBeUndefined();
  });

  it('accepts a 50-character username, 50 people and equal loads', () => {
    const body = changed((value) => {
      value.deliveryLoad.people = Array.from({ length: 50 }, (_, index) => ({ username: index === 0 ? 'u'.repeat(50) : `rider.${index}`, ready: 1, out: 0 }));
      value.deliveryLoad.totalPeople = 50;
    });
    expect(projectWorkQueues(body)).toEqual(body);
  });

  it.each([null, undefined, 'text', 12, [], [populated]])('refuses %j as a body', (body) => {
    expect(projectWorkQueues(body)).toBeUndefined();
  });
});

describe('U-F1 drill-down links (C8)', () => {
  it.each(names.filter((name) => name !== 'OUT_FOR_DELIVERY'))('links %s to its own tab', (name) => {
    expect(queueHref(name as Parameters<typeof queueHref>[0])).toBe(`/staff/orders?tab=${name}`);
  });

  it('has no link for OUT_FOR_DELIVERY, and none for any queue under /admin', () => {
    expect(queueHref('OUT_FOR_DELIVERY')).toBeNull();
    for (const name of names) expect(queueHref(name as Parameters<typeof queueHref>[0]) ?? '').not.toMatch(/^\/admin/);
  });

  it('agrees with the fixture map', () => {
    for (const name of names) {
      expect(queueHref(name as Parameters<typeof queueHref>[0])).toBe(contract.requests.tabs[name as keyof typeof contract.requests.tabs]);
    }
  });
});

describe('U-F1 ageParts', () => {
  // The plan pins the age text, not the shape of the parts: the parts are whole days, hours and minutes of
  // `since` to `asOf`, and every one is 0 for "under 1 min" (impl 8.2 item 3).
  const asOf = '2026-12-19T04:00:00Z';
  const before = (seconds: number) => new Date(Date.parse(asOf) - seconds * 1000).toISOString();
  const minute = 60;
  const hour = 3600;
  const day = 86400;

  it.each([
    ['0', 0, { days: 0, hours: 0, minutes: 0 }],
    ['59 s', 59, { days: 0, hours: 0, minutes: 0 }],
    ['1 min', minute, { days: 0, hours: 0, minutes: 1 }],
    ['59 min', 59 * minute, { days: 0, hours: 0, minutes: 59 }],
    ['1 h', hour, { days: 0, hours: 1, minutes: 0 }],
    ['23 h 59 min', 23 * hour + 59 * minute, { days: 0, hours: 23, minutes: 59 }],
    ['24 h', day, { days: 1, hours: 0, minutes: 0 }],
    ['2 d 4 h', 2 * day + 4 * hour, { days: 2, hours: 4, minutes: 0 }],
    ['400 d', 400 * day, { days: 400, hours: 0, minutes: 0 }],
    ['400 d 3 h 7 min', 400 * day + 3 * hour + 7 * minute, { days: 400, hours: 3, minutes: 7 }],
  ])('splits an age of %s', (_name, seconds, parts) => {
    expect(ageParts(asOf, before(seconds))).toEqual(parts);
  });

  it('clamps an oldestSince a few milliseconds after asOf to zero ("under 1 min")', () => {
    for (const milliseconds of [1, 7, 250, 5_000]) {
      expect(ageParts(asOf, new Date(Date.parse(asOf) + milliseconds).toISOString())).toEqual({ days: 0, hours: 0, minutes: 0 });
    }
  });

  it('clamps a negative age to zero', () => {
    expect(ageParts(asOf, '2026-12-20T04:00:00Z')).toEqual({ days: 0, hours: 0, minutes: 0 });
  });

  it('reads instants with three, six and nine fraction digits', () => {
    expect(ageParts('2026-12-19T04:41:07.123456Z', '2026-12-19T03:41:07.123Z')).toEqual({ days: 0, hours: 1, minutes: 0 });
    expect(ageParts('2026-12-19T04:41:07.123456789Z', '2026-12-19T04:40:07.123456Z')).toEqual({ days: 0, hours: 0, minutes: 1 });
  });
});
