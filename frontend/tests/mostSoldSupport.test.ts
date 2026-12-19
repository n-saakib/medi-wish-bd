import { execFileSync, spawn } from 'node:child_process';
import { EventEmitter } from 'node:events';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  awaitMostSoldRun, checkPublicBody, checkStaffBody, expectParity, holdMostSoldProductsLock, makeMostSoldRunDue, mostSoldCopy,
  mostSoldRoutes, mostSoldWindow, paddingFor, readMostSoldRun, soldOnDay, startMostSoldAdapter, storedMostSoldIds,
} from './browser/mostSoldSupport';
import { testSchemaVariable } from './browser/testApi';
import contract from './fixtures/mostSoldContract.json';

// E2E-49-05 (U-F5): the Ticket 49 browser specs trust these helpers to say what a Most Sold body must look like, to force and
// await one real run, to size Products above the shared schema's, to hold a table lock and to stand in for the API. A shape
// check that accepted rising units, a run helper that reset a never-calculated row or that waited without a bound, or a lock
// that was never released would let a real defect pass or hang a run.

vi.mock('node:child_process', () => ({ execFileSync: vi.fn(), spawn: vi.fn() }));

const schema = 'mw_browser_0123456789ab';
const sqlOf = (call: number) => (vi.mocked(execFileSync).mock.calls[call][2] as { input: string }).input;
const staff = contract.staff.calculated;
const copy = <T>(value: T): T => JSON.parse(JSON.stringify(value)) as T;

beforeEach(() => {
  vi.stubEnv(testSchemaVariable, schema);
  vi.stubEnv('TEST_DB_HOST', '127.0.0.1');
  vi.stubEnv('TEST_DB_PORT', '55433');
});
afterEach(() => { vi.unstubAllEnvs(); vi.resetAllMocks(); vi.useRealTimers(); });

describe('E2E-49-05 contract checks', () => {
  it('names the routes and the inclusive 30-day window of a run', () => {
    expect(mostSoldRoutes).toEqual({ public: '/api/most-sold-products', staff: '/api/staff/most-sold', reports: '/staff/reports' });
    expect(contract.routes).toEqual({ public: mostSoldRoutes.public, staff: mostSoldRoutes.staff });
    expect(mostSoldWindow('2026-12-20')).toEqual({ windowStart: '2026-11-20', windowEnd: '2026-12-19' });
    expect(mostSoldWindow('2027-03-01')).toEqual({ windowStart: '2027-01-30', windowEnd: '2027-02-28' });
  });

  it('accepts the public contract bodies and returns the cards', () => {
    expect(checkPublicBody(contract.public.calculated)).toHaveLength(3);
    expect(checkPublicBody(contract.public.empty)).toEqual([]);
  });

  it.each([
    ['units on a card', (body: { items: Record<string, unknown>[] }) => { body.items[0].units = 5; }],
    ['an extra top-level key', (body: Record<string, unknown>) => { body.total = 3; }],
    ['a duplicated card', (body: { items: unknown[] }) => { body.items.push(body.items[0]); }],
    ['more than ten cards', (body: { items: unknown[] }) => { body.items = Array.from({ length: 11 }, (_, index) => ({ ...(body.items[0] as object), id: `7d1c3a90-2b8e-4c7f-9e11-0a4b5c6d7e${String(index).padStart(2, '0')}` })); }],
    ['items that are not an array', (body: Record<string, unknown>) => { body.items = 'x'; }],
  ])('refuses a public body with %s', (_name, change) => {
    const body = copy(contract.public.calculated);
    (change as (body: unknown) => void)(body);
    expect(() => checkPublicBody(body)).toThrow();
  });

  it('accepts every staff contract body, including never calculated', () => {
    for (const body of Object.values(contract.staff)) expect(checkStaffBody(body)).toEqual(body);
  });

  it.each([
    ['keys in another order', () => ({ items: staff.items, calculatedAt: staff.calculatedAt, windowStart: staff.windowStart, windowEnd: staff.windowEnd })],
    ['only calculatedAt null', () => ({ ...staff, calculatedAt: null })],
    ['a window of 29 days', () => ({ ...staff, windowStart: '2026-11-21' })],
    ['a window of 31 days', () => ({ ...staff, windowStart: '2026-11-19' })],
    ['units that rise', () => ({ ...staff, items: [staff.items[1], staff.items[0]] })],
    ['zero units', () => ({ ...staff, items: [{ ...staff.items[0], units: 0 }] })],
    ['fractional units', () => ({ ...staff, items: [{ ...staff.items[0], units: 1.5 }] })],
    ['a row key more', () => ({ ...staff, items: [{ ...staff.items[0], price: '1.00' }] })],
    ['a never-calculated body with items', () => ({ ...contract.staff.neverCalculated, items: staff.items })],
    ['eleven rows', () => ({ ...staff, items: Array.from({ length: 11 }, (_, index) => ({ ...staff.items[0], productId: `7d1c3a90-2b8e-4c7f-9e11-0a4b5c6d7e${String(index).padStart(2, '0')}` })) })],
    ['a repeated Product', () => ({ ...staff, items: [staff.items[1], staff.items[1]] })],
  ])('refuses a staff body with %s', (_name, make) => {
    expect(() => checkStaffBody(make())).toThrow();
  });

  it('checks parity of the public cards against the staff rows, by id and name in order', () => {
    expect(() => expectParity(contract.public.calculated.items as never, staff as never)).not.toThrow();
    expect(() => expectParity([...contract.public.calculated.items].reverse() as never, staff as never)).toThrow();
    expect(() => expectParity(contract.public.calculated.items.slice(0, 2) as never, staff as never)).toThrow();
  });

  it('writes the freshness line as the card shows it, in Asia/Dhaka', () => {
    expect(mostSoldCopy.freshness(staff.calculatedAt, staff.windowStart, staff.windowEnd))
      .toBe('Calculated 20 Dec 2026, 3:00 am · orders placed 20 Nov 2026 – 19 Dec 2026 · Asia/Dhaka');
    expect(mostSoldCopy.rank(3)).toBe('Rank #3');
  });

  it('puts a sale at 10:00 and its collection at 14:00 Dhaka time', () => {
    expect(soldOnDay('2026-12-18')).toEqual({ placed: '2026-12-18T04:00:00Z', collected: '2026-12-18T08:00:00Z' });
  });
});

