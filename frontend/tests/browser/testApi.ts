import { execFileSync, spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { closeSync, mkdirSync, openSync, readFileSync, rmSync } from 'node:fs';
import { once } from 'node:events';
import { connect } from 'node:net';
import path from 'node:path';

/**
 * `MEDI_WISH_TEST_PORT_SHIFT` (a whole number from 0 to 1000, default 0) moves every browser-test port by the same
 * amount, so two checkouts can run their browser tests at the same time. Any other value stops the run.
 */
export function portShift(value: string | undefined): number {
  if (value === undefined || value === '') return 0;
  if (!/^\d{1,4}$/.test(value) || Number(value) > 1000) {
    throw new Error('MEDI_WISH_TEST_PORT_SHIFT must be a whole number from 0 to 1000');
  }
  return Number(value);
}
const shift = portShift(process.env.MEDI_WISH_TEST_PORT_SHIFT);

/** Ticket 47: the test-only opt-in that switches the closure sweep on in the jar (an ISO duration such as `PT1S`). */
export const closureSweepVariable = 'MEDI_WISH_TEST_CLOSURE_SWEEP';

// Java's `Duration.parse` text without a sign: days, hours, minutes and fractional seconds.
const isoDuration = /^P(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?(?:(\d+(?:\.\d{1,9})?)S)?)?$/;

/**
 * Ticket 47 (plan D13): the closure sweep settings of the test API for `MEDI_WISH_TEST_CLOSURE_SWEEP`. Unset or empty
 * keeps the sweep **off**, so no spec's SQL-closing fixture is completed behind its back (a shell `APP_*` variable is
 * dropped by `apiEnvironment`, so it cannot switch the sweep on). A positive ISO duration (`PT1S`) switches it on with
 * that interval. Any other value, including a zero or negative duration, stops the run.
 */
export function closureSweepSettings(value: string | undefined): Record<string, string> {
  if (value === undefined || value === '') return { APP_CLOSURE_SWEEP_ENABLED: 'false' };
  const parts = value.length <= 40 ? isoDuration.exec(value) : null;
  const designators = parts?.slice(1).filter((part) => part !== undefined).length ?? 0;
  const total = parts ? (Number(parts[1] ?? 0) * 86_400 + Number(parts[2] ?? 0) * 3_600 + Number(parts[3] ?? 0) * 60
    + Number(parts[4] ?? 0)) : 0;
  if (designators === 0 || !(total > 0) || value.endsWith('T')) {
    throw new Error(`${closureSweepVariable} must be a positive ISO-8601 duration such as PT1S`);
  }
  return { APP_CLOSURE_SWEEP_ENABLED: 'true', APP_CLOSURE_SWEEP_INTERVAL: value };
}

/** Ticket 65: the test-only knob for the language of the test API's error messages (`en` by default, or `bn`). */
const apiLocaleVariable = 'MEDI_WISH_TEST_API_LOCALE';

/**
 * Ticket 65 (plan 4.2): the `APP_I18N_DEFAULT_LOCALE` pin of the test API for `MEDI_WISH_TEST_API_LOCALE`. Unset or empty
 * keeps every existing suite on English API text; `bn` starts the jar with the packaged Bangla default (N-65-01, S-65-03).
 * `apiEnvironment` drops an inherited `APP_*`, so this is the only source. Any other value stops the run.
 */
function apiLocaleSettings(value: string | undefined): Record<string, string> {
  if (value === undefined || value === '' || value === 'en') return { APP_I18N_DEFAULT_LOCALE: 'en' };
  if (value === 'bn') return { APP_I18N_DEFAULT_LOCALE: 'bn' };
  throw new Error(`${apiLocaleVariable} must be en or bn`);
}

/** The locked test environment (shifted as above): the API origin the frontend is built against, and the frontend origin. */
export const apiUrl = `http://127.0.0.1:${18115 + shift}`;
export const frontendUrl = `http://127.0.0.1:${3115 + shift}`;
/** Ticket 17's storefront outage site. */
export const outageSitePort = 3116 + shift;
/** Ticket 18's home-offers outage site. */
export const homeOffersOutagePort = 3117 + shift;
/** Ticket 20's cached second site; the API's CORS list includes it. */
export const cachedSitePort = 3118 + shift;
export const cachedSiteUrl = `http://127.0.0.1:${cachedSitePort}`;
export const accessTokenLifetimeMs = 10_000;
/**
 * Ticket 25's unmistakably illustrative Delivery Fee (user decision O8, 2026-12-06), set as `APP_CHECKOUT_DELIVERY_FEE`
 * on the test API; the API refuses to start without one. Never a launch fee: not for application defaults, `messages/`
 * or docs. Defined here because this module is a leaf (it imports no `*Support.ts`); `checkoutSupport.ts` re-exports it.
 */
export const illustrativeDeliveryFee = '17.25';
/** The API's log for this run, which the privacy spec scans for secrets. */
export const apiLogPath = path.join(import.meta.dirname, '../../test-api.log');

/** Set by global setup to this run's schema (named after its role), so specs in the worker processes can reach it. */
export const testSchemaVariable = 'MEDI_WISH_TEST_SCHEMA';
/** The run-owned namespace directory exposed only to Playwright workers, never to the API. */
export const testStorageVariable = 'MEDI_WISH_TEST_STORAGE_DIR';
/**
 * Ticket 26: the run-owned directory the API's `capture` notification provider writes one JSON file per send into,
 * exposed to Playwright workers through this variable (the API gets it as `APP_NOTIFICATIONS_CAPTURE_DIRECTORY`).
 */
export const testNotificationCaptureVariable = 'MEDI_WISH_TEST_NOTIFICATION_CAPTURE_DIR';
/**
 * The API's notification worker writes `notification_deliveries` asynchronously, after any Order, and Ticket 49's nightly
 * Most Sold run rewrites `most_sold_runs` and `most_sold_products` on its own clock, so no fingerprint can hold them.
 */
const asynchronousTables = ['notification_deliveries', 'most_sold_runs', 'most_sold_products'];

const database = 'medi_wish_test';
const jarPath = path.join(import.meta.dirname, '../../../backend/target/medi-wish.jar');

/** Refuse an unset/default or remote cluster before any administrator SQL or setup allocation. */
function testDatabaseTarget(): { host: string; port: string } {
  const host = process.env.TEST_DB_HOST ?? '';
  const port = process.env.TEST_DB_PORT ?? '';
  if (!['127.0.0.1', 'localhost', '::1'].includes(host) || !['55432', '55433'].includes(port)) {
    throw new Error('Browser tests require explicit loopback TEST_DB_HOST and TEST_DB_PORT 55432 or 55433');
  }
  return { host, port };
}

/** The `psql` command line for the test cluster's administrator on `medi_wish_test`. */
function psqlArguments(): string[] {
  const { host, port } = testDatabaseTarget();
  return [
    '-h', host, '-p', port,
    '-U', process.env.TEST_DB_ADMIN ?? 'postgres', '-d', database, '-X', '-q', '-A', '-t', '-v', 'ON_ERROR_STOP=1',
  ];
}

/** Keep libpq from replacing the guarded command-line host with an inherited hostaddr or service entry. */
function psqlEnvironment(): NodeJS.ProcessEnv {
  return Object.fromEntries(Object.entries(process.env)
    .filter(([name]) => !/^(PGHOSTADDR|PGSERVICE)$/i.test(name))) as NodeJS.ProcessEnv;
}

/**
 * Runs SQL as the test cluster's administrator; `PSQL`, `TEST_DB_ADMIN` and libpq's `PGPASSWORD` override defaults.
 * Exported for the SQL helpers in a ticket's own support file; those call `checkedTarget` before building any SQL.
 */
export function psql(sql: string): string {
  return execFileSync(process.env.PSQL ?? 'psql', psqlArguments(),
    { input: sql, encoding: 'utf8', stdio: ['pipe', 'pipe', 'inherit'], env: psqlEnvironment() }).trim();
}

/** A staff role an operator can give a User (replacing their role) or take back with SQL in the browser tests. */
export type GrantableRole = 'ADMIN' | 'MODERATOR' | 'DELIVERY_PERSON';

/**
 * This run's schema, checked before it reaches SQL, after checking `username` (when given) is synthetic; `helper`
 * names the caller in errors. Every SQL helper, here or in a ticket's support file, calls it first.
 */
export function checkedTarget(helper: string, username?: string): string {
  const schema = process.env[testSchemaVariable] ?? '';
  if (!/^mw_browser_[0-9a-f]{12}$/.test(schema)) throw new Error(`${helper} needs the schema set by the test API setup`);
  if (username !== undefined && !/^[a-z0-9._]{3,50}$/.test(username)) {
    throw new Error(`${helper} accepts only synthetic usernames`);
  }
  return schema;
}

/**
 * SQL that makes `role` the only role of the User `username`: a User holds exactly one role (Ticket 08). It works
 * before and after Ticket 08's one-role constraints, because it deletes the old role before inserting the new one.
 * Callers wrap it in `BEGIN; … COMMIT;`: psql reads it from standard input and would otherwise commit the DELETE
 * alone, which Ticket 08's deferred "every User has a role" check rejects.
 */
function replaceRoleSql(schema: string, username: string, role: string): string {
  return `DELETE FROM ${schema}.user_roles WHERE user_id = (SELECT id FROM ${schema}.users`
    + ` WHERE username = '${username}'); INSERT INTO ${schema}.user_roles (user_id, role)`
    + ` SELECT id, '${role}' FROM ${schema}.users WHERE username = '${username}'`;
}

/**
 * Makes `role` the only role of the registered User `username` in this run's schema, as an operator would with SQL;
 * it replaces the User's previous role (normally `CUSTOMER`). Only for synthetic Users; the names are checked before
 * they reach the SQL.
 */
export function grantRole(username: string, role: GrantableRole): void {
  const schema = checkedTarget('grantRole', username);
  const granted = psql(`BEGIN; ${replaceRoleSql(schema, username, role)} RETURNING role; COMMIT;`);
  if (granted !== role) throw new Error(`No User ${username} to grant ${role} to`);
}

/**
 * Replaces the staff role `role` of the registered User `username` with `CUSTOMER` in this run's schema, as an
 * operator would with SQL. The User's sessions stay active, so the next request shows whether the API re-reads the role.
 */
export function removeRole(username: string, role: GrantableRole): void {
  const schema = checkedTarget('removeRole', username);
  const removed = psql(`UPDATE ${schema}.user_roles SET role = 'CUSTOMER' WHERE role = '${role}' AND user_id =`
    + ` (SELECT id FROM ${schema}.users WHERE username = '${username}') RETURNING role;`);
  if (removed !== 'CUSTOMER') throw new Error(`User ${username} does not hold ${role}`);
}

/**
 * Makes the registered User `username` the run's Super Admin, as the offline operator procedure would: makes ADMIN the
 * User's only role and points the singleton `staff_bootstrap` row at them. The browser run shares one schema in which earlier specs already
 * granted ADMIN, so the real first-Admin provisioning command would refuse (`ADMIN_EXISTS`); the backend ITs cover that
 * command. Each call moves the Super Admin to `username`, so a spec that needs one makes its own.
 */
export function makeSuperAdmin(username: string): void {
  const schema = checkedTarget('makeSuperAdmin', username);
  const moved = psql(`BEGIN; ${replaceRoleSql(schema, username, 'ADMIN')};`
    + ` INSERT INTO ${schema}.staff_bootstrap (id, super_admin_user_id, provisioned_at) SELECT 1, id, now()`
    + ` FROM ${schema}.users WHERE username = '${username}' ON CONFLICT (id) DO UPDATE`
    + ' SET super_admin_user_id = EXCLUDED.super_admin_user_id RETURNING super_admin_user_id IS NOT NULL; COMMIT;');
  if (moved !== 't') throw new Error(`No User ${username} to make Super Admin`);
}

/** The `revoked_reason` of each session of `username`, oldest first, with `active` for a session not revoked. */
export function sessionStates(username: string): string[] {
  const schema = checkedTarget('sessionStates', username);
  const lines = psql(`SELECT coalesce(s.revoked_reason, 'active') FROM ${schema}.user_sessions s`
    + ` JOIN ${schema}.users u ON u.id = s.user_id WHERE u.username = '${username}' ORDER BY s.created_at;`);
  return lines === '' ? [] : lines.split(/\r?\n/);
}

/**
 * The row count and content hash of every table in this run's schema except `excluded` and `notification_deliveries`
 * (written by the running notification worker at any time), keyed by table name. Equal fingerprints before and after
 * a call prove that the call rewrote none of those tables.
 */
export function tableFingerprints(excluded: readonly string[]): Record<string, string> {
  const schema = checkedTarget('tableFingerprints');
  const tables = psql(`SELECT table_name FROM information_schema.tables WHERE table_schema = '${schema}'`
    + " AND table_type = 'BASE TABLE' ORDER BY table_name;").split(/\r?\n/)
    .filter((name) => name !== '' && !excluded.includes(name) && !asynchronousTables.includes(name));
  if (tables.length === 0) throw new Error('No tables to fingerprint');
  if (!tables.every((table) => /^[a-z_][a-z0-9_]*$/.test(table))) throw new Error('Unexpected table name');
  const counts = tables.map((table) => `SELECT '${table}' AS t, (SELECT count(*) || ':'`
    + ` || coalesce(md5(string_agg(x::text, '|' ORDER BY x::text)), '') FROM ${schema}.${table} x) AS v`);
  return JSON.parse(psql(`SELECT json_object_agg(t, v) FROM (${counts.join(' UNION ALL ')}) fingerprints;`)) as
    Record<string, string>;
}

/** What `rolledBackSql` printed, and the error text when PostgreSQL refused a statement (empty when it did not). */
type SqlOutcome = { output: string; error: string };

/**
 * Runs test-written SQL in this run's schema inside a transaction that is always rolled back, so it can probe the
 * database's own guarantees (constraints, column types) without leaving data behind. The first refused statement
 * stops the script; its PostgreSQL error, including the constraint name, is returned instead of thrown.
 */
export function rolledBackSql(sql: string): SqlOutcome {
  const schema = checkedTarget('rolledBackSql');
  try {
    const output = execFileSync(process.env.PSQL ?? 'psql', psqlArguments(), {
      input: `BEGIN;\nSET LOCAL search_path TO ${schema};\n${sql}\nROLLBACK;\n`,
      encoding: 'utf8',
      stdio: ['pipe', 'pipe', 'pipe'],
      env: psqlEnvironment(),
    });
    return { output: output.trim(), error: '' };
  } catch (reason) {
    const failed = reason as { stdout?: string; stderr?: string };
    const error = String(failed.stderr ?? '').trim();
    if (!error) throw reason;
    return { output: String(failed.stdout ?? '').trim(), error };
  }
}

// Settings that could point the API at another database, profile or configuration than the ones set here.
const redirectingSetting = /^(SPRING[._]|DB_|APP_|JAVA_TOOL_OPTIONS$|JDK_JAVA_OPTIONS$|_JAVA_OPTIONS$)/i;

/** The inherited environment without any setting that could redirect the API; the run's own settings go on top. */
export function apiEnvironment(inherited: Record<string, string | undefined>): NodeJS.ProcessEnv {
  // The filter keeps NODE_ENV whenever it is inherited, as Next.js's `ProcessEnv` type expects.
  return Object.fromEntries(Object.entries(inherited).filter(([name]) => !redirectingSetting.test(name))) as NodeJS.ProcessEnv;
}

async function isListening(url: URL): Promise<boolean> {
  const socket = connect(Number(url.port), url.hostname);
  try {
    await once(socket, 'connect');
    return true;
  } catch {
    return false;
  } finally {
    socket.destroy();
  }
}

async function waitUntilReady(exited: () => boolean, started: () => boolean): Promise<void> {
  const deadline = Date.now() + 120_000;
  while (Date.now() < deadline) {
    if (exited()) throw new Error(`The test API exited during startup; see ${apiLogPath}`);
    // A port may be claimed after preflight; wait for our own child to finish binding first.
    if (started()) {
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), Math.min(5_000, deadline - Date.now()));
      try {
        if ((await fetch(`${apiUrl}/actuator/health/readiness`, { signal: controller.signal })).ok && !exited()) return;
      } catch {
        // Not listening yet, or readiness did not send headers within this attempt's deadline.
      } finally {
        clearTimeout(timeout);
      }
    }
    const remaining = deadline - Date.now();
    if (remaining > 0) await new Promise((resolve) => setTimeout(resolve, Math.min(500, remaining)));
  }
  throw new Error('The test API was not ready within 120 seconds');
}

