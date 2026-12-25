import { EventEmitter } from 'node:events';
import { connect, Socket } from 'node:net';
import { execFileSync, spawn } from 'node:child_process';
import { closeSync, mkdirSync, openSync, readFileSync, rmSync } from 'node:fs';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import startTestApi, {
  apiEnvironment, apiUrl, cachedSiteUrl, checkedTarget, closureSweepSettings, closureSweepVariable, frontendUrl, illustrativeDeliveryFee, psql as executeSql, grantRole, makeSuperAdmin,
  portShift, removeRole, rolledBackSql, sessionStates, tableFingerprints, testNotificationCaptureVariable,
  testSchemaVariable, testStorageVariable,
} from './browser/testApi';

vi.mock('node:child_process', () => ({ execFileSync: vi.fn(), spawn: vi.fn() }));
vi.mock('node:fs', () => ({ openSync: vi.fn(() => 99), closeSync: vi.fn(), mkdirSync: vi.fn(), readFileSync: vi.fn(), rmSync: vi.fn() }));
vi.mock('node:net', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:net')>();
  return { ...actual, connect: vi.fn() };
});

/** Socket outcomes are controlled: setup units never depend on another ticket's occupied port. */
function portProbe(answer: 'connect' | 'error') {
  vi.mocked(connect).mockImplementation(() => {
    const socket = new Socket();
    queueMicrotask(() => answer === 'connect' ? socket.emit('connect')
      : socket.emit('error', new Error('controlled connection refusal')));
    return socket;
  });
}

const psql = vi.mocked(execFileSync);
const sqlSent = () => psql.mock.calls.map(([, , options]) => String((options as { input: string }).input));

/** A child process that exits when killed. */
function fakeApiProcess() {
  vi.mocked(spawn).mockImplementation(() => {
    const child = Object.assign(new EventEmitter(), { kill: () => child.emit('exit', 143) });
    return child as unknown as ReturnType<typeof spawn>;
  });
}

/** Stays pending until the supplied request signal actually aborts, as a listener withholding HTTP headers does. */
function stalledReadiness(): AbortSignal[] {
  const signals: AbortSignal[] = [];
  vi.stubGlobal('fetch', vi.fn((_url: string, options?: RequestInit) => new Promise<Response>((_resolve, reject) => {
    const signal = options?.signal;
    if (signal) {
      signals.push(signal);
      signal.addEventListener('abort', () => reject(new Error('controlled readiness abort')), { once: true });
    }
  })));
  return signals;
}

/**
 * Answers the version check with PostgreSQL 18, the `pg_trgm` check with `trigram` (installed in `public` by default),
 * the migration check with `migrated`, and anything else with ''.
 */
function databaseAnswers(migrated: 't' | 'f', trigram = '1') {
  psql.mockImplementation((_file, _args, options) => {
    const sql = String((options as { input: string }).input);
    if (sql.includes('server_version_num')) return '18';
    if (sql.includes('pg_trgm')) return trigram;
    return sql.includes('databasechangelog') ? migrated : '';
  });
}

/**
 * The run-owned storage namespace and notification capture directory were each removed exactly once, recursively and
 * forcibly, and nothing else was.
 */
function expectDirectoriesRemoved(storage: string | undefined, capture: string | undefined): void {
  const removal = { recursive: true, force: true };
  expect(vi.mocked(rmSync).mock.calls).toEqual([[storage, removal], [capture, removal]]);
}

/** The two run-owned directories of a run whose worker variables are already cleared. */
const ownedStorage = expect.stringMatching(/test-object-storage[\\/]test-browser-[0-9a-f]{12}$/) as unknown as string;
const ownedCapture = expect.stringMatching(/test-notification-capture[\\/]test-browser-[0-9a-f]{12}$/) as unknown as string;

beforeEach(() => {
  vi.stubEnv('TEST_DB_HOST', '127.0.0.1');
  vi.stubEnv('TEST_DB_PORT', '55433');
  vi.mocked(openSync).mockReturnValue(99);
  vi.mocked(readFileSync).mockReturnValue('Started MediWishApplication in 1 second');
  portProbe('error');
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(null, { status: 200 })));
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.resetAllMocks();
});