describe('E2E-49-05 paddingFor', () => {
  it('needs no padding when the smallest Product already beats the top', () => {
    expect(paddingFor([60, 120], 59)).toBe(0);
  });

  it('adds just enough 99-unit rounds for the smallest to exceed the top, never to equal it', () => {
    expect(paddingFor([50], 148)).toBe(1);
    expect(paddingFor([50], 149)).toBe(2);
    expect(paddingFor([50], 50)).toBe(1);
    expect(paddingFor([99, 50], 500)).toBe(5);
  });

  it('is an environment block, not a pass, when more than five rounds are needed', () => {
    expect(() => paddingFor([50], 50 + 99 * 5)).toThrow(/ENVIRONMENT BLOCK/);
  });
});

describe('E2E-49-05 run row helpers', () => {
  it('reads the singleton run row, or null while there is none', () => {
    vi.mocked(execFileSync).mockReturnValueOnce('2026-12-19 21:00:04.123456+00|2026-12-20').mockReturnValueOnce('');
    expect(readMostSoldRun()).toEqual({ computedAt: '2026-12-19 21:00:04.123456+00', businessDate: '2026-12-20' });
    expect(readMostSoldRun()).toBeNull();
    expect(sqlOf(0)).toBe(`SELECT computed_at, business_date FROM ${schema}.most_sold_runs;`);
  });

  it('lists the stored ranking ids from this run\'s schema only', () => {
    vi.mocked(execFileSync).mockReturnValueOnce('a\nb').mockReturnValueOnce('');
    expect(storedMostSoldIds()).toEqual(['a', 'b']);
    expect(storedMostSoldIds()).toEqual([]);
    expect(sqlOf(0)).toContain(`FROM ${schema}.most_sold_products`);
  });

  it('refuses a schema that is not this run\'s before any SQL', () => {
    vi.stubEnv(testSchemaVariable, 'public');
    expect(() => readMostSoldRun()).toThrow();
    expect(() => makeMostSoldRunDue()).toThrow();
    expect(execFileSync).not.toHaveBeenCalled();
  });

  it('refuses to reset a never-calculated row and sends no UPDATE', async () => {
    vi.mocked(execFileSync).mockReturnValue('');
    await expect(awaitMostSoldRun(1_000)).rejects.toThrow(/never-calculated/);
    expect(vi.mocked(execFileSync).mock.calls.map((call) => (call[2] as { input: string }).input).some((sql) => /UPDATE/.test(sql))).toBe(false);
    expect(() => makeMostSoldRunDue()).toThrow(/never-calculated/);
  });

  it('sets the business date back one day once, then polls until computed_at changes', async () => {
    vi.mocked(execFileSync)
      .mockReturnValueOnce('2026-12-19 21:00:00+00|2026-12-20') // before
      .mockReturnValueOnce('1') // the UPDATE moved one row
      .mockReturnValueOnce('2026-12-19 21:00:00+00|2026-12-19') // still the old run
      .mockReturnValueOnce('2026-12-19 21:00:02+00|2026-12-20'); // recalculated
    await awaitMostSoldRun(5_000, 1);
    expect(sqlOf(1)).toContain(`UPDATE ${schema}.most_sold_runs SET business_date = business_date - 1`);
    expect(vi.mocked(execFileSync)).toHaveBeenCalledTimes(4);
  });

  it('fails after its bound when the run never happens, and when the UPDATE moves no single row', async () => {
    vi.mocked(execFileSync).mockReturnValueOnce('2026-12-19 21:00:00+00|2026-12-20').mockReturnValueOnce('1')
      .mockReturnValue('2026-12-19 21:00:00+00|2026-12-19');
    await expect(awaitMostSoldRun(20, 5)).rejects.toThrow(/did not recalculate within 20 ms/);
    vi.mocked(execFileSync).mockReset();
    vi.mocked(execFileSync).mockReturnValueOnce('2026-12-19 21:00:00+00|2026-12-20').mockReturnValueOnce('0');
    await expect(awaitMostSoldRun(20, 5)).rejects.toThrow(/no single run row/);
  });
});

