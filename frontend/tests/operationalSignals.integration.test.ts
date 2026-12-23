import { randomBytes, randomInt } from 'node:crypto';
import { expect, it } from 'vitest';
import { createSessionClient } from '../src/lib/session.ts';
import { registerUser } from '../src/lib/user.ts';
import { grantRole, testSchemaVariable, type GrantableRole } from './browser/testApi.ts';
import { readMetric, readOperationalHealth } from './operationalSignals.ts';

// Ticket 53 N-53-01 (frontend part of sanity S-53-04, with `npm run probe`): the T3 consumer against the packaged jar
// started by `tests/browser/testApi.ts`. An Admin and a Moderator read the protected health (any `operations` status:
// the jar runs the real monitor on a shared instance, so only the 4.2 keys are asserted; owner decision 2026-12-09:
// diagnostics are readable by Admin and Moderator); the Admin reads one named meter; a Customer is refused with `403`;
// no result carries a token. Needs the harness (`grantRole`), so it is skipped when its schema is unset.
// Written test-first on 2026-12-09, before `tests/operationalSignals.ts` and the protected routes exist.

function apiBase(): string {
  const baseUrl = process.env.MEDI_WISH_API_URL;
  if (!baseUrl) throw new Error('Set MEDI_WISH_API_URL to the running test backend before integration tests.');
  return baseUrl;
}

/** A synthetic User without an email. */
function syntheticUser(prefix: string) {
  return { username: `${prefix}.${randomBytes(4).toString('hex')}`, mobile: `017${randomInt(10_000_000, 100_000_000)}`,
    password: `Synthetic-${randomBytes(8).toString('hex')}` };
}
type SyntheticUser = ReturnType<typeof syntheticUser>;

/** A registered User; registration grants the Customer role. */
async function customerUser(prefix: string): Promise<SyntheticUser> {
  const user = syntheticUser(prefix);
  await registerUser(user, { baseUrl: apiBase() });
  return user;
}

async function staffUser(prefix: string, role: GrantableRole): Promise<SyntheticUser> {
  const user = await customerUser(prefix);
  grantRole(user.username, role);
  return user;
}

type HealthRead = Awaited<ReturnType<typeof readOperationalHealth>>;

/** Asserts the 4.2 projection keys only: the shared jar's monitor may report any `operations` status. */
function expectHealthKeys(health: HealthRead): void {
  expect(health.state).toBe('ok');
  if (health.state !== 'ok') return;
  expect(Object.keys(health.value).sort()).toEqual(['operations', 'status']);
  expect(['UP', 'DOWN', 'OUT_OF_SERVICE']).toContain(health.value.status);
  expect(Object.keys(health.value.operations).sort()).toEqual([
    'activeAlerts', 'checkedAt', 'lastPassAt', 'oldestOverdue', 'recentlyExhausted', 'status', 'worker',
  ]);
  expect(['UNKNOWN', 'UP', 'DOWN']).toContain(health.value.operations.status);
}

/** A fresh access token right before each read: Node fetch keeps no refresh cookie, and test access tokens live 10 s. */
async function accessToken(user: SyntheticUser): Promise<string> {
  return (await createSessionClient({ baseUrl: apiBase() }).signIn(user.username, user.password)).accessToken;
}

it.skipIf(!process.env[testSchemaVariable])(
  'N-53-01 an Admin and a Moderator read protected health, the Admin one meter; a Customer is refused; no token is printed',
  async () => {
    const admin = await staffUser('t53admin', 'ADMIN');
    const moderator = await staffUser('t53mod', 'MODERATOR');
    const customer = await customerUser('t53cust');
    const tokens: string[] = [];

    const healthToken = await accessToken(admin);
    tokens.push(healthToken);
    const health = await readOperationalHealth(apiBase(), healthToken);
    expectHealthKeys(health);

    const metricToken = await accessToken(admin);
    tokens.push(metricToken);
    const metric = await readMetric(apiBase(), metricToken, 'http.server.requests');
    expect(metric.state).toBe('ok');
    if (metric.state !== 'ok') return;
    expect(Object.keys(metric.value).sort()).toEqual(['measurements', 'name']);
    expect(metric.value.name).toBe('http.server.requests');
    expect(metric.value.measurements.length).toBeGreaterThan(0);

    const moderatorToken = await accessToken(moderator);
    tokens.push(moderatorToken);
    const moderatorHealth = await readOperationalHealth(apiBase(), moderatorToken);
    expectHealthKeys(moderatorHealth);

    const customerToken = await accessToken(customer);
    tokens.push(customerToken);
    const refused = await readOperationalHealth(apiBase(), customerToken);
    expect(refused).toEqual({ state: 'forbidden' });

    const printed = JSON.stringify([health, metric, moderatorHealth, refused]);
    const users = [admin, moderator, customer];
    for (const value of [...tokens, ...users.map((user) => user.password), ...users.map((user) => user.mobile)]) {
      expect(printed.includes(value), 'no token, password or mobile in the results').toBe(false);
    }
  },
  60_000,
);
