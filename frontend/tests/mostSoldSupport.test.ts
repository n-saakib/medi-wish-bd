import { execFileSync, spawn } from 'node:child_process';
import { EventEmitter } from 'node:events';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  awaitMostSoldRun, checkPublicBody, checkStaffBody, expectParity, holdMostSoldProductsLock, makeMostSoldRunDue,
  mostSoldRoutes, startMostSoldAdapter,
} from './browser/mostSoldSupport';
import { testSchemaVariable } from './browser/testApi';
import contract from './fixtures/mostSoldContract.json';

// E2E-49-05 (U-F5): the Ticket 49 browser specs trust these helpers to say what a Most Sold body must look like, to force and
// await one real run, to hold a table lock and to stand in for the API. A shape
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
  it('accepts the public contract bodies and returns the cards', () => {
    expect(checkPublicBody(contract.public.calculated)).toHaveLength(3);
    expect(checkPublicBody(contract.public.empty)).toEqual([]);
  });

  it('refuses a public body wrong in any one check', () => {
    for (const [what, change] of [
      ['units on a card', (body: { items: Record<string, unknown>[] }) => { body.items[0].units = 5; }],
      ['an extra top-level key', (body: Record<string, unknown>) => { body.total = 3; }],
      ['a duplicated card', (body: { items: unknown[] }) => { body.items.push(body.items[0]); }],
      ['more than ten cards', (body: { items: unknown[] }) => { body.items = Array.from({ length: 11 }, (_, index) => ({ ...(body.items[0] as object), id: `7d1c3a90-2b8e-4c7f-9e11-0a4b5c6d7e${String(index).padStart(2, '0')}` })); }],
      ['items that are not an array', (body: Record<string, unknown>) => { body.items = 'x'; }],
    ] as const) {
      const body = copy(contract.public.calculated);
      (change as (body: unknown) => void)(body);
      expect(() => checkPublicBody(body), what).toThrow();
    }
  });

  it('accepts every staff contract body, including never calculated', () => {
    for (const body of Object.values(contract.staff)) expect(checkStaffBody(body)).toEqual(body);
  });

  it('refuses a staff body wrong in any one check', () => {
    for (const [what, body] of [
      ['keys in another order', { items: staff.items, calculatedAt: staff.calculatedAt, windowStart: staff.windowStart, windowEnd: staff.windowEnd }],
      ['only calculatedAt null', { ...staff, calculatedAt: null }],
      ['a window of 29 days', { ...staff, windowStart: '2026-11-21' }],
      ['units that rise', { ...staff, items: [staff.items[1], staff.items[0]] }],
      // One-row bodies, so that the order check cannot be what fails.
      ['zero units', { ...staff, items: [{ ...staff.items[0], units: 0 }] }],
      ['fractional units', { ...staff, items: [{ ...staff.items[0], units: 1.5 }] }],
      ['a row key more', { ...staff, items: [{ ...staff.items[0], price: '1.00' }] }],
      ['a never-calculated body with items', { ...contract.staff.neverCalculated, items: staff.items }],
      ['eleven rows', { ...staff, items: Array.from({ length: 11 }, (_, index) => ({ ...staff.items[0], productId: `7d1c3a90-2b8e-4c7f-9e11-0a4b5c6d7e${String(index).padStart(2, '0')}` })) }],
      ['a repeated Product', { ...staff, items: [staff.items[1], staff.items[1]] }],
    ] as const) {
      expect(() => checkStaffBody(body), what).toThrow();
    }
  });

  it('checks parity of the public cards against the staff rows, by id and name in order', () => {
    expect(() => expectParity(contract.public.calculated.items as never, staff as never)).not.toThrow();
    expect(() => expectParity([...contract.public.calculated.items].reverse() as never, staff as never)).toThrow();
    expect(() => expectParity(contract.public.calculated.items.slice(0, 2) as never, staff as never)).toThrow();
  });
});

describe('E2E-49-05 run row helpers', () => {
  it('refuses to reset a never-calculated row and sends no UPDATE', async () => {
    vi.mocked(execFileSync).mockReturnValue('');
    await expect(awaitMostSoldRun(1_000)).rejects.toThrow(/never-calculated/);
    expect(vi.mocked(execFileSync).mock.calls.map((call) => (call[2] as { input: string }).input).some((sql) => /UPDATE/.test(sql))).toBe(false);
    expect(() => makeMostSoldRunDue()).toThrow(/never-calculated/);
  });

  it('fails after its bound when the run never happens, and when the UPDATE moves no single row', async () => {
    // A run that happens: the business date is set back one day once, then computed_at is polled until it changes.
    vi.mocked(execFileSync)
      .mockReturnValueOnce('2026-12-19 21:00:00+00|2026-12-20') // before
      .mockReturnValueOnce('1') // the UPDATE moved one row
      .mockReturnValueOnce('2026-12-19 21:00:00+00|2026-12-19') // still the old run
      .mockReturnValueOnce('2026-12-19 21:00:02+00|2026-12-20'); // recalculated
    await awaitMostSoldRun(5_000, 1);
    expect(sqlOf(1)).toContain(`UPDATE ${schema}.most_sold_runs SET business_date = business_date - 1`);
    expect(vi.mocked(execFileSync)).toHaveBeenCalledTimes(4);
    vi.mocked(execFileSync).mockReset();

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