describe('E2E-49-05 holdMostSoldProductsLock', () => {
  /** A stand-in `psql` child that prints the readiness marker once the lock statement is written. */
  function fakeChild() {
    const child = Object.assign(new EventEmitter(), {
      stdout: new EventEmitter(), stderr: new EventEmitter(), kill: vi.fn(),
      stdin: Object.assign(new EventEmitter(), { write: vi.fn(), end: vi.fn() }),
    });
    child.stdin.write.mockImplementation(() => { queueMicrotask(() => child.stdout.emit('data', Buffer.from('most-sold-lock-ready\n'))); });
    child.stdin.end.mockImplementation(() => { queueMicrotask(() => child.emit('close', 0)); });
    vi.mocked(spawn).mockReturnValue(child as never);
    return child;
  }

  it('takes SHARE MODE on this run\'s most_sold_products only, runs the action, then rolls back and reaps the child', async () => {
    const child = fakeChild();
    await expect(holdMostSoldProductsLock(async () => 'done')).resolves.toBe('done');
    const sent = String(child.stdin.write.mock.calls[0][0]);
    expect(sent).toContain(`LOCK TABLE ${schema}.most_sold_products IN SHARE MODE`);
    expect(sent).not.toContain('most_sold_runs');
    expect(String(child.stdin.end.mock.calls[0][0])).toContain('ROLLBACK;');
    expect(vi.mocked(spawn).mock.calls[0][1]).toEqual(expect.arrayContaining(['-h', '127.0.0.1', '-p', '55433', '-d', 'medi_wish_test']));
  });

  it('still rolls back when the action throws', async () => {
    const child = fakeChild();
    await expect(holdMostSoldProductsLock(async () => { throw new Error('boom'); })).rejects.toThrow('boom');
    expect(child.stdin.end).toHaveBeenCalledTimes(1);
  });

  it('refuses a remote or unexpected database before spawning anything', async () => {
    vi.stubEnv('TEST_DB_HOST', 'db.example.test');
    await expect(holdMostSoldProductsLock(async () => 1)).rejects.toThrow(/loopback/);
    vi.stubEnv('TEST_DB_HOST', '127.0.0.1');
    vi.stubEnv('TEST_DB_PORT', '5432');
    await expect(holdMostSoldProductsLock(async () => 1)).rejects.toThrow(/loopback/);
    expect(spawn).not.toHaveBeenCalled();
  });

  it('fails, without running the action, when the lock client reports an error', async () => {
    const child = fakeChild();
    child.stdin.write.mockImplementation(() => { queueMicrotask(() => child.stderr.emit('data', Buffer.from('boom'))); });
    const action = vi.fn();
    await expect(holdMostSoldProductsLock(action)).rejects.toThrow(/lock client failed/);
    expect(action).not.toHaveBeenCalled();
  });
});

describe('E2E-49-05 the API adapter', () => {
  it('answers only the Most Sold read by mode, counts its reads and closes', async () => {
    const adapter = await startMostSoldAdapter();
    try {
      const read = (path = mostSoldRoutes.public) => fetch(adapter.origin + path);
      adapter.mode('empty');
      expect(await (await read()).json()).toEqual({ items: [] });
      adapter.mode('500');
      expect((await read()).status).toBe(500);
      adapter.mode('malformed');
      expect(await (await read()).text()).toBe('not json');
      adapter.mode('wrong-shape');
      expect(await (await read()).json()).toEqual({ items: 'nope' });
      expect(adapter.mostSoldReads()).toBe(4);
      adapter.mode('down');
      await expect(read()).rejects.toThrow();
      expect(adapter.mostSoldReads(), 'a dropped connection is not counted').toBe(4);
    } finally {
      await adapter.close();
    }
  });
});
