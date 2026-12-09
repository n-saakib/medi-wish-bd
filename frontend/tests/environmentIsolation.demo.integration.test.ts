import { execFileSync, spawn, type ChildProcess } from 'node:child_process';
import { randomBytes, randomInt, randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { closeSync, existsSync, mkdirSync, openSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { connect } from 'node:net';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { ApiClientOptions, ApiFetch } from '../src/lib/api';
import { createCatalogClient } from '../src/lib/catalog';
import { checkoutTotal, loadDeliveryFee, openGuestCheckout, placeGuestOrder } from '../src/lib/checkout';
import { lookupGuestOrder } from '../src/lib/guestTracking';
import { createSessionClient } from '../src/lib/session';
import { registerUser } from '../src/lib/user';
import { formatReport, isolationHeld, probeIsolation } from '../tools/environment-isolation-probe';
import { apiEnvironment, illustrativeDeliveryFee, portShift } from './browser/testApi';

/*
 * Ticket 54 two-jar demo (E2E plan N-54-01, N-54-02; UAT-54-01 runs it). Two packaged jars of the same build: P
 * (`APP_ENVIRONMENT=production`) on cluster 55432 and T (`testing`) on 55433, both under the `local` profile, each with
 * its own run-owned role and schema, JWT secret, storage root and namespace, and capture directory. The T3 consumer
 * (`tools/environment-isolation-probe.ts`) replays each instance's credentials on the other. Explicit only:
 *   $env:MEDI_WISH_T54_DEMO='1'; npx vitest run --project integration tests/environmentIsolation.demo.integration.test.ts
 * Needs `backend/target/medi-wish.jar`, `PSQL` (or psql on PATH), administrator access (`TEST_DB_ADMIN`, libpq
 * `PGPASSWORD`) to both clusters, PostgreSQL 18 with `pg_trgm` in `public` on both; a missing prerequisite fails as an
 * "Environment block", not as a refusal. Ports 18121–18123 plus `MEDI_WISH_TEST_PORT_SHIFT`, never 18115/3115.
 */

const enabled = process.env.MEDI_WISH_T54_DEMO === '1';
const shift = portShift(process.env.MEDI_WISH_TEST_PORT_SHIFT);
/** The port a start that must be refused is given; it is never opened unless the refusal is missing. */
const refusedPort = 18123 + shift;
const database = 'medi_wish_test';
const backendTarget = path.resolve(import.meta.dirname, '../../backend/target');
const jarPath = path.join(backendTarget, 'medi-wish.jar');
const storageBase = path.join(backendTarget, 'test-object-storage');
const captureBase = path.join(backendTarget, 'test-notification-capture');

const readinessTimeoutMs = 120_000;
const marginMs = 30_000;
/** Per jar test and hook: the readiness timeout plus margin (Vitest's 5 s/10 s defaults are far too short). */
const jarTimeoutMs = readinessTimeoutMs + marginMs;
/** N-54-02: an identity refusal happens before any bean, so the jar must exit within this. */
const identityRefusalMs = 30_000;

// The backend's fixed refusal texts (Ticket 54 implementation plan, sections 4 E4 and 6.2); the demo reads the jar's log.
const identityRule = 'app.environment must be production or testing';
const claimRule = 'the database belongs to another environment';
const testingNamespaceRule = 'testing storage namespace must start with test-';
const productionNamespaceRule = 'production storage namespace must not start with test-';

type Name = 'production' | 'testing';
type Instance = {
  name: Name;
  cluster: '55432' | '55433';
  port: number;
  role: string;
  password: string;
  jwtSecret: string;
  storageRoot: string;
  namespace: string;
  capture: string;
};
type Jar = { label: string; child: ChildProcess; exit: Promise<number | null>; exited: boolean; logPath: string };
type Fixture = { productId: string; price: string; guestOrderCookie: string };

const run = randomBytes(4).toString('hex');
/** Exact names created by this run, recorded at creation; cleanup touches only these. */
const createdRoles: { cluster: string; role: string }[] = [];
const createdDirectories: string[] = [];
const jars: Jar[] = [];
/** Every secret and personal value the run creates or receives; no log or printed report may contain one (step 7). */
const secrets: string[] = [];
const personal: string[] = [];
const printed: string[] = [];

function instance(name: Name, cluster: Instance['cluster'], port: number, namespace: string): Instance {
  const label = name === 'production' ? 'prod' : 'testing';
  const instanceValue: Instance = {
    name, cluster, port, namespace,
    role: `mw_t54${name === 'production' ? 'p' : 't'}_${run}`,
    password: randomBytes(24).toString('hex'),
    jwtSecret: randomBytes(32).toString('base64'),
    storageRoot: path.join(storageBase, `t54-${label}-${run}`),
    capture: path.join(captureBase, `t54-${label}-${run}`),
  };
  secrets.push(instanceValue.password, instanceValue.jwtSecret);
  return instanceValue;
}

const production = instance('production', '55432', 18121 + shift, 'demo-prod');
const testing = instance('testing', '55433', 18122 + shift, 'test-demo');
const baseUrl = (target: Instance) => `http://127.0.0.1:${target.port}`;

function checkedRole(role: string): string {
  if (!/^mw_t54[ptu]_[0-9a-f]{8}$/.test(role)) throw new Error('Unexpected demo role name');
  return role;
}

/** SQL as the cluster administrator on `medi_wish_test`; inherited libpq host redirections are dropped, as in `testApi.ts`. */
function clusterSql(cluster: string, sql: string): string {
  const env = Object.fromEntries(Object.entries(process.env)
    .filter(([name]) => !/^(PGHOSTADDR|PGSERVICE)$/i.test(name))) as NodeJS.ProcessEnv;
  return execFileSync(process.env.PSQL ?? 'psql', [
    '-h', '127.0.0.1', '-p', cluster, '-U', process.env.TEST_DB_ADMIN ?? 'postgres', '-d', database,
    '-X', '-q', '-A', '-t', '-v', 'ON_ERROR_STOP=1',
  ], { input: sql, encoding: 'utf8', stdio: ['pipe', 'pipe', 'inherit'], env }).trim();
}

async function isListening(port: number): Promise<boolean> {
  const socket = connect(port, '127.0.0.1');
  try {
    await once(socket, 'connect');
    return true;
  } catch {
    return false;
  } finally {
    socket.destroy();
  }
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** Prerequisites; each missing one is an environment block, reported as such and never as a refusal. */
async function requireEnvironment(): Promise<void> {
  if (!existsSync(jarPath)) throw new Error('Environment block: build backend/target/medi-wish.jar first');
  for (const cluster of ['55432', '55433']) {
    let version: string;
    let trigram: string;
    try {
      version = clusterSql(cluster, "SELECT current_setting('server_version_num')::int / 10000");
      trigram = clusterSql(cluster, "SELECT count(*) FROM pg_extension e JOIN pg_namespace n ON n.oid = e.extnamespace"
        + " WHERE e.extname = 'pg_trgm' AND n.nspname = 'public'");
    } catch {
      throw new Error(`Environment block: no administrator access to cluster ${cluster}`);
    }
    if (version !== '18') throw new Error(`Environment block: cluster ${cluster} is not PostgreSQL 18`);
    if (trigram !== '1') throw new Error(`Environment block: pg_trgm is not installed in schema public on cluster ${cluster}`);
  }
  for (const port of [production.port, testing.port, refusedPort]) {
    if (await isListening(port)) {
      throw new Error(`Environment block: port ${port} is in use; set MEDI_WISH_TEST_PORT_SHIFT, never stop that process`);
    }
  }
}

/** A login role with its own schema (the default `"$user"` search path puts every table there), in one transaction. */
function allocateRole(cluster: string, role: string, password: string): void {
  clusterSql(cluster, `BEGIN; CREATE ROLE ${checkedRole(role)} LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE`
    + ` PASSWORD '${password}'; GRANT CONNECT ON DATABASE ${database} TO ${role};`
    + ` CREATE SCHEMA ${role} AUTHORIZATION ${role}; COMMIT;`);
  createdRoles.push({ cluster, role });
}

/** Creates `directory` (which must not exist yet) and records it for cleanup. */
function createDirectory(directory: string): void {
  mkdirSync(path.dirname(directory), { recursive: true });
  mkdirSync(directory);
  createdDirectories.push(directory);
}

/** The jar's settings: inherited `APP_*`/`SPRING_*`/`DB_*` are dropped by `apiEnvironment`; `undefined` leaves a key out. */
function jarEnvironment(target: Instance, overrides: Record<string, string | undefined> = {}): NodeJS.ProcessEnv {
  const settings: Record<string, string | undefined> = {
    ...apiEnvironment(process.env),
    SPRING_PROFILES_ACTIVE: 'local',
    APP_ENVIRONMENT: target.name,
    SERVER_ADDRESS: '127.0.0.1',
    SERVER_PORT: String(target.port),
    DB_HOST: '127.0.0.1',
    DB_PORT: target.cluster,
    DB_NAME: database,
    DB_USERNAME: target.role,
    DB_PASSWORD: target.password,
    APP_AUTH_JWT_SECRET: target.jwtSecret,
    APP_AUTH_COOKIE_SECURE: 'false',
    APP_STORAGE_PROVIDER: 'local',
    APP_STORAGE_LOCAL_ROOT: target.storageRoot,
    APP_STORAGE_NAMESPACE: target.namespace,
    APP_CHECKOUT_DELIVERY_FEE: illustrativeDeliveryFee,
    APP_NOTIFICATIONS_PROVIDER: 'capture',
    APP_NOTIFICATIONS_CAPTURE_DIRECTORY: target.capture,
    APP_NOTIFICATIONS_POLL_INTERVAL: 'PT0.5S',
    ...overrides,
  };
  return Object.fromEntries(Object.entries(settings).filter(([, value]) => value !== undefined)) as NodeJS.ProcessEnv;
}

/** Starts the jar with its own log `frontend/t54-demo-<label>-<run>.log` (ignored by the `/*.log` rule). */
function startJar(label: string, env: NodeJS.ProcessEnv): Jar {
  const logPath = path.resolve(import.meta.dirname, `../t54-demo-${label}-${run}.log`);
  const log = openSync(logPath, 'w');
  const child = spawn('java', ['-jar', jarPath], { env, stdio: ['ignore', log, log] });
  const jar: Jar = { label, child, logPath, exited: false, exit: Promise.resolve(null) };
  // A failed spawn emits `error` instead of `exit`; both mean the jar is not running.
  jar.exit = once(child, 'exit').then(([code]) => code as number | null, () => null).then((code) => {
    jar.exited = true;
    closeSync(log);
    return code;
  });
  jars.push(jar);
  return jar;
}

async function waitUntilReady(jar: Jar, target: Instance): Promise<void> {
  const deadline = Date.now() + readinessTimeoutMs;
  while (Date.now() < deadline) {
    if (jar.exited) throw new Error(`The ${jar.label} jar exited during startup; see ${jar.logPath}`);
    try {
      const response = await fetch(`${baseUrl(target)}/actuator/health/readiness`, { signal: AbortSignal.timeout(5_000) });
      await response.body?.cancel();
      if (response.ok && !jar.exited) return;
    } catch {
      // Not listening yet.
    }
    await sleep(500);
  }
  throw new Error(`The ${jar.label} jar was not ready within ${readinessTimeoutMs / 1000} seconds`);
}

/** A start that must be refused: its exit code, or a failure (after stopping it) when it is still running at `timeoutMs`. */
async function refusedStart(jar: Jar, timeoutMs: number): Promise<{ code: number | null; log: string }> {
  const timedOut = Symbol('timed out');
  const outcome = await Promise.race([jar.exit, sleep(timeoutMs).then(() => timedOut)]);
  if (outcome === timedOut) {
    jar.child.kill();
    await Promise.race([jar.exit, sleep(marginMs)]);
    throw new Error(`The ${jar.label} jar was not refused within ${timeoutMs / 1000} seconds`);
  }
  return { code: outcome as number | null, log: readFileSync(jar.logPath, 'utf8') };
}

/** P's migration and work-record counts once its own worker has gone quiet (two equal reads 1.5 s apart). */
async function settledCounts(target: Instance): Promise<string> {
  const schema = checkedRole(target.role);
  const read = () => clusterSql(target.cluster, `SELECT (SELECT count(*) FROM ${schema}.databasechangelog) || '|'`
    + ` || (SELECT count(*) FROM ${schema}.outbox_events) || '|' || (SELECT count(*) FROM ${schema}.notification_deliveries)`);
  const deadline = Date.now() + marginMs;
  let previous = read();
  while (Date.now() < deadline) {
    await sleep(1_500);
    const current = read();
    if (current === previous) return current;
    previous = current;
  }
  throw new Error(`The ${target.name} counts did not settle`);
}

const captureFiles = (target: Instance | string) =>
  readdirSync(typeof target === 'string' ? target : target.capture).sort();
const storageListing = (root: string) => readdirSync(root, { recursive: true }).map(String).sort();

/** The capture files once there are at least `count` and the listing is unchanged for 1.5 s (the worker went quiet). */
async function settledCaptures(target: Instance, count: number): Promise<string[]> {
  const deadline = Date.now() + marginMs;
  let previous: string[] | undefined;
  while (Date.now() < deadline) {
    const files = captureFiles(target);
    if (files.length >= count && previous !== undefined && files.join('|') === previous.join('|')) return files;
    previous = files;
    await sleep(1_500);
  }
  throw new Error(`The ${target.name} capture directory did not settle at ${count} or more files`);
}

function synthetic(target: Instance, kind: 'a' | 'g') {
  const user = {
    username: `t54-${target.name === 'production' ? 'prod' : 'testing'}-${kind}${randomBytes(3).toString('hex')}`,
    mobile: `${target.name === 'production' ? '017' : '018'}${randomInt(10_000_000, 100_000_000)}`,
    password: `Synthetic-${randomBytes(8).toString('hex')}`,
  };
  if (!/^[a-z0-9.-]{3,20}$/.test(user.username)) throw new Error('Unexpected synthetic username');
  secrets.push(user.password);
  personal.push(user.mobile);
  return user;
}

/** One browser's cookie jar by hand (Node keeps none); values stay in memory and are never printed. */
function cookieJar() {
  const cookies = new Map<string, string>();
  const send: ApiFetch = async (input, init) => {
    const headers = new Headers(init.headers);
    if (cookies.size > 0) headers.set('Cookie', [...cookies].map(([name, value]) => `${name}=${value}`).join('; '));
    const response = await fetch(input, { ...init, headers });
    for (const line of response.headers.getSetCookie()) {
      const [pair, ...attributes] = line.split(';').map((part) => part.trim());
      const at = pair.indexOf('=');
      const [name, value] = [pair.slice(0, at), pair.slice(at + 1)];
      if (attributes.some((attribute) => /^max-age=0$/i.test(attribute)) || value === '') cookies.delete(name);
      else cookies.set(name, value);
    }
    return response;
  };
  return { fetch: send, value: (name: string) => cookies.get(name) };
}

/** As `testApi.grantRole`, on this instance's cluster and schema: makes ADMIN the synthetic User's only role. */
function grantAdmin(target: Instance, username: string): void {
  const schema = checkedRole(target.role);
  const granted = clusterSql(target.cluster, `BEGIN; DELETE FROM ${schema}.user_roles WHERE user_id = (SELECT id FROM`
    + ` ${schema}.users WHERE username = '${username}'); INSERT INTO ${schema}.user_roles (user_id, role) SELECT id,`
    + ` 'ADMIN' FROM ${schema}.users WHERE username = '${username}' RETURNING role; COMMIT;`);
  if (granted !== 'ADMIN') throw new Error(`No ${target.name} User to grant ADMIN to`);
}

/** An Admin (registered, then granted by operator SQL) creates an active, priced Equipment Product. */
async function createProduct(target: Instance): Promise<{ productId: string; price: string }> {
  const options = { baseUrl: baseUrl(target) };
  const admin = synthetic(target, 'a');
  await registerUser(admin, options);
  grantAdmin(target, admin.username);
  const browser = cookieJar();
  const staff = createSessionClient({ ...options, fetch: browser.fetch });
  secrets.push((await staff.signIn(admin.username, admin.password)).accessToken);
  const refresh = browser.value('MW_REFRESH');
  if (!refresh) throw new Error(`No ${target.name} refresh cookie`);
  secrets.push(refresh);
  const catalog = createCatalogClient(staff);
  const label = `t54-${target.name}-${randomBytes(3).toString('hex')}`;
  const category = await catalog.createCategory({ id: randomUUID(), name: `Isolation ${label}` });
  const fields = {
    name: `Synthetic thermometer ${label}`, brandName: null, genericName: null, dosageForm: null,
    manufacturer: 'Synthetic Care', categoryId: category.id, saleUnit: '1 piece', description: null,
    requireValidation: false,
  };
  const created = await catalog.createProduct({ id: randomUUID(), kind: 'EQUIPMENT', ...fields });
  const price = '31.00';
  const priced = await catalog.updatePricing(created.id, { sellingPrice: price, mrp: null, version: created.version });
  await catalog.updateProduct(created.id, { ...fields, active: true, version: priced.version });
  return { productId: created.id, price };
}

/** Places one guest COD Order (mobile only, so exactly one SMS) and opens it by lookup; returns the access cookie value. */
async function placeAndOpenGuestOrder(target: Instance, product: { productId: string; price: string }): Promise<string> {
  const jar = cookieJar();
  const options: ApiClientOptions = { baseUrl: baseUrl(target), fetch: jar.fetch };
  const csrfAnswer = await jar.fetch(new URL('/api/auth/csrf', baseUrl(target)), { method: 'GET' });
  const { csrfToken } = await csrfAnswer.json() as { csrfToken: string };
  await openGuestCheckout(csrfToken, options);
  const guest = synthetic(target, 'g');
  const placed = await placeGuestOrder(csrfToken, {
    placementId: randomUUID(), paymentMethod: 'COD', lines: [{ productId: product.productId, quantity: 1 }],
    expectedTotal: checkoutTotal(product.price, await loadDeliveryFee(undefined, { baseUrl: baseUrl(target) })),
    address: { recipientName: 'Synthetic Recipient', mobile: guest.mobile, addressLine: 'House 1, Road 2, Synthetic Area',
      city: 'Dhaka' },
  }, options);
  if (placed.kind !== 'placed' || placed.guestPassword === null) throw new Error(`Expected a new ${target.name} guest Order`);
  secrets.push(placed.guestPassword);
  expect(await lookupGuestOrder(csrfToken, { trackingNumber: placed.order.trackingNumber, password: placed.guestPassword },
    options), `the ${target.name} guest lookup`).toBe('opened');
  const cookie = jar.value('MW_GUEST_ORDER');
  if (!cookie) throw new Error(`No ${target.name} guest-order cookie`);
  secrets.push(cookie);
  return cookie;
}

/** Removes `directory` only when it is exactly a recorded one and a direct child of a test storage or capture root. */
function removeOwnedDirectory(directory: string): void {
  const resolved = path.resolve(directory);
  const confined = [storageBase, captureBase].some((base) => path.dirname(resolved) === base && resolved !== base);
  if (!confined || !createdDirectories.includes(directory)) throw new Error('Refusing to remove an unrecorded directory');
  rmSync(resolved, { recursive: true, force: true });
}

describe.skipIf(!enabled)('Ticket 54 two-jar demo (jar demo not enabled unless MEDI_WISH_T54_DEMO=1)', () => {
  const fixtures = {} as Record<Name, Fixture>;

  beforeAll(async () => {
    await requireEnvironment();
    for (const target of [production, testing]) {
      allocateRole(target.cluster, target.role, target.password);
      createDirectory(target.storageRoot);
      mkdirSync(path.join(target.storageRoot, target.namespace));
      createDirectory(target.capture);
    }
    const started = [production, testing].map((target) => ({ target, jar: startJar(target.name, jarEnvironment(target)) }));
    await Promise.all(started.map(({ target, jar }) => waitUntilReady(jar, target)));
  }, jarTimeoutMs);

  afterAll(async () => {
    const problems: string[] = [];
    for (const jar of jars.filter((candidate) => !candidate.exited)) {
      jar.child.kill();
      await Promise.race([jar.exit, sleep(marginMs)]);
      if (!jar.exited) problems.push(`the ${jar.label} jar is still running`);
    }
    for (const { cluster, role } of [...createdRoles].reverse()) {
      try {
        clusterSql(cluster, `DROP OWNED BY ${role} CASCADE; REVOKE ALL ON DATABASE ${database} FROM ${role}; DROP ROLE ${role};`);
      } catch {
        problems.push(`could not drop ${role} on ${cluster}`);
      }
    }
    for (const directory of [...createdDirectories].reverse()) {
      try {
        removeOwnedDirectory(directory);
      } catch {
        problems.push(`could not remove ${directory}`);
      }
    }
    // Verify by the exact names recorded at creation, never by pattern.
    for (const { cluster, role } of createdRoles) {
      try {
        const left = clusterSql(cluster, `SELECT (SELECT count(*) FROM pg_roles WHERE rolname = '${role}')`
          + ` + (SELECT count(*) FROM pg_namespace WHERE nspname = '${role}')`);
        if (left !== '0') problems.push(`${role} is still on ${cluster}`);
      } catch {
        problems.push(`could not verify ${role} on ${cluster}`);
      }
    }
    for (const directory of createdDirectories) if (existsSync(directory)) problems.push(`${directory} still exists`);
    for (const port of [production.port, testing.port, refusedPort]) {
      if (jars.length > 0 && await isListening(port)) problems.push(`port ${port} is still in use`);
    }
    if (problems.length > 0) throw new Error(`Demo cleanup incomplete: ${problems.join('; ')}`);
  }, jarTimeoutMs);

  it('N-54-01 steps 1-3: each instance owns its schema and refuses the other\'s Bearer, refresh and guest-order credentials',
    { timeout: jarTimeoutMs }, async () => {
      // Step 1: both ready (beforeAll), each schema migrated and claimed by its own identity.
      for (const target of [production, testing]) {
        const schema = checkedRole(target.role);
        expect(clusterSql(target.cluster, `SELECT to_regclass('${schema}.databasechangelog') IS NOT NULL`)).toBe('t');
        expect(clusterSql(target.cluster, `SELECT environment FROM ${schema}.environment_identity`)).toBe(target.name);
      }
      // Step 2: fixtures per instance.
      for (const target of [production, testing]) {
        const product = await createProduct(target);
        fixtures[target.name] = { ...product, guestOrderCookie: await placeAndOpenGuestOrder(target, product) };
      }
      // Step 3: the T3 consumer registers and signs in a Customer on each and replays every credential.
      const rows = await probeIsolation({
        production: { baseUrl: baseUrl(production), guestOrderCookie: fixtures.production.guestOrderCookie },
        testing: { baseUrl: baseUrl(testing), guestOrderCookie: fixtures.testing.guestOrderCookie },
      });
      const report = formatReport(rows);
      printed.push(report);
      console.log(report);
      expect(rows).toHaveLength(12);
      expect(isolationHeld(rows), report).toBe(true);
    });

  it('N-54-01 step 4: a testing jar given the production schema is refused and changes nothing there',
    { timeout: jarTimeoutMs + 3 * marginMs }, async () => {
      const schema = checkedRole(production.role);
      const productionCaptures = await settledCaptures(production, 1);
      const before = await settledCounts(production);
      const misroutedCapture = path.join(captureBase, `t54-misrouted-${run}`);
      createDirectory(misroutedCapture);

      const jar = startJar('misrouted', jarEnvironment(testing, {
        SERVER_PORT: String(refusedPort), DB_PORT: production.cluster, DB_USERNAME: production.role,
        DB_PASSWORD: production.password, APP_NOTIFICATIONS_CAPTURE_DIRECTORY: misroutedCapture,
      }));
      const { code, log } = await refusedStart(jar, readinessTimeoutMs);

      expect(code, 'the misrouted jar exits non-zero').not.toBe(0);
      expect(log).toContain(claimRule);
      expect(await settledCounts(production), 'changelog, outbox and delivery counts').toBe(before);
      expect(clusterSql(production.cluster, `SELECT environment FROM ${schema}.environment_identity`)).toBe('production');
      expect(clusterSql(production.cluster, `SELECT coalesce(bool_or(locked), false) FROM ${schema}.databasechangeloglock`))
        .toBe('f');
      expect(captureFiles(misroutedCapture)).toEqual([]);
      expect(captureFiles(production)).toEqual(productionCaptures);
    });

  it('N-54-01 step 5: each identity refuses the other identity\'s namespace prefix and writes no file',
    { timeout: 2 * readinessTimeoutMs + marginMs }, async () => {
      const cases = [
        { target: testing, namespace: `demo-testing-${run}`, rule: testingNamespaceRule },
        { target: production, namespace: `test-demo-prod-${run}`, rule: productionNamespaceRule },
      ];
      for (const { target, namespace, rule } of cases) {
        const listing = storageListing(target.storageRoot);
        const jar = startJar(`namespace-${target.name}`, jarEnvironment(target,
          { SERVER_PORT: String(refusedPort), APP_STORAGE_NAMESPACE: namespace }));
        const { code, log } = await refusedStart(jar, readinessTimeoutMs);

        expect(code, `the ${target.name} jar exits non-zero`).not.toBe(0);
        expect(log).toContain(rule);
        expect(log, 'the namespace is not echoed').not.toContain(namespace);
        expect(existsSync(path.join(target.storageRoot, namespace))).toBe(false);
        expect(storageListing(target.storageRoot)).toEqual(listing);
      }
    });

  it('N-54-01 step 6: a testing guest Order is captured only in the testing directory',
    { timeout: jarTimeoutMs + 2 * marginMs }, async () => {
    // Each fixture guest Order sends one SMS; both directories settle before the comparison.
    const testingBefore = await settledCaptures(testing, 1);
    const productionBefore = await settledCaptures(production, 1);
    const productionCounts = await settledCounts(production);

    await placeAndOpenGuestOrder(testing, fixtures.testing);
    const testingAfter = await settledCaptures(testing, testingBefore.length + 1);

    expect(testingAfter, 'exactly one new testing capture').toHaveLength(testingBefore.length + 1);
    expect(captureFiles(production)).toEqual(productionBefore);
    expect(await settledCounts(production), 'production outbox unchanged').toBe(productionCounts);
  });

  it('N-54-02 a jar with APP_ENVIRONMENT unset, blank or staging exits with the fixed rule and creates no table',
    { timeout: 3 * identityRefusalMs + marginMs }, async () => {
      const target: Instance = {
        ...testing, role: `mw_t54u_${run}`, password: randomBytes(24).toString('hex'), port: refusedPort,
        storageRoot: path.join(storageBase, `t54-unset-${run}`), capture: path.join(captureBase, `t54-unset-${run}`),
      };
      secrets.push(target.password);
      allocateRole(target.cluster, target.role, target.password);
      createDirectory(target.storageRoot);
      createDirectory(target.capture);

      for (const [label, value] of [['unset', undefined], ['blank', ''], ['staging', 'staging']] as const) {
        const jar = startJar(`identity-${label}`, jarEnvironment(target, { APP_ENVIRONMENT: value }));
        const { code, log } = await refusedStart(jar, identityRefusalMs);

        expect(code, `the ${label} identity exits non-zero`).not.toBe(0);
        expect(log).toContain(identityRule);
        if (value === 'staging') expect(log, 'the value is not echoed').not.toContain('staging');
        expect(clusterSql(target.cluster, `SELECT count(*) FROM information_schema.tables WHERE table_schema = '${target.role}'`))
          .toBe('0');
        expect(storageListing(target.storageRoot)).toEqual([]);
        expect(captureFiles(target.capture)).toEqual([]);
      }
    });

  it('N-54-01 step 7: no log or printed report carries a secret, token or personal data', () => {
    const outputs = [...printed, ...jars.map((jar) => readFileSync(jar.logPath, 'utf8'))];
    expect(outputs.length).toBeGreaterThan(2);
    expect(secrets.length).toBeGreaterThan(8);
    for (const output of outputs) {
      for (const value of [...secrets, ...personal]) {
        expect(output.includes(value), 'a secret or personal value in the output').toBe(false);
      }
    }
  });
});