/**
 * Playwright global setup. Starts the built API jar on a run-owned PostgreSQL 18 role and schema of `medi_wish_test`,
 * with a random JWT secret, a run-owned storage namespace, a run-owned notification capture directory and a
 * 10-second access lifetime, and returns the teardown that stops it, drops both and removes the run's directories.
 */
export default async function startTestApi(): Promise<() => Promise<void>> {
  // Ticket 47: a bad opt-in stops the run before any database, port or process is touched.
  const closureSweep = closureSweepSettings(process.env[closureSweepVariable]);
  const apiLocale = apiLocaleSettings(process.env[apiLocaleVariable]);
  const { host, port } = testDatabaseTarget();
  // Otherwise another API already on the port could answer the readiness check for this run's API.
  if (await isListening(new URL(apiUrl))) throw new Error(`${apiUrl} is already in use; stop that process first`);
  if (psql("SELECT current_setting('server_version_num')::int / 10000") !== '18') {
    throw new Error('Browser tests require PostgreSQL 18');
  }
  // Ticket 19 search needs pg_trgm, pre-installed once in `public`; the default search path already ends in `public`.
  if (psql("SELECT count(*) FROM pg_extension e JOIN pg_namespace n ON n.oid = e.extnamespace WHERE e.extname = 'pg_trgm' AND n.nspname = 'public'") !== '1') {
    throw new Error('Browser tests require pg_trgm in schema public; pre-install it once as a superuser');
  }
  // The schema is named after the role, so the default `"$user"` search path puts every table in it.
  const role = `mw_browser_${randomBytes(6).toString('hex')}`;
  const password = randomBytes(24).toString('hex');
  // psql commits each stdin statement separately unless allocation has an explicit transaction.
  psql(`BEGIN; CREATE ROLE ${role} LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE PASSWORD '${password}';`
    + ` GRANT CONNECT ON DATABASE ${database} TO ${role}; CREATE SCHEMA ${role} AUTHORIZATION ${role}; COMMIT;`);
  const dropDatabaseObjects = () => psql(
    `DROP OWNED BY ${role} CASCADE; REVOKE ALL ON DATABASE ${database} FROM ${role}; DROP ROLE ${role};`);

  const storageRoot = path.resolve(import.meta.dirname, '../../../backend/target/test-object-storage');
  const namespace = `test-browser-${role.slice('mw_browser_'.length)}`;
  const storageDirectory = path.join(storageRoot, namespace);
  // The API's start check requires an existing, writable capture directory; the adapter never creates it.
  const captureDirectory = path.resolve(import.meta.dirname, '../../../backend/target/test-notification-capture', namespace);
  const removeDirectories = () => {
    try {
      rmSync(storageDirectory, { recursive: true, force: true });
    } finally {
      rmSync(captureDirectory, { recursive: true, force: true });
    }
  };
  let log: number | undefined;
  let api: ReturnType<typeof spawn>;
  try {
    mkdirSync(storageDirectory, { recursive: true });
    mkdirSync(captureDirectory, { recursive: true });
    log = openSync(apiLogPath, 'w');
    api = spawn('java', ['-jar', jarPath], {
      env: {
        ...apiEnvironment(process.env),
        // Ticket 54: the API refuses to start without an environment identity; test runs are always `testing`, and
        // `apiEnvironment` has already dropped any inherited `APP_ENVIRONMENT`.
        APP_ENVIRONMENT: 'testing',
        SPRING_PROFILES_ACTIVE: 'test',
        SERVER_ADDRESS: '127.0.0.1',
        SERVER_PORT: new URL(apiUrl).port,
        DB_HOST: host,
        DB_PORT: port,
        DB_NAME: database,
        DB_USERNAME: role,
        DB_PASSWORD: password,
        APP_AUTH_JWT_SECRET: randomBytes(32).toString('base64'),
        APP_AUTH_COOKIE_SECURE: 'false',
        APP_AUTH_ACCESS_TOKEN_LIFETIME: `PT${accessTokenLifetimeMs / 1000}S`,
        APP_CORS_ALLOWED_ORIGINS: `${frontendUrl},${cachedSiteUrl}`,
        APP_STORAGE_PROVIDER: 'local',
        APP_STORAGE_LOCAL_ROOT: storageRoot,
        APP_STORAGE_NAMESPACE: namespace,
        APP_CHECKOUT_DELIVERY_FEE: illustrativeDeliveryFee,
        // Ticket 26: no real SMS or email; the worker polls often, so a delivery is sent within a second.
        APP_NOTIFICATIONS_PROVIDER: 'capture',
        APP_NOTIFICATIONS_CAPTURE_DIRECTORY: captureDirectory,
        APP_NOTIFICATIONS_POLL_INTERVAL: 'PT0.5S',
        // Ticket 30 (plan D9, 8.4): every spec's lookups come from 127.0.0.1 into one in-memory limiter for the whole
        // run, so the per-client bucket is raised from 100; the per-(Tracking Number, client) bucket keeps its 5.
        APP_GUEST_ORDERS_LOOKUP_PER_CLIENT: '1000',
        // Ticket 77: the same for the per-address sign-in, registration and recovery limits (50, 20, 20); the
        // per-(identifier, client) sign-in limit keeps its 5.
        APP_AUTH_SIGN_IN_PER_CLIENT: '1000',
        APP_AUTH_REGISTRATION_PER_CLIENT: '1000',
        APP_AUTH_RECOVERY_PER_CLIENT: '1000',
        // Ticket 78: and the guest placement limits per address and per mobile (10, 3); some specs reuse one mobile. The
        // per-browser limit keeps its 3.
        APP_CHECKOUT_GUEST_PLACEMENT_PER_CLIENT: '1000',
        APP_CHECKOUT_GUEST_PLACEMENT_PER_MOBILE: '1000',
        // Ticket 47: the closure sweep is off unless the opt-in names a positive interval (`closureSweepSettings`).
        ...closureSweep,
        // Ticket 65: API error text stays English unless a run opts into the Bangla default (`apiLocaleSettings`).
        ...apiLocale,
        // Ticket 49 (E2E-49-03): the nightly Most Sold run is due at 00:00 and checked every second, so a test that sets
        // the stored business date back one day (`awaitMostSoldRun`) sees a run within a second or two.
        APP_MOST_SOLD_RUN_AT: '00:00',
        APP_MOST_SOLD_CHECK_INTERVAL: 'PT1S',
      },
      stdio: ['ignore', log, log],
    });
  } catch (reason) {
    try {
      if (log !== undefined) closeSync(log);
      dropDatabaseObjects();
    } finally {
      removeDirectories();
    }
    throw reason;
  }
  // Set after the spawn so the API never sees it; Playwright workers inherit it.
  process.env[testSchemaVariable] = role;
  process.env[testStorageVariable] = storageDirectory;
  process.env[testNotificationCaptureVariable] = captureDirectory;
  let exited = false;
  // A failed spawn (for example, no jar) emits `error` instead of `exit`; both mean the API is not running.
  const exit = once(api, 'exit').catch(() => undefined).then(() => { exited = true; });

  const stop = async () => {
    try {
      if (!exited) {
        api.kill();
        await exit;
      }
    } finally {
      delete process.env[testSchemaVariable];
      delete process.env[testStorageVariable];
      delete process.env[testNotificationCaptureVariable];
      try {
        if (log !== undefined) closeSync(log);
        dropDatabaseObjects();
      } finally {
        removeDirectories();
      }
    }
  };

  try {
    await waitUntilReady(() => exited, () => readFileSync(apiLogPath, 'utf8').includes('Started MediWishApplication in '));
    // The owned startup log and Liquibase table jointly establish startup and migration of this run's API.
    if (psql(`SELECT to_regclass('${role}.databasechangelog') IS NOT NULL`) !== 't') {
      throw new Error("The test API did not migrate this run's schema");
    }
  } catch (reason) {
    await stop();
    throw reason;
  }
  return stop;
}
