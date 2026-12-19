import { randomBytes, randomInt } from 'node:crypto';
import { expect, it } from 'vitest';
import { ApiError } from '../src/lib/api';
import { dhakaToday } from '../src/lib/discounts';
import { downloadReportCsv, loadReportSummary, projectReportSummary } from '../src/lib/reports';
import { createSessionClient } from '../src/lib/session';
import { registerUser } from '../src/lib/user';
import { assertAwayFromDhakaMidnight, dateOffset } from './browser/discountSupport';
import {
  expectExportHeaders, expectReport, expectReportCsv, parseReportCsv, readOnlyExclusions, reportCsvHeader,
  reportExportFileName, reportKeyOrder, reportQueryString, reportRoutes, type ReportBody, type ReportQuery,
} from './browser/reportsSupport';
import { grantRole, tableFingerprints, testSchemaVariable } from './browser/testApi';
import contract from './fixtures/reportsContract.json';

// Ticket 50 at the real API in plain Node. N-50-01 (Sanity failure path): the report route refuses a caller without a
// Bearer token with the bounded 401 and a fresh Customer with the bounded 403; under the harness a fresh Moderator reads
// `period=TODAY` (200, the exact keys), `from` after `to` is the bounded 400 and a DeliveryPerson is 403. N-50-02 reads the
// packaged contract through `loadReportSummary` (the same-story consumer), checks it against the fixture and proves the
// reads write nothing. N-50-03 is the refusal matrix on the jar. Staff users exist only through the harness's operator SQL
// (`grantRole`), so those cases are skipped without it. Access tokens live 10 s and Node fetch keeps no refresh cookie, so
// each phase signs in afresh. Written test-first on 2026-12-16: until the route exists every GET is refused as 401.
//
// Ticket 51 adds the export route `GET /api/staff/reports/summary/export`. N-51-01 (Sanity failure path) refuses a caller
// without a Bearer token and a fresh Customer, and under the harness a fresh Moderator downloads `period=TODAY` (the CSV
// equals the JSON summary of the same phase) while `from` after `to` and `include=customers` are the bounded 400. N-51-02
// reads the packaged contract for the three presets and a past week by a Moderator and an Admin, compares the layout with the
// `export.csv` string of the contract fixture through the same strict parser, proves the downloads write nothing and
// refuses unsupported queries, write methods and a DeliveryPerson. The client path is `downloadReportCsv` of `src/lib/reports.ts`;
// `exportCsv` below is the plain fetch that keeps the headers and the unauthenticated or raw-method legs a client cannot send.

const route = reportRoutes.summary;
const inHarness = Boolean(process.env[testSchemaVariable]);
const midnightCrossed = 'crossed Asia/Dhaka midnight; rerun';

function apiBase(): string {
  const baseUrl = process.env.MEDI_WISH_API_URL;
  if (!baseUrl) throw new Error('Set MEDI_WISH_API_URL to the running test backend before integration tests.');
  return baseUrl;
}

function syntheticUser(prefix: string) {
  return { username: `${prefix}.${randomBytes(4).toString('hex')}`, mobile: `018${randomInt(10_000_000, 100_000_000)}`,
    password: `Synthetic-${randomBytes(8).toString('hex')}` };
}
type SyntheticUser = ReturnType<typeof syntheticUser>;

/** A fresh Customer, or the same User with `role` given through operator SQL. */
async function freshUser(prefix: string, role?: 'ADMIN' | 'MODERATOR' | 'DELIVERY_PERSON'): Promise<SyntheticUser> {
  const user = syntheticUser(prefix);
  await registerUser(user, { baseUrl: apiBase() });
  if (role) grantRole(user.username, role);
  return user;
}

/** A fresh access token per phase. */
async function accessToken(user: SyntheticUser): Promise<string> {
  return (await createSessionClient({ baseUrl: apiBase() }).signIn(user.username, user.password)).accessToken;
}

/** A signed-in session client (for `loadReportSummary`), fresh for one short phase. */
async function signedIn(user: SyntheticUser) {
  const session = createSessionClient({ baseUrl: apiBase() });
  await session.signIn(user.username, user.password);
  return session;
}