describe('apiEnvironment', () => {
  it('drops every inherited setting that could redirect the API, and keeps the rest', () => {
    const inherited = {
      SPRING_DATASOURCE_URL: 'jdbc:postgresql://elsewhere/medi_wish_dev',
      SPRING_DATASOURCE_USERNAME: 'other',
      spring_liquibase_url: 'jdbc:postgresql://elsewhere/medi_wish_dev',
      'spring.datasource.password': 'other',
      SPRING_APPLICATION_JSON: '{"spring":{"datasource":{"url":"jdbc:postgresql://elsewhere/x"}}}',
      SPRING_CONFIG_ADDITIONAL_LOCATION: 'file:./elsewhere.yaml',
      DB_NAME: 'medi_wish_dev',
      APP_AUTH_JWT_SECRET: 'inherited',
      APP_ENVIRONMENT: 'production',
      JAVA_TOOL_OPTIONS: '-Dspring.datasource.url=jdbc:postgresql://elsewhere/x',
      JDK_JAVA_OPTIONS: '-Dspring.profiles.active=dev',
      _JAVA_OPTIONS: '-Dspring.profiles.active=dev',
      PATH: 'C:\\bin',
      SystemRoot: 'C:\\Windows',
      JAVA_HOME: 'C:\\java',
    };

    expect(apiEnvironment(inherited)).toEqual({ PATH: 'C:\\bin', SystemRoot: 'C:\\Windows', JAVA_HOME: 'C:\\java' });
  });
});

describe('portShift', () => {
  it.each([[undefined, 0], ['1000', 1000]] as const)(
    'reads %j as a shift of %i', (value, shift) => {
      expect(portShift(value)).toBe(shift);
    });

  it.each(['1001', 'abc', '-1', '1.5'])('refuses %j', (value) => {
    expect(() => portShift(value)).toThrow('MEDI_WISH_TEST_PORT_SHIFT must be a whole number from 0 to 1000');
  });
});

describe('closureSweepSettings (Ticket 47 D13)', () => {
  it.each([[undefined]])('keeps the sweep off for %j and sets no interval', (value) => {
    expect(closureSweepSettings(value)).toEqual({ APP_CLOSURE_SWEEP_ENABLED: 'false' });
  });

  it.each(['P1DT2H3M4.5S', 'PT1S', 'P1D'])(
    'switches the sweep on with the interval %j', (value) => {
      expect(closureSweepSettings(value)).toEqual({ APP_CLOSURE_SWEEP_ENABLED: 'true', APP_CLOSURE_SWEEP_INTERVAL: value });
    });

  it.each([
    'P1DT', 'P0D', '-PT1S', 'PT1S ', `PT${'9'.repeat(60)}S`,
  ])('refuses %j, which is not a positive ISO duration, naming the variable', (value) => {
    expect(() => closureSweepSettings(value)).toThrow(`${closureSweepVariable} must be a positive ISO-8601 duration`);
  });
});

describe('database target safety', () => {
  it.each([
    ['missing host', undefined, '55433'], ['missing port', '127.0.0.1', undefined],
    ['default cluster', '127.0.0.1', '5432'], ['remote cluster', 'db.example.test', '55433'],
    ['deceptive host', '127.0.0.1.example.test', '55433'],
  ])('refuses %s before setup or raw SQL mutates anything', async (_, host, port) => {
    vi.stubEnv('TEST_DB_HOST', host);
    vi.stubEnv('TEST_DB_PORT', port);
    await expect(startTestApi()).rejects.toThrow('explicit loopback TEST_DB_HOST');
    expect(() => executeSql('CREATE ROLE should_never_run;')).toThrow('explicit loopback TEST_DB_HOST');
    expect(psql).not.toHaveBeenCalled();
    expect(connect).not.toHaveBeenCalled();
    expect(spawn).not.toHaveBeenCalled();
    expect(mkdirSync).not.toHaveBeenCalled();
    expect(openSync).not.toHaveBeenCalled();
  });

  it.each([['127.0.0.1', '55432']])(
    'uses the explicitly allowed target %s:%s for SQL', (host, port) => {
      vi.stubEnv('TEST_DB_HOST', host);
      vi.stubEnv('TEST_DB_PORT', port);
      psql.mockReturnValue('18');
      expect(executeSql('SELECT 18;')).toBe('18');
      expect(psql.mock.calls[0]?.[1]).toEqual(expect.arrayContaining(['-h', host, '-p', port, '-d', 'medi_wish_test']));
    });

  it.each(['PGHOSTADDR', 'pgservice'])(
    'does not pass inherited %s to either administrator SQL child', (name) => {
      vi.stubEnv(name, 'hostaddr-redirect');
      vi.stubEnv('PGPASSWORD', 'synthetic-password');
      vi.stubEnv('PSQL', 'controlled-psql');
      vi.stubEnv('TEST_DB_ADMIN', 'test_admin');
      vi.stubEnv(testSchemaVariable, 'mw_browser_0123456789ab');
      psql.mockReturnValue(' 1 ');

      expect(executeSql('SELECT 1;')).toBe('1');
      expect(rolledBackSql('SELECT 1;')).toEqual({ output: '1', error: '' });
      expect(psql).toHaveBeenCalledTimes(2);
      for (const [file, args, options] of psql.mock.calls) {
        expect(file).toBe('controlled-psql');
        expect(args).toEqual(expect.arrayContaining([
          '-h', '127.0.0.1', '-p', '55433', '-U', 'test_admin', '-d', 'medi_wish_test',
        ]));
        const childEnv = (options as { env: NodeJS.ProcessEnv }).env;
        expect(Object.keys(childEnv).some((key) => /^(PGHOSTADDR|PGSERVICE)$/i.test(key))).toBe(false);
        expect(childEnv.PGPASSWORD).toBe('synthetic-password');
      }
      expect(process.env[name]).toBe('hostaddr-redirect');
    });
});

