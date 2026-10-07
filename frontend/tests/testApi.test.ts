import { EventEmitter, getEventListeners } from 'node:events';
import { connect } from 'node:net';
import { execFileSync, spawn } from 'node:child_process';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import startTestApi, { apiEnvironment, apiUrl, grantRole, testSchemaVariable } from './browser/testApi';

vi.mock('node:child_process', () => ({ execFileSync: vi.fn(), spawn: vi.fn() }));
vi.mock('node:fs', () => ({ openSync: vi.fn(() => 99), closeSync: vi.fn() }));
vi.mock('node:net', () => ({ connect: vi.fn() }));

/** The port probe completes through the same socket events as node:net, without connecting to a real server. */
function fakePortConnection(listening = false) {
  const socket = Object.assign(new EventEmitter(), { destroy: vi.fn() });
  vi.mocked(connect).mockImplementation(() => {
    queueMicrotask(() => {
      if (listening) socket.emit('connect');
      else socket.emit('error', Object.assign(new Error('connect ECONNREFUSED'), { code: 'ECONNREFUSED' }));
    });
    return socket as unknown as ReturnType<typeof connect>;
  });
  return socket;
}

let portSocket: ReturnType<typeof fakePortConnection>;
const psql = vi.mocked(execFileSync);
const sqlSent = () => psql.mock.calls.map(([, , options]) => String((options as { input: string }).input));

/** A child process that exits when killed, or at once when `exitsAtStartup`. */
function fakeApiProcess(exitsAtStartup: boolean) {
  vi.mocked(spawn).mockImplementation(() => {
    const child = Object.assign(new EventEmitter(), { kill: () => child.emit('exit', 143) });
    if (exitsAtStartup) setTimeout(() => child.emit('exit', 1), 0);
    return child as unknown as ReturnType<typeof spawn>;
  });
}

/** Answers the version check with PostgreSQL 18, the migration check with `migrated`, and anything else with ''. */
function databaseAnswers(migrated: 't' | 'f') {
  psql.mockImplementation((_file, _args, options) => {
    const sql = String((options as { input: string }).input);
    if (sql.includes('server_version_num')) return '18';
    return sql.includes('databasechangelog') ? migrated : '';
  });
}

beforeEach(() => {
  portSocket = fakePortConnection();
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(null, { status: 200 })));
});