type Answer = { status: number; cacheControl: string; requestId: string | null; text: string; body: Record<string, unknown> };

async function send(path: string, token: string | null,
  init: { method?: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE'; headers?: Record<string, string> } = {}): Promise<Answer> {
  const headers: Record<string, string> = { ...init.headers };
  if (token !== null) headers.Authorization = `Bearer ${token}`;
  const response = await fetch(new URL(path, apiBase()), { method: init.method ?? 'GET', headers });
  const text = await response.text();
  return { status: response.status, cacheControl: response.headers.get('cache-control') ?? '',
    requestId: response.headers.get('x-request-id'), text, body: text === '' ? {} : JSON.parse(text) as Record<string, unknown> };
}

const read = (query: string, token: string | null) => send(`${route}${query === '' ? '' : `?${query}`}`, token);

type Download = { status: number; headers: Record<string, string>; bytes: Buffer };

/** The export answer as bytes (the BOM must survive), whatever the status; `query` is the raw query string. */
async function exportCsv(query: string, token: string | null): Promise<Download> {
  const headers: Record<string, string> = {};
  if (token !== null) headers.Authorization = `Bearer ${token}`;
  const response = await fetch(new URL(`${reportRoutes.export}${query === '' ? '' : `?${query}`}`, apiBase()), { headers });
  return { status: response.status, headers: Object.fromEntries(response.headers), bytes: Buffer.from(await response.arrayBuffer()) };
}

/** A refused export is the bounded JSON envelope, never a CSV. */
function expectExportRefused(answer: Download, status: number, code: string): void {
  expect(answer.status).toBe(status);
  expect(answer.headers['content-type'] ?? '').toContain('application/json');
  expect(answer.headers['content-disposition'], 'no attachment on a refusal').toBeUndefined();
  const body = JSON.parse(answer.bytes.toString('utf8')) as Record<string, unknown>;
  expect(Object.keys(body).sort()).toEqual(['code', 'message', 'requestId']);
  expect(body.code).toBe(code);
  expect(body.requestId).toBe(answer.headers['x-request-id']);
}

/** The bounded envelope: exactly `code`, `message` and `requestId`, correlated and `no-store`. */
function expectEnvelope(answer: Answer, status: number, code: string): void {
  expect(answer.status).toBe(status);
  expect(answer.cacheControl).toContain('no-store');
  expect(Object.keys(answer.body).sort()).toEqual(['code', 'message', 'requestId']);
  expect(answer.body.code).toBe(code);
  expect(answer.body.requestId).toBe(answer.requestId);
}

/** A CSRF token and the cookies that go with it, as a browser holds them (double-submit). */
async function csrf(): Promise<{ token: string; cookie: string }> {
  const response = await fetch(new URL('/api/auth/csrf', apiBase()));
  expect(response.status).toBe(200);
  const { csrfToken } = await response.json() as { csrfToken: string };
  const cookie = response.headers.getSetCookie().map((line) => line.split(';')[0]).join('; ');
  return { token: csrfToken, cookie };
}

/** Whether the Dhaka date moved while `run` ran; an environment block, not a test failure. */
async function withinDhakaDay<T>(run: (today: string) => Promise<T>): Promise<T> {
  assertAwayFromDhakaMidnight();
  const today = dhakaToday();
  const result = await run(today);
  if (dhakaToday() !== today) throw new Error(midnightCrossed);
  return result;
}

const expectFixtureShape = (body: unknown) => {
  const record = body as Record<string, unknown>;
  expect(Object.keys(record)).toEqual(Object.keys(contract.success.lastSevenDays));
  expect(Object.keys(record)).toEqual(reportKeyOrder);
  for (const key of reportKeyOrder) {
    expect(typeof record[key], `${key} has the fixture's type`)
      .toBe(typeof (contract.success.lastSevenDays as Record<string, unknown>)[key]);
  }
};

it('N-50-01 the report route refuses a caller without a Bearer token with the bounded 401 and a fresh Customer with the 403', async () => {
  expectEnvelope(await read('period=TODAY', null), 401, 'AUTHENTICATION_REQUIRED');
  expectEnvelope(await read('', null), 401, 'AUTHENTICATION_REQUIRED');
  const customer = await freshUser('rptcust');
  expectEnvelope(await read('period=TODAY', await accessToken(customer)), 403, 'ACCESS_DENIED');
}, 120_000);

it.skipIf(!inHarness)('N-50-01 a Moderator reads the exact keys; from after to is the bounded 400; a DeliveryPerson is the 403', async () => {
  const moderator = await freshUser('rptmod', 'MODERATOR');
  const delivery = await freshUser('rptdp', 'DELIVERY_PERSON');
  const today = dhakaToday();
  const token = await accessToken(moderator);
  const today200 = await read('period=TODAY', token);
  expect(today200.status).toBe(200);
  expect(today200.cacheControl).toContain('no-store');
  expect(today200.requestId).not.toBeNull();
  expect(Object.keys(today200.body)).toEqual(reportKeyOrder);
  expect(today200.body.period).toBe('TODAY');
  expectEnvelope(await read(`from=${dateOffset(today, -1)}&to=${dateOffset(today, -2)}`, token), 400, 'INVALID_REQUEST');
  expectEnvelope(await read('period=TODAY', await accessToken(delivery)), 403, 'ACCESS_DENIED');
}, 120_000);

it.skipIf(!inHarness)('N-50-02 the packaged contract: every read is accepted by loadReportSummary and the fixture shape, and writes nothing',
  async () => {
    const moderator = await freshUser('rptmod', 'MODERATOR');
    const admin = await freshUser('rptadm', 'ADMIN');
    await withinDhakaDay(async (today) => {
      const week = { from: dateOffset(today, -13), to: dateOffset(today, -7) };
      const queries: ReportQuery[] = [{ period: 'TODAY' }, { period: 'LAST_7_DAYS' }, { period: 'LAST_30_DAYS' }, week];
      const before = tableFingerprints(readOnlyExclusions);

      const moderatorReads = [];
      for (const query of queries) {
        const loaded = await loadReportSummary(await signedIn(moderator), query);
        moderatorReads.push(loaded);
        const raw = await read(reportQueryString(query), await accessToken(moderator));
        expect(raw.status).toBe(200);
        expect(raw.cacheControl, 'the report answer is no-store').toContain('no-store');
        expect(raw.requestId, 'the report answer is correlated').toBeTruthy();
        expectFixtureShape(raw.body);
        expectReport(raw.body, 'period' in query ? { period: query.period } : { period: 'CUSTOM', ...query });
        expect(projectReportSummary(raw.body), 'the strict projection accepts the real body').toEqual(raw.body);
        expect(loaded.period).toBe('period' in query ? query.period : 'CUSTOM');
      }
      expect(moderatorReads[0].from).toBe(today);
      expect(moderatorReads[0].to).toBe(today);
      expect(moderatorReads[1]).toMatchObject({ from: dateOffset(today, -6), to: today });
      expect(moderatorReads[2]).toMatchObject({ from: dateOffset(today, -29), to: today });
      expect(moderatorReads[3]).toMatchObject(week);

      for (const [index, query] of queries.entries()) {
        const { asOf: moderatorAsOf, ...moderatorFigures } = moderatorReads[index];
        const { asOf: adminAsOf, ...adminFigures } = await loadReportSummary(await signedIn(admin), query);
        expect(adminFigures, 'an Admin reads the same aggregates as a Moderator').toEqual(moderatorFigures);
        expect(Date.parse(adminAsOf) >= Date.parse(moderatorAsOf)).toBe(true);
      }

      expect(tableFingerprints(readOnlyExclusions), 'no report read changed any table').toEqual(before);
    });
  }, 180_000);

it('N-50-03 refused queries and methods are bounded, and a positive control is accepted', async () => {
  // Harness-free half: anonymous callers are 401 whatever the query, and a write method is 403 without CSRF, 401 with it.
  await withinDhakaDay(async (today) => {
    expectEnvelope(await read('from=2026-02-30&to=2026-03-01', null), 401, 'AUTHENTICATION_REQUIRED');
    expectEnvelope(await read(`from=${today}&to=${dateOffset(today, 1)}`, null), 401, 'AUTHENTICATION_REQUIRED');
    for (const path of ['/api/staff/reports', `${route}/`, `${route}/x`]) {
      expectEnvelope(await send(path, null), 401, 'AUTHENTICATION_REQUIRED');
    }
    for (const method of ['POST', 'PUT', 'PATCH', 'DELETE'] as const) {
      expectEnvelope(await send(route, null, { method }), 403, 'ACCESS_DENIED');
      const { token, cookie } = await csrf();
      expectEnvelope(await send(route, null, { method, headers: { 'X-XSRF-TOKEN': token, Cookie: cookie } }), 401,
        'AUTHENTICATION_REQUIRED');
    }
  });
}, 120_000);

it.skipIf(!inHarness)('N-50-03 the refusal matrix: single-cause 400s, the date limit pair, other roles and methods; nothing written',
  async () => {
    const moderator = await freshUser('rptmod', 'MODERATOR');
    const admin = await freshUser('rptadm', 'ADMIN');
    const delivery = await freshUser('rptdp', 'DELIVERY_PERSON');
    await withinDhakaDay(async (today) => {
      const before = tableFingerprints(readOnlyExclusions);
      // Access tokens live 10 s and these are sent explicitly, so each group signs in right before its requests.
      let token = await accessToken(moderator);
      const day = (offset: number) => dateOffset(today, offset);

      const positive = await read('period=TODAY', token);
      expect(positive.status, 'positive control').toBe(200);

      const refused: [string, string][] = [
        ['from after to', `from=${day(-1)}&to=${day(-2)}`],
        ['an impossible date', 'from=2026-02-30&to=2026-03-01'],
        ['a repeated from', `from=${day(-3)}&from=${day(-2)}&to=${day(-1)}`],
        ['a repeated to', `from=${day(-3)}&to=${day(-2)}&to=${day(-1)}`],
        ['period with dates', `period=TODAY&from=${day(-1)}&to=${day(-1)}`],
        ['one date only (from)', `from=${day(-1)}`],
        ['one date only (to)', `to=${day(-1)}`],
        ['a lower-case period', 'period=today'],
        ['period=CUSTOM', 'period=CUSTOM'],
        ['a repeated period', 'period=TODAY&period=TODAY'],
        ['an empty period', 'period='],
        ['an empty from', `from=&to=${day(-1)}`],
        ['an unknown key', 'trackingNumber=MW-7K3Q-92XD'],
        ['an unknown key beside a period', 'period=TODAY&extra=1'],
        ['a 367-day range', `from=${day(-366)}&to=${day(0)}`],
        ['a malformed date', `from=${day(-2)}T00:00&to=${day(-1)}`],
        ['no query', ''],
      ];
      for (const [name, query] of refused) {
        const answer = await read(query, token);
        expect(answer.status, `${name} is refused`).toBe(400);
        expectEnvelope(answer, 400, 'INVALID_REQUEST');
      }

      // The inclusive 366-day limit and the Dhaka date limit, as a pair around "tomorrow".
      token = await accessToken(moderator);
      expect((await read(`from=${day(-365)}&to=${day(0)}`, token)).status, 'a 366-day range is accepted').toBe(200);
      expectEnvelope(await read(`from=${day(0)}&to=${day(1)}`, token), 400, 'INVALID_REQUEST');
      expect((await read(`from=${day(0)}&to=${day(0)}`, token)).status, 'to = today is accepted').toBe(200);

      // Other roles are refused before the query is read.
      const deliveryToken = await accessToken(delivery);
      expectEnvelope(await read('period=TODAY', deliveryToken), 403, 'ACCESS_DENIED');
      expectEnvelope(await read('from=2026-02-30&to=2026-03-01', deliveryToken), 403, 'ACCESS_DENIED');

      // Write methods answer as the framework does: 403 without CSRF, 401 with it, for a Moderator and an Admin alike.
      for (const staff of [moderator, admin]) {
        let bearer = await accessToken(staff);
        for (const method of ['POST', 'PUT', 'PATCH', 'DELETE'] as const) {
          expectEnvelope(await send(route, bearer, { method }), 403, 'ACCESS_DENIED');
          const { token: csrfValue, cookie } = await csrf();
          expectEnvelope(await send(route, bearer, { method, headers: { 'X-XSRF-TOKEN': csrfValue, Cookie: cookie } }), 401,
            'AUTHENTICATION_REQUIRED');
        }
        // Other path shapes stay denied for a GET, even for an Admin. An expired token would pass this vacuously.
        bearer = await accessToken(staff);
        for (const path of ['/api/staff/reports', `${route}/`, `${route}/x`]) {
          expectEnvelope(await send(path, bearer), 401, 'AUTHENTICATION_REQUIRED');
        }
      }

      // One accepted read at the end: the matrix left the route working.
      expect((await read('period=LAST_7_DAYS', await accessToken(moderator))).status, 'positive control after the matrix').toBe(200);
      expect(tableFingerprints(readOnlyExclusions), 'nothing was written').toEqual(before);
    });
  }, 240_000);

it('N-50-03 a refused load is the bounded ApiError, not a figure', async () => {
  const customer = await freshUser('rptcust');
  const session = await signedIn(customer);
  await expect(loadReportSummary(session, { period: 'TODAY' })).rejects.toEqual(new ApiError('ACCESS_DENIED', 403));
}, 120_000);

it('N-51-01 the export route refuses a caller without a Bearer token with the bounded 401 and a fresh Customer with the 403', async () => {
  expectExportRefused(await exportCsv('period=TODAY', null), 401, 'AUTHENTICATION_REQUIRED');
  expectExportRefused(await exportCsv('', null), 401, 'AUTHENTICATION_REQUIRED');
  const customer = await freshUser('rptcsvcust');
  expectExportRefused(await exportCsv('period=TODAY', await accessToken(customer)), 403, 'ACCESS_DENIED');
  await expect(downloadReportCsv(await signedIn(customer), { period: 'TODAY' })).rejects.toEqual(new ApiError('ACCESS_DENIED', 403));
}, 120_000);

it.skipIf(!inHarness)('N-51-01 a Moderator downloads Today as a CSV equal to the JSON summary; from after to and include=customers are the bounded 400',
  async () => {
    const moderator = await freshUser('rptcsvmod', 'MODERATOR');
    await withinDhakaDay(async (today) => {
      const token = await accessToken(moderator);
      const started = Date.now();
      const file = await exportCsv('period=TODAY', token);
      const finished = Date.now();
      expect(file.status, 'the export is accepted').toBe(200);
      const name = expectExportHeaders(file.headers, file.bytes);
      const row = parseReportCsv(file.bytes);
      const summary = await read('period=TODAY', token);
      expect(summary.status).toBe(200);
      expect(name).toBe(reportExportFileName(today, today));
      expectReportCsv(row, summary.body as unknown as ReportBody, { window: { from: started, to: finished } });
      expect(row.period).toBe('TODAY');

      // The client path: the same file name and the same figures, a refusal as the bounded ApiError.
      const session = await signedIn(moderator);
      const viaClient = await downloadReportCsv(session, { period: 'TODAY' });
      expect(viaClient.fileName).toBe(name);
      expect(viaClient.blob.type).toMatch(/^text\/csv/i);
      expectReportCsv(parseReportCsv(Buffer.from(await viaClient.blob.arrayBuffer())), summary.body as unknown as ReportBody);
      await expect(downloadReportCsv(session, { from: dateOffset(today, -1), to: dateOffset(today, -2) }))
        .rejects.toEqual(new ApiError('INVALID_REQUEST', 400));

      expectExportRefused(await exportCsv(`from=${dateOffset(today, -1)}&to=${dateOffset(today, -2)}`, token), 400, 'INVALID_REQUEST');
      expectExportRefused(await exportCsv('include=customers', token), 400, 'INVALID_REQUEST');
      expect((await exportCsv('period=TODAY', token)).status, 'positive control after the refusals').toBe(200);
    });
  }, 120_000);

it.skipIf(!inHarness)('N-51-02 the packaged contract: M and A download the presets and a past week; each file equals the summary, the layout is the fixture\'s and nothing is written',
  async () => {
    const moderator = await freshUser('rptcsvmod', 'MODERATOR');
    const admin = await freshUser('rptcsvadm', 'ADMIN');
    // Created before the baseline: a new user is a write to users and user_roles, which the no-write oracle must not see.
    const delivery = await freshUser('rptcsvdp', 'DELIVERY_PERSON');
    const fixtureLines = contract.export.csv.slice(1).split('\r\n');
    await withinDhakaDay(async (today) => {
      const week = { from: dateOffset(today, -13), to: dateOffset(today, -7) };
      const queries: ReportQuery[] = [{ period: 'TODAY' }, { period: 'LAST_7_DAYS' }, { period: 'LAST_30_DAYS' }, week];
      const before = tableFingerprints(readOnlyExclusions);

      for (const [who, user] of [['a Moderator', moderator], ['an Admin', admin]] as const) {
        for (const query of queries) {
          const started = Date.now();
          const file = await exportCsv(reportQueryString(query), await accessToken(user));
          const finished = Date.now();
          expect(file.status, `${who} downloads ${reportQueryString(query)}`).toBe(200);
          const name = expectExportHeaders(file.headers, file.bytes);
          const row = parseReportCsv(file.bytes);
          const session = await signedIn(user);
          const summary = await loadReportSummary(session, query);
          expectReportCsv(row, summary, { window: { from: started, to: finished } });
          const viaClient = await downloadReportCsv(session, query);
          expect(viaClient.fileName, 'the client reads the server file name').toBe(reportExportFileName(summary.from, summary.to));
          expectReportCsv(parseReportCsv(Buffer.from(await viaClient.blob.arrayBuffer())), summary);
          expect(name, 'the attachment is named for the resolved dates').toBe(reportExportFileName(summary.from, summary.to));
          expect(row.period).toBe('period' in query ? query.period : 'CUSTOM');
          // One parser for both: the packaged file has the fixture's header row, record count and line endings.
          const lines = file.bytes.subarray(3).toString('utf8').split('\r\n');
          expect(file.bytes.subarray(0, 3), 'the BOM').toEqual(Buffer.from([0xef, 0xbb, 0xbf]));
          expect(lines, 'a header row, one data row and the final CRLF').toHaveLength(fixtureLines.length);
          expect(lines[0], 'the fixture\'s header row').toBe(fixtureLines[0]);
          expect(lines[0]).toBe(reportCsvHeader.join(','));
          expect(lines[2]).toBe('');
        }
      }
      const fixtureRow = parseReportCsv(Buffer.from(contract.export.csv, 'utf8'));
      expect(Object.keys(fixtureRow), 'the fixture and the file share one layout').toEqual([...reportCsvHeader]);

      const token = await accessToken(moderator);
      expect((await exportCsv('period=TODAY', token)).status, 'positive control').toBe(200);
      for (const query of [`from=${dateOffset(today, -1)}&to=${dateOffset(today, -2)}`, 'format=xlsx',
        'columns=customerName', `period=TODAY&include=orders`]) {
        expectExportRefused(await exportCsv(query, token), 400, 'INVALID_REQUEST');
      }
      for (const method of ['POST', 'PUT', 'PATCH', 'DELETE'] as const) {
        expectEnvelope(await send(reportRoutes.export, await accessToken(moderator), { method }), 403, 'ACCESS_DENIED');
        const { token: csrfValue, cookie } = await csrf();
        expectEnvelope(await send(reportRoutes.export, await accessToken(moderator),
          { method, headers: { 'X-XSRF-TOKEN': csrfValue, Cookie: cookie } }), 401, 'AUTHENTICATION_REQUIRED');
      }
      expectExportRefused(await exportCsv('period=TODAY', await accessToken(delivery)), 403, 'ACCESS_DENIED');
      expect((await exportCsv('period=LAST_7_DAYS', await accessToken(admin))).status, 'positive control after the refusals').toBe(200);

      expect(tableFingerprints(readOnlyExclusions), 'no export changed any table').toEqual(before);
    });
  }, 240_000);