describe('startTestApi', () => {
  it('refuses a healthy foreign API when the owned child never completes startup', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });
    vi.setSystemTime(0);
    databaseAnswers('t');
    vi.mocked(readFileSync).mockReturnValue('Port already in use');
    const child = Object.assign(new EventEmitter(), { kill: vi.fn() });
    vi.mocked(spawn).mockReturnValue(child as unknown as ReturnType<typeof spawn>);
    const pending = startTestApi();
    const failure = expect(pending).rejects.toThrow('The test API exited during startup');
    await vi.advanceTimersByTimeAsync(0);
    const role = process.env[testSchemaVariable];
    const directory = process.env[testStorageVariable];
    const capture = process.env[testNotificationCaptureVariable];
    expect(fetch).not.toHaveBeenCalled();
    child.emit('exit', 1);
    await vi.advanceTimersByTimeAsync(500);
    await failure;
    expect(child.kill).not.toHaveBeenCalled();
    expect(sqlSent().filter((sql) => sql.includes('DROP OWNED'))).toEqual([
      `DROP OWNED BY ${role} CASCADE; REVOKE ALL ON DATABASE medi_wish_test FROM ${role}; DROP ROLE ${role};`,
    ]);
    expectDirectoriesRemoved(directory, capture);
    expect(process.env[testSchemaVariable]).toBeUndefined();
    expect(process.env[testStorageVariable]).toBeUndefined();
    expect(process.env[testNotificationCaptureVariable]).toBeUndefined();
    expect(vi.getTimerCount()).toBe(0);
  });

  it('refuses readiness success after the owned child has exited', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });
    vi.setSystemTime(0);
    databaseAnswers('t');
    const child = Object.assign(new EventEmitter(), { kill: vi.fn() });
    vi.mocked(spawn).mockReturnValue(child as unknown as ReturnType<typeof spawn>);
    let answer: ((response: Response) => void) | undefined;
    vi.mocked(fetch).mockImplementationOnce(() => new Promise<Response>((resolve) => { answer = resolve; }));
    const pending = startTestApi();
    const failure = expect(pending).rejects.toThrow('The test API exited during startup');
    await vi.advanceTimersByTimeAsync(0);
    child.emit('exit', 1);
    await vi.advanceTimersByTimeAsync(0);
    answer?.(new Response(null, { status: 200 }));
    await vi.advanceTimersByTimeAsync(500);
    await failure;
    expect(child.kill).not.toHaveBeenCalled();
    expect(sqlSent().some((sql) => sql.includes('databasechangelog'))).toBe(false);
    expect(sqlSent().filter((sql) => sql.includes('DROP OWNED'))).toHaveLength(1);
    expect(process.env[testSchemaVariable]).toBeUndefined();
    expect(process.env[testStorageVariable]).toBeUndefined();
    expect(vi.getTimerCount()).toBe(0);
  });
  it('refuses to start while another process holds the API port, before touching the database', async () => {
    portProbe('connect');
    await expect(startTestApi()).rejects.toThrow(`${apiUrl} is already in use`);
    expect(connect).toHaveBeenCalledWith(Number(new URL(apiUrl).port), new URL(apiUrl).hostname);
    expect(psql).not.toHaveBeenCalled();
    expect(spawn).not.toHaveBeenCalled();
  });

  it('refuses a cluster whose pg_trgm is missing, before allocating anything', async () => {
    databaseAnswers('t', '0');
    await expect(startTestApi()).rejects.toThrow('Browser tests require pg_trgm in schema public');
    expect(sqlSent()).toHaveLength(2);
    expect(sqlSent()[1]).toContain("e.extname = 'pg_trgm' AND n.nspname = 'public'");
    expect(sqlSent().some((sql) => sql.includes('CREATE ROLE'))).toBe(false);
    expect(mkdirSync).not.toHaveBeenCalled();
    expect(spawn).not.toHaveBeenCalled();
    expect(process.env[testSchemaVariable]).toBeUndefined();
  });

  it('starts the API with the run-owned role and returns a teardown that drops it', async () => {
    databaseAnswers('t');
    fakeApiProcess();

    const stop = await startTestApi();
    const env = vi.mocked(spawn).mock.calls[0]?.[2]?.env;
    const role = env?.DB_USERNAME;
    expect(role).toMatch(/^mw_browser_[0-9a-f]{12}$/);
    expect(env).toMatchObject({ DB_NAME: 'medi_wish_test', SPRING_PROFILES_ACTIVE: 'test' });
    expect(Buffer.from(String(env?.APP_AUTH_JWT_SECRET), 'base64')).toHaveLength(32);
    expect(env?.[testSchemaVariable]).toBeUndefined();
    expect(process.env[testSchemaVariable]).toBe(role);
    expect(sqlSent().at(-1)).toBe(`SELECT to_regclass('${role}.databasechangelog') IS NOT NULL`);
    const directory = process.env[testStorageVariable];
    expect(env?.APP_STORAGE_PROVIDER).toBe('local');
    expect(path.isAbsolute(String(env?.APP_STORAGE_LOCAL_ROOT))).toBe(true);
    expect(env?.APP_STORAGE_NAMESPACE).toBe(`test-browser-${String(role).slice('mw_browser_'.length)}`);
    // Ticket 25: the API refuses to start without a Delivery Fee; the run sets only the illustrative one.
    expect(illustrativeDeliveryFee).toBe('17.25');
    expect(env?.APP_CHECKOUT_DELIVERY_FEE).toBe(illustrativeDeliveryFee);
    // Ticket 30: the run's one client address shares the guest lookup limiter, so its per-client bucket is raised.
    expect(env?.APP_GUEST_ORDERS_LOOKUP_PER_CLIENT).toBe('1000');
    // Ticket 77: so are the per-address auth limits; the per-identifier sign-in limit keeps its default.
    expect(env).toMatchObject({
      APP_AUTH_SIGN_IN_PER_CLIENT: '1000',
      APP_AUTH_REGISTRATION_PER_CLIENT: '1000',
      APP_AUTH_RECOVERY_PER_CLIENT: '1000',
    });
    expect(env?.APP_AUTH_SIGN_IN_PER_IDENTIFIER_AND_CLIENT).toBeUndefined();
    // Ticket 78: and the guest placement limits per address and per mobile; the per-browser limit keeps its default.
    expect(env).toMatchObject({
      APP_CHECKOUT_GUEST_PLACEMENT_PER_CLIENT: '1000',
      APP_CHECKOUT_GUEST_PLACEMENT_PER_MOBILE: '1000',
    });
    expect(env?.APP_CHECKOUT_GUEST_PLACEMENT_PER_BROWSER).toBeUndefined();
    // Ticket 49: the Most Sold run is due at midnight and checked every second, so a back-dated run is seen at once.
    expect(env?.APP_MOST_SOLD_RUN_AT).toBe('00:00');
    expect(env?.APP_MOST_SOLD_CHECK_INTERVAL).toBe('PT1S');
    expect(directory).toBe(path.join(String(env?.APP_STORAGE_LOCAL_ROOT), String(env?.APP_STORAGE_NAMESPACE)));
    expect(env?.[testStorageVariable]).toBeUndefined();
    // The shifted port and the shifted sites of the CORS list.
    expect(env?.SERVER_PORT).toBe(new URL(apiUrl).port);
    expect(env?.APP_CORS_ALLOWED_ORIGINS).toBe(`${frontendUrl},${cachedSiteUrl}`);
    const capture = process.env[testNotificationCaptureVariable];
    // Ticket 26: `apiEnvironment` drops inherited `APP_*`, so the run sets every notification setting the API needs.
    expect(env?.APP_NOTIFICATIONS_PROVIDER).toBe('capture');
    expect(env?.APP_NOTIFICATIONS_POLL_INTERVAL).toBe('PT0.5S');
    expect(env?.APP_NOTIFICATIONS_CAPTURE_DIRECTORY).toBe(capture);
    expect(capture).toBe(path.join(path.dirname(String(env?.APP_STORAGE_LOCAL_ROOT)), 'test-notification-capture',
      String(env?.APP_STORAGE_NAMESPACE)));
    expect(path.isAbsolute(String(capture))).toBe(true);
    expect(env?.[testNotificationCaptureVariable]).toBeUndefined();
    // Both run-owned directories are created before the spawn.
    expect(vi.mocked(mkdirSync).mock.calls).toEqual([[directory, { recursive: true }], [capture, { recursive: true }]]);
    expect(vi.mocked(mkdirSync).mock.invocationCallOrder[1])
      .toBeLessThan(vi.mocked(spawn).mock.invocationCallOrder[0] ?? 0);
    expect(rmSync).not.toHaveBeenCalled();

    await stop();
    expect(sqlSent().at(-1)).toContain(`DROP ROLE ${role};`);
    expect(process.env[testSchemaVariable]).toBeUndefined();
    expect(process.env[testStorageVariable]).toBeUndefined();
    expect(process.env[testNotificationCaptureVariable]).toBeUndefined();
    expectDirectoriesRemoved(directory, capture);
  });

  it('U-54-04 starts the API with only the run identity, sweep and language settings, whatever APP_* the shell holds', async () => {
    vi.stubEnv('APP_ENVIRONMENT', 'production');
    vi.stubEnv('APP_CLOSURE_SWEEP_ENABLED', 'true');
    vi.stubEnv('APP_CLOSURE_SWEEP_INTERVAL', 'PT1S');
    vi.stubEnv('APP_I18N_DEFAULT_LOCALE', 'bn');
    // Neither opt-in may depend on the developer's shell.
    vi.stubEnv(closureSweepVariable, '');
    vi.stubEnv('MEDI_WISH_TEST_API_LOCALE', undefined);
    databaseAnswers('t');
    fakeApiProcess();

    const stop = await startTestApi();
    try {
      const env = vi.mocked(spawn).mock.calls[0]?.[2]?.env;
      // Ticket 54: the API refuses to start without an identity, and the harness is always `testing` (decision D1).
      expect(env?.APP_ENVIRONMENT).toBe('testing');
      expect(Object.keys(env ?? {}).filter((name) => /^app_environment$/i.test(name))).toEqual(['APP_ENVIRONMENT']);
      expect(process.env.APP_ENVIRONMENT).toBe('production');
      expect(env?.APP_CLOSURE_SWEEP_ENABLED).toBe('false');
      expect(env?.APP_CLOSURE_SWEEP_INTERVAL).toBeUndefined();
      expect(Object.keys(env ?? {}).filter((name) => /^app_closure_sweep/i.test(name))).toEqual(['APP_CLOSURE_SWEEP_ENABLED']);
      // Ticket 65: `apiEnvironment` drops the inherited `APP_*`, so the run's own pin is the only source.
      expect(env?.APP_I18N_DEFAULT_LOCALE).toBe('en');
    } finally {
      await stop();
    }
  });

  it('passes the test-only closure sweep and Bangla opt-ins to the API', async () => {
    vi.stubEnv(closureSweepVariable, 'PT1S');
    vi.stubEnv('MEDI_WISH_TEST_API_LOCALE', 'bn');
    vi.stubEnv('APP_I18N_DEFAULT_LOCALE', 'en');
    databaseAnswers('t');
    fakeApiProcess();

    const stop = await startTestApi();
    try {
      const env = vi.mocked(spawn).mock.calls[0]?.[2]?.env;
      expect(env?.APP_CLOSURE_SWEEP_ENABLED).toBe('true');
      expect(env?.APP_CLOSURE_SWEEP_INTERVAL).toBe('PT1S');
      expect(env?.APP_I18N_DEFAULT_LOCALE).toBe('bn');
    } finally {
      await stop();
    }
  });

  it('refuses the opt-in "PT0S" before the port, the database or the process is touched', async () => {
    vi.stubEnv(closureSweepVariable, 'PT0S');
    databaseAnswers('t');
    fakeApiProcess();

    await expect(startTestApi()).rejects.toThrow(`${closureSweepVariable} must be a positive ISO-8601 duration`);
    expect(connect).not.toHaveBeenCalled();
    expect(psql).not.toHaveBeenCalled();
    expect(mkdirSync).not.toHaveBeenCalled();
    expect(spawn).not.toHaveBeenCalled();
    expect(process.env[testSchemaVariable]).toBeUndefined();
  });

  it('Ticket 65 U-F14: refuses the knob "fr" before the port, the database or the process is touched', async () => {
    vi.stubEnv('MEDI_WISH_TEST_API_LOCALE', 'fr');
    databaseAnswers('t');
    fakeApiProcess();

    // A start that wrongly succeeds is stopped, so its run-owned state (the schema and capture variables) cannot leak
    // into the cases that follow and fail them instead of this one.
    let started: (() => Promise<void>) | undefined;
    try {
      await expect(startTestApi().then((stop) => { started = stop; })).rejects.toThrow('MEDI_WISH_TEST_API_LOCALE');
      expect(connect).not.toHaveBeenCalled();
      expect(psql).not.toHaveBeenCalled();
      expect(spawn).not.toHaveBeenCalled();
    } finally {
      await started?.();
    }
  });

  it('aborts stalled readiness at the total deadline and cleans owned resources only after the child exits', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });
    vi.setSystemTime(0);
    databaseAnswers('t');
    const child = Object.assign(new EventEmitter(), { kill: vi.fn() });
    vi.mocked(spawn).mockReturnValue(child as unknown as ReturnType<typeof spawn>);
    const signals = stalledReadiness();
    const pending = startTestApi();
    const failure = expect(pending).rejects.toThrow('The test API was not ready within 120 seconds');
    await vi.advanceTimersByTimeAsync(0);
    const role = process.env[testSchemaVariable];
    const directory = process.env[testStorageVariable];
    const capture = process.env[testNotificationCaptureVariable];
    expect(signals).toHaveLength(1);
    expect(signals[0]?.aborted).toBe(false);
    await vi.advanceTimersByTimeAsync(5_000);
    expect(signals[0]?.aborted).toBe(true);
    expect(child.kill).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(115_000);
    expect(Date.now()).toBe(120_000);
    expect(signals.length).toBeGreaterThan(1);
    expect(signals.every((signal) => signal.aborted)).toBe(true);
    expect(child.kill).toHaveBeenCalledExactlyOnceWith();
    // Teardown must await the child exit before dropping its database or storage resources.
    expect(sqlSent().some((sql) => sql.includes('DROP OWNED'))).toBe(false);
    expect(closeSync).not.toHaveBeenCalled();
    expect(rmSync).not.toHaveBeenCalled();
    child.emit('exit', 143);
    await failure;
    expect(sqlSent().filter((sql) => sql.includes('DROP OWNED'))).toEqual([
      `DROP OWNED BY ${role} CASCADE; REVOKE ALL ON DATABASE medi_wish_test FROM ${role}; DROP ROLE ${role};`,
    ]);
    expect(closeSync).toHaveBeenCalledExactlyOnceWith(99);
    expect(vi.mocked(mkdirSync).mock.calls).toEqual([[directory, { recursive: true }], [capture, { recursive: true }]]);
    expectDirectoriesRemoved(directory, capture);
    expect(process.env[testSchemaVariable]).toBeUndefined();
    expect(process.env[testStorageVariable]).toBeUndefined();
    expect(process.env[testNotificationCaptureVariable]).toBeUndefined();
    expect(vi.getTimerCount()).toBe(0);
  });

  it('keeps role, grant and schema allocation in one transaction when SQL allocation fails', async () => {
    const failure = new Error('controlled SQL allocation failure');
    psql.mockImplementation((_file, _args, options) => {
      const sql = String((options as { input: string }).input);
      if (sql.includes('server_version_num')) return '18';
      if (sql.includes('pg_trgm')) return '1';
      throw failure;
    });

    await expect(startTestApi()).rejects.toThrow(failure);
    const allocation = sqlSent()[2];
    // Real PostgreSQL rollback is checked separately; these units enforce the fixture boundary and fail-fast path.
    expect(allocation).toMatch(/^BEGIN; CREATE ROLE mw_browser_[0-9a-f]{12} LOGIN /);
    expect(allocation).toMatch(/; GRANT CONNECT ON DATABASE medi_wish_test TO mw_browser_[0-9a-f]{12}; /);
    expect(allocation).toMatch(/CREATE SCHEMA (mw_browser_[0-9a-f]{12}) AUTHORIZATION \1; COMMIT;$/);
    expect(psql).toHaveBeenCalledTimes(3);
    expect(mkdirSync).not.toHaveBeenCalled();
    expect(openSync).not.toHaveBeenCalled();
    expect(spawn).not.toHaveBeenCalled();
    expect(rmSync).not.toHaveBeenCalled();
    expect(process.env[testSchemaVariable]).toBeUndefined();
    expect(process.env[testStorageVariable]).toBeUndefined();
  });

  it("drops the run-owned role when the ready API has not migrated this run's schema", async () => {
    databaseAnswers('f');
    fakeApiProcess();

    await expect(startTestApi()).rejects.toThrow("did not migrate this run's schema");
    expect(sqlSent().at(-1)).toMatch(/DROP OWNED BY mw_browser_[0-9a-f]{12} CASCADE; .* DROP ROLE mw_browser_[0-9a-f]{12};/);
    expectDirectoriesRemoved(ownedStorage, ownedCapture);
    expect(process.env[testStorageVariable]).toBeUndefined();
    expect(process.env[testNotificationCaptureVariable]).toBeUndefined();
  });

  it.each(['capture directory', 'spawn'] as const)('cleans the owned resources when %s creation throws', async (stage) => {
    databaseAnswers('t');
    const failure = new Error('controlled allocation failure');
    if (stage === 'capture directory') {
      vi.mocked(mkdirSync).mockImplementationOnce(() => undefined).mockImplementationOnce(() => { throw failure; });
    }
    if (stage === 'spawn') vi.mocked(spawn).mockImplementationOnce(() => { throw failure; });
    await expect(startTestApi()).rejects.toThrow(failure);
    expect(sqlSent().at(-1)).toMatch(/DROP ROLE mw_browser_[0-9a-f]{12};/);
    expectDirectoriesRemoved(ownedStorage, ownedCapture);
    if (stage === 'capture directory') {
      expect(vi.mocked(mkdirSync).mock.calls).toEqual([[ownedStorage, { recursive: true }], [ownedCapture, { recursive: true }]]);
      expect(openSync).not.toHaveBeenCalled();
    }
    if (stage === 'capture directory') expect(spawn).not.toHaveBeenCalled();
    expect(process.env[testStorageVariable]).toBeUndefined();
    expect(process.env[testNotificationCaptureVariable]).toBeUndefined();
  });

  it('removes only the owned directories even when database teardown fails', async () => {
    databaseAnswers('t');
    fakeApiProcess();
    const stop = await startTestApi();
    const directory = process.env[testStorageVariable];
    const capture = process.env[testNotificationCaptureVariable];
    psql.mockImplementationOnce(() => { throw new Error('controlled teardown failure'); });
    await expect(stop()).rejects.toThrow('controlled teardown failure');
    expectDirectoriesRemoved(directory, capture);
    expect(process.env[testStorageVariable]).toBeUndefined();
    expect(process.env[testNotificationCaptureVariable]).toBeUndefined();
  });

  it('still removes the capture directory when removing the storage namespace fails', async () => {
    databaseAnswers('t');
    fakeApiProcess();
    const stop = await startTestApi();
    const directory = process.env[testStorageVariable];
    const capture = process.env[testNotificationCaptureVariable];
    vi.mocked(rmSync).mockImplementationOnce(() => { throw new Error('controlled removal failure'); });
    await expect(stop()).rejects.toThrow('controlled removal failure');
    expectDirectoriesRemoved(directory, capture);
  });
});