afterEach(() => {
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

describe('startTestApi', () => {
  it('refuses to start while another process holds the API port, before touching the database', async () => {
    portSocket = fakePortConnection(true);

    await expect(startTestApi()).rejects.toThrow(`${apiUrl} is already in use`);
    expect(connect).toHaveBeenCalledWith(Number(new URL(apiUrl).port), new URL(apiUrl).hostname);
    expect(portSocket.destroy).toHaveBeenCalledOnce();
    expect(psql).not.toHaveBeenCalled();
    expect(spawn).not.toHaveBeenCalled();
  });

  it('starts the API with the run-owned role and returns a teardown that drops it', async () => {
    databaseAnswers('t');
    fakeApiProcess(false);

    const stop = await startTestApi();
    expect(connect).toHaveBeenCalledWith(Number(new URL(apiUrl).port), new URL(apiUrl).hostname);
    expect(portSocket.destroy).toHaveBeenCalledOnce();
    const env = vi.mocked(spawn).mock.calls[0]?.[2]?.env;
    const role = env?.DB_USERNAME;
    expect(role).toMatch(/^mw_browser_[0-9a-f]{12}$/);
    expect(env).toMatchObject({ DB_NAME: 'medi_wish_test', SPRING_PROFILES_ACTIVE: 'test' });
    expect(Buffer.from(String(env?.APP_AUTH_MFA_SECRET_KEY), 'base64')).toHaveLength(32);
    expect(env?.APP_AUTH_MFA_SECRET_KEY).not.toBe(env?.APP_AUTH_JWT_SECRET);
    expect(env?.[testSchemaVariable]).toBeUndefined();
    expect(process.env[testSchemaVariable]).toBe(role);
    expect(sqlSent().at(-1)).toBe(`SELECT to_regclass('${role}.databasechangelog') IS NOT NULL`);

    await stop();
    expect(sqlSent().at(-1)).toContain(`DROP ROLE ${role};`);
    expect(process.env[testSchemaVariable]).toBeUndefined();
  });

  it('refuses allocation when the runner was cancelled before setup loaded', async () => {
    databaseAnswers('t');
    fakeApiProcess(false);
    vi.stubEnv('MEDI_WISH_BROWSER_CANCELLED', '1');
    let stop: (() => Promise<void>) | undefined;
    try {
      const starting = startTestApi();
      stop = await starting.catch(() => undefined);
      await expect(starting).rejects.toThrow('cancelled during startup');
      expect(psql).not.toHaveBeenCalled();
      expect(spawn).not.toHaveBeenCalled();
      expect(getEventListeners(process, 'medi-wish-browser-cancel')).toHaveLength(0);
    } finally {
      await stop?.();
      vi.unstubAllEnvs();
    }
  });

  it('refuses allocation when cancelled during the initial port probe', async () => {
    databaseAnswers('t');
    fakeApiProcess(false);
    const socket = Object.assign(new EventEmitter(), { destroy: vi.fn() });
    vi.mocked(connect).mockReturnValue(socket as unknown as ReturnType<typeof connect>);
    const starting = startTestApi();
    let stop: (() => Promise<void>) | undefined;
    try {
      const cleanup = getEventListeners(process, 'medi-wish-browser-cancel');
      expect(cleanup).toHaveLength(1);
      await Promise.all(cleanup.map(listener => listener()));
      socket.emit('error', new Error('connection refused'));
      await expect(starting).rejects.toThrow('cancelled during startup');
      expect(psql).not.toHaveBeenCalled();
      expect(spawn).not.toHaveBeenCalled();
      expect(socket.destroy).toHaveBeenCalledOnce();
      expect(getEventListeners(process, 'medi-wish-browser-cancel')).toHaveLength(0);
    } finally {
      if (socket.listenerCount('error')) socket.emit('error', new Error('connection refused'));
      stop = await starting.catch(() => undefined);
      await stop?.();
    }
  });
  it('releases the API and role when cancellation arrives before readiness returns', async () => {
    databaseAnswers('t');
    fakeApiProcess(false);
    let ready!: (response: Response) => void;
    vi.stubGlobal('fetch', vi.fn(() => new Promise<Response>(resolve => { ready = resolve; })));
    const starting = startTestApi();
    let stop: (() => Promise<void>) | undefined;
    try {
      await vi.waitFor(() => expect(spawn).toHaveBeenCalledOnce());
      const cleanup = getEventListeners(process, 'medi-wish-browser-cancel');
      expect(cleanup).toHaveLength(1);
      await Promise.all(cleanup.map(listener => listener()));
      expect(sqlSent().at(-1)).toMatch(/DROP ROLE mw_browser_[0-9a-f]{12};/);
      expect(process.env[testSchemaVariable]).toBeUndefined();
      ready(new Response(null, { status: 200 }));
      await expect(starting).rejects.toThrow('cancelled during startup');
      expect(sqlSent().filter(sql => sql.includes('DROP ROLE'))).toHaveLength(1);
      expect(getEventListeners(process, 'medi-wish-browser-cancel')).toHaveLength(0);
    } finally {
      ready(new Response(null, { status: 200 }));
      stop = await starting.catch(() => undefined);
      await stop?.();
    }
  });
  it('replaces an inherited MFA key with its own', async () => {
    databaseAnswers('t');
    fakeApiProcess(false);
    vi.stubEnv('APP_AUTH_MFA_SECRET_KEY', 'inherited');

    const stop = await startTestApi();
    const key = vi.mocked(spawn).mock.calls[0]?.[2]?.env?.APP_AUTH_MFA_SECRET_KEY;
    await stop();
    vi.unstubAllEnvs();

    expect(key).not.toBe('inherited');
    expect(Buffer.from(String(key), 'base64')).toHaveLength(32);
  });

  it.each([
    ['the API exits during startup', true, 't', 'exited during startup'],
    ["the ready API has not migrated this run's schema", false, 'f', "did not migrate this run's schema"],
  ] as const)('drops the run-owned role when %s', async (_, exitsAtStartup, migrated, message) => {
    databaseAnswers(migrated);
    fakeApiProcess(exitsAtStartup);
    if (exitsAtStartup) vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new TypeError('connection refused')));

    await expect(startTestApi()).rejects.toThrow(message);
    expect(sqlSent().at(-1)).toMatch(/DROP OWNED BY mw_browser_[0-9a-f]{12} CASCADE; .* DROP ROLE mw_browser_[0-9a-f]{12};/);
  });
});

describe('grantRole', () => {
  const schema = 'mw_browser_0123456789ab';

  afterEach(() => { vi.unstubAllEnvs(); });

  it("inserts the role for the named User in the run's schema", () => {
    vi.stubEnv(testSchemaVariable, schema);
    psql.mockReturnValue('ADMIN');

    grantRole('journey.cafe01', 'ADMIN');

    expect(sqlSent()).toEqual([`INSERT INTO ${schema}.user_roles (user_id, role) SELECT id, 'ADMIN' FROM ${schema}.users`
      + " WHERE username = 'journey.cafe01' RETURNING role;"]);
  });

  it('fails when no User has that username', () => {
    vi.stubEnv(testSchemaVariable, schema);
    psql.mockReturnValue('');

    expect(() => grantRole('journey.cafe01', 'ADMIN')).toThrow('No User journey.cafe01');
  });

  it.each([
    ['without the run schema', undefined, 'journey.cafe01', 'needs the schema'],
    ['with a schema that is not a run schema', 'public', 'journey.cafe01', 'needs the schema'],
    ['with a username that could change the SQL', schema, "x'; DROP TABLE users; --", 'only synthetic usernames'],
  ])('refuses to run %s', (_, value, username, message) => {
    vi.stubEnv(testSchemaVariable, value);

    expect(() => grantRole(username, 'ADMIN')).toThrow(message);
    expect(psql).not.toHaveBeenCalled();
  });
});