describe('the other SQL helpers', () => {
  const schema = 'mw_browser_0123456789ab';
  const user = 'journey.cafe01';
  beforeEach(() => { vi.stubEnv(testSchemaVariable, schema); });
  afterEach(() => { vi.unstubAllEnvs(); });

  describe('checkedTarget', () => {
    it("returns the run's schema, with or without a username to check", () => {
      expect(checkedTarget('helper')).toBe(schema);
      expect(checkedTarget('helper', user)).toBe(schema);
    });

    it.each([
      ['a schema that is not a run schema', 'public', undefined, 'helper needs the schema'],
      ['a run schema with a wrong suffix', 'mw_browser_0123456789AB', undefined, 'helper needs the schema'],
      ['a username with a quote', schema, "x' OR '1'='1", 'helper accepts only synthetic usernames'],
      ['an upper-case username', schema, 'Name', 'helper accepts only synthetic usernames'],
      ['a too-short username', schema, 'ab', 'helper accepts only synthetic usernames'],
      ['a too-long username', schema, 'a'.repeat(51), 'helper accepts only synthetic usernames'],
    ])('refuses %s, naming the helper', (_, value, username, message) => {
      vi.stubEnv(testSchemaVariable, value);

      expect(() => checkedTarget('helper', username)).toThrow(message);
    });
  });

  it('role helpers fail when no User or role matched', () => {
    psql.mockReturnValue('');

    expect(() => grantRole(user, 'ADMIN')).toThrow(`No User ${user}`);
    expect(() => removeRole(user, 'ADMIN')).toThrow(`User ${user} does not hold ADMIN`);
    expect(() => makeSuperAdmin(user)).toThrow(`No User ${user} to make Super Admin`);
  });

  describe('tableFingerprints', () => {
    it("fingerprints every table of the run's schema except the excluded ones", () => {
      // The worker writes notification_deliveries (Ticket 26) and the nightly run rewrites the Most Sold tables (Ticket 49)
      // on their own clock, so those are always left out.
      psql.mockReturnValueOnce('most_sold_products\nmost_sold_runs\nnotification_deliveries\nusers\nuser_sessions\nflyway_history\n')
        .mockReturnValueOnce('{"users":"2:abc","user_sessions":"0:"}');

      expect(tableFingerprints(['flyway_history'])).toEqual({ users: '2:abc', user_sessions: '0:' });

      const [tables, fingerprints] = sqlSent();
      expect(tables).toBe(`SELECT table_name FROM information_schema.tables WHERE table_schema = '${schema}'`
        + " AND table_type = 'BASE TABLE' ORDER BY table_name;");
      const each = (table: string) => `SELECT '${table}' AS t, (SELECT count(*) || ':'`
        + ` || coalesce(md5(string_agg(x::text, '|' ORDER BY x::text)), '') FROM ${schema}.${table} x) AS v`;
      expect(fingerprints).toBe(`SELECT json_object_agg(t, v) FROM (${each('users')} UNION ALL`
        + ` ${each('user_sessions')}) fingerprints;`);
    });

    it('fails when every table is excluded', () => {
      psql.mockReturnValue('users\n');

      expect(() => tableFingerprints(['users'])).toThrow('No tables to fingerprint');
      expect(psql).toHaveBeenCalledTimes(1);
    });

    it('refuses a table name that could change the SQL, before fingerprinting', () => {
      psql.mockReturnValue('users\nbad; DROP TABLE users\n');

      expect(() => tableFingerprints([])).toThrow('Unexpected table name');
      expect(psql).toHaveBeenCalledTimes(1);
    });
  });

  describe('rolledBackSql', () => {
    it("wraps the SQL in a transaction on the run's schema that is always rolled back", () => {
      psql.mockReturnValue('  1\n');

      expect(rolledBackSql('SELECT 1;')).toEqual({ output: '1', error: '' });
      expect(sqlSent()).toEqual([`BEGIN;\nSET LOCAL search_path TO ${schema};\nSELECT 1;\nROLLBACK;\n`]);
    });

    it("returns PostgreSQL's refusal and the output printed before it instead of throwing", () => {
      psql.mockImplementation(() => {
        throw Object.assign(new Error('psql exited with 3'), {
          stdout: 'before\n', stderr: 'ERROR:  new row violates check constraint "ck_products_active_priced"\n',
        });
      });

      expect(rolledBackSql('UPDATE products SET active = true;')).toEqual({
        output: 'before', error: 'ERROR:  new row violates check constraint "ck_products_active_priced"',
      });
    });

    it('rethrows a failure that has no PostgreSQL error text, such as a missing psql', () => {
      const missing = Object.assign(new Error('spawn psql ENOENT'), { stdout: '', stderr: '' });
      psql.mockImplementation(() => { throw missing; });

      expect(() => rolledBackSql('SELECT 1;')).toThrow(missing);
    });
  });

  it('every SQL helper refuses a foreign schema and an unsafe username before psql', () => {
    for (const [helper, call, takesUsername] of [
      ['grantRole', (name: string) => grantRole(name, 'ADMIN'), true],
      ['removeRole', (name: string) => removeRole(name, 'ADMIN'), true],
      ['makeSuperAdmin', (name: string) => makeSuperAdmin(name), true],
      ['sessionStates', (name: string) => sessionStates(name), true],
      ['tableFingerprints', () => tableFingerprints([]), false],
      ['rolledBackSql', () => rolledBackSql('SELECT 1;'), false],
    ] as const) {
      vi.stubEnv(testSchemaVariable, schema);
      if (takesUsername) {
        expect(() => call("x'; DROP TABLE users; --"), helper).toThrow(`${helper} accepts only synthetic usernames`);
      }
      for (const foreign of [undefined, 'public']) {
        vi.stubEnv(testSchemaVariable, foreign);
        expect(() => call(user), helper).toThrow(`${helper} needs the schema`);
      }
    }
    expect(psql).not.toHaveBeenCalled();
  });
});
