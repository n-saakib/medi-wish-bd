import { expect, it, vi } from 'vitest';
import { ApiError } from '../src/lib/api';
import { dhakaToday } from '../src/lib/discounts';
import { loadStaffMostSold, projectStaffMostSold } from '../src/lib/mostSold';
import { downloadReportCsv, loadReportSummary, projectReportSummary } from '../src/lib/reports';
import { createStorefrontClient, projectPublicMostSoldProducts } from '../src/lib/storefront';
import { loadWorkQueues, projectWorkQueues } from '../src/lib/workQueues';
import { expectWorkQueues } from './browser/dashboardSupport';
import { assertAwayFromDhakaMidnight, dateOffset } from './browser/discountSupport';
import { checkPublicBody, checkStaffBody, staffRowKeys } from './browser/mostSoldSupport';
import {
  expectExportHeaders, expectReport, expectReportCsv, parseReportCsv, presetDates, reportCsvHeader,
  reportExportFileName, reportKeyOrder, type ReportQuery,
} from './browser/reportsSupport';
import { testSchemaVariable } from './browser/testApi';
import mostSoldContract from './fixtures/mostSoldContract.json';
import reportsContract from './fixtures/reportsContract.json';
import workQueuesContract from './fixtures/workQueuesContract.json';
import { apiBase, freshUser, recordingFetch, signedIn } from './integrationSupport';

vi.mock('server-only', () => ({})); // src/lib/storefront.ts imports it

/** Whether the Dhaka date moved while `run` ran; an environment block, not a test failure. */
async function withinDhakaDay(run: (today: string) => Promise<void>): Promise<void> {
  assertAwayFromDhakaMidnight();
  const today = dhakaToday();
  await run(today);
  if (dhakaToday() !== today) throw new Error('crossed Asia/Dhaka midnight; rerun');
}

/** Today, the two other presets and a past week. */
const reportQueries = (today: string): ReportQuery[] => [{ period: 'TODAY' }, { period: 'LAST_7_DAYS' },
  { period: 'LAST_30_DAYS' }, { from: dateOffset(today, -13), to: dateOffset(today, -7) }];
const reversedRange = (today: string) => ({ from: dateOffset(today, -1), to: dateOffset(today, -2) });

function expectReportShape(body: Record<string, unknown>): void {
  const example: Record<string, unknown> = reportsContract.success.lastSevenDays;
  expect(Object.keys(body)).toEqual(Object.keys(example));
  expect(Object.keys(body)).toEqual(reportKeyOrder);
  for (const key of reportKeyOrder) expect(typeof body[key], `${key} has the fixture's type`).toBe(typeof example[key]);
}

/** The fixture's keys and value types, at every level the populated example has. */
function expectQueuesShape(body: ReturnType<typeof expectWorkQueues>): void {
  const example = workQueuesContract.success.populated;
  expect(Object.keys(body)).toEqual(Object.keys(example));
  for (const key of Object.keys(example) as (keyof typeof example)[]) {
    expect(typeof body[key], `${key} has the fixture's type`).toBe(typeof example[key]);
  }
  expect(body.agingBoundaryHours).toHaveLength(example.agingBoundaryHours.length);
  for (const [index, entry] of body.queues.entries()) {
    expect(Object.keys(entry), `queue ${index}`).toEqual(Object.keys(example.queues[index]));
    expect(entry.queue).toBe(example.queues[index].queue);
    expect(typeof entry.count).toBe('number');
    expect(entry.oldestSince === null || typeof entry.oldestSince === 'string').toBe(true);
  }
  expect(Object.keys(body.deliveryLoad)).toEqual(Object.keys(example.deliveryLoad));
  for (const person of body.deliveryLoad.people) expect(Object.keys(person)).toEqual(Object.keys(example.deliveryLoad.people[0]));
}

it.skipIf(!process.env[testSchemaVariable])('N-50-01, N-50-02 and N-50-03 the report client accepts every period and maps a reversed range to 400', async () => {
  const moderator = await freshUser('rptmod', 'MODERATOR');
  await withinDhakaDay(async (today) => {
    const reads = [];
    for (const query of reportQueries(today)) {
      const recorder = recordingFetch();
      const loaded = await loadReportSummary(await signedIn(moderator, recorder), query);
      reads.push(loaded);
      const raw = recorder.last();
      expect(raw.status).toBe(200);
      expect(raw.headers.get('cache-control'), 'the report answer is no-store').toContain('no-store');
      expect(raw.headers.get('x-request-id'), 'the report answer is correlated').toBeTruthy();
      expectReportShape(raw.body);
      expectReport(raw.body, 'period' in query ? { period: query.period } : { period: 'CUSTOM', ...query });
      expect(projectReportSummary(raw.body), 'the strict projection accepts the real body').toEqual(raw.body);
      expect(loaded.period).toBe('period' in query ? query.period : 'CUSTOM');
    }
    expect(reads[0].from).toBe(today);
    expect(reads[0].to).toBe(today);
    expect(reads[1]).toMatchObject({ from: dateOffset(today, -6), to: today });
    expect(reads[2]).toMatchObject({ from: dateOffset(today, -29), to: today });
    expect(reads[3]).toMatchObject({ from: dateOffset(today, -13), to: dateOffset(today, -7) });

    await expect(loadReportSummary(await signedIn(moderator), reversedRange(today)))
      .rejects.toEqual(new ApiError('INVALID_REQUEST', 400));
  });
}, 180_000);

it.skipIf(!process.env[testSchemaVariable])('N-51-01 and N-51-02 the downloaded CSV equals the summary of the same period; a reversed range is 400', async () => {
  const moderator = await freshUser('rptcsvmod', 'MODERATOR');
  const fixtureLines = reportsContract.export.csv.slice(1).split('\r\n');
  const fixtureRow = parseReportCsv(Buffer.from(reportsContract.export.csv, 'utf8'));
  expect(Object.keys(fixtureRow), 'the fixture and the file share one layout').toEqual([...reportCsvHeader]);
  await withinDhakaDay(async (today) => {
    for (const query of reportQueries(today)) {
      const recorder = recordingFetch();
      const session = await signedIn(moderator, recorder);
      const started = Date.now();
      const file = await downloadReportCsv(session, query);
      const finished = Date.now();
      const wire = recorder.last();
      expect(wire.status).toBe(200);
      const name = expectExportHeaders(Object.fromEntries(wire.headers), wire.bytes);
      const row = parseReportCsv(wire.bytes);
      const summary = await loadReportSummary(session, query);
      expectReportCsv(row, summary, { window: { from: started, to: finished } });
      expect(row.period).toBe('period' in query ? query.period : 'CUSTOM');
      const { from, to } = 'period' in query ? presetDates(query.period, today) : query;
      expect(name, 'the attachment is named for the resolved dates').toBe(reportExportFileName(from, to));
      expect(file.fileName, 'the client reads the server file name').toBe(name);
      expect(file.blob.type).toMatch(/^text\/csv/i);
      expectReportCsv(parseReportCsv(Buffer.from(await file.blob.arrayBuffer())), summary);
      // The packaged file has the fixture's header row, record count and line endings.
      expect(wire.bytes.subarray(0, 3), 'the BOM').toEqual(Buffer.from([0xef, 0xbb, 0xbf]));
      const lines = wire.bytes.subarray(3).toString('utf8').split('\r\n');
      expect(lines, 'a header row, one data row and the final CRLF').toHaveLength(fixtureLines.length);
      expect(lines[0], 'the fixture\'s header row').toBe(fixtureLines[0]);
      expect(lines[0]).toBe(reportCsvHeader.join(','));
      expect(lines[2]).toBe('');
    }

    await expect(downloadReportCsv(await signedIn(moderator), reversedRange(today)))
      .rejects.toEqual(new ApiError('INVALID_REQUEST', 400));
  });
}, 240_000);

it.skipIf(!process.env[testSchemaVariable])('N-48-01 and N-48-02 the work-queue client accepts the packaged answer', async () => {
  const moderator = await freshUser('wqmod', 'MODERATOR');
  const recorder = recordingFetch();
  const loaded = await loadWorkQueues(await signedIn(moderator, recorder));
  const raw = recorder.last();
  expect(raw.status, 'the work-queue read is accepted').toBe(200);
  expect(raw.headers.get('cache-control'), 'the work-queue answer is no-store').toContain('no-store');
  expect(raw.headers.get('x-request-id'), 'the work-queue answer is correlated').toMatch(/^[A-Za-z0-9_-]{1,64}$/);
  expectQueuesShape(expectWorkQueues(raw.body));
  expect(projectWorkQueues(raw.body), 'the strict projection accepts the real body').toEqual(raw.body);
  expectQueuesShape(expectWorkQueues(loaded));
  expect(loaded.agingBoundaryHours, 'the packaged boundaries')
    .toEqual(workQueuesContract.success.populated.agingBoundaryHours);
}, 120_000);

it.skipIf(!process.env[testSchemaVariable])('E2E-49-30 and E2E-49-31 the public and staff Most Sold clients accept the packaged answers', async () => {
  const moderator = await freshUser('msmod', 'MODERATOR');

  const publicRecorder = recordingFetch();
  const cards = await createStorefrontClient({ baseUrl: apiBase(), fetch: publicRecorder.fetch }).mostSoldProducts();
  const publicRaw = publicRecorder.last();
  expect(publicRaw.status).toBe(200);
  expect(publicRaw.headers.get('cache-control')).toBe('no-store');
  expect(publicRaw.headers.get('x-request-id'), 'the public answer is correlated').toBeTruthy();
  expect(Object.keys(publicRaw.body)).toEqual(Object.keys(mostSoldContract.public.calculated));
  for (const card of publicRaw.body.items as Record<string, unknown>[]) {
    expect(Object.keys(card).sort()).toEqual(Object.keys(mostSoldContract.public.calculated.items[0]).sort());
  }
  expect(projectPublicMostSoldProducts(publicRaw.body), 'the strict projection accepts the real body')
    .toEqual(publicRaw.body.items);
  expect(cards).toEqual(checkPublicBody(publicRaw.body));

  const staffRecorder = recordingFetch();
  await loadStaffMostSold(await signedIn(moderator, staffRecorder));
  const staffRaw = staffRecorder.last();
  expect(staffRaw.status).toBe(200);
  expect(staffRaw.headers.get('cache-control'), 'the staff answer is no-store').toContain('no-store');
  expect(staffRaw.headers.get('x-request-id'), 'the staff answer is correlated').toBeTruthy();
  expect(Object.keys(staffRaw.body)).toEqual(Object.keys(mostSoldContract.staff.calculated));
  for (const row of staffRaw.body.items as Record<string, unknown>[]) expect(Object.keys(row)).toEqual(staffRowKeys);
  expect(projectStaffMostSold(staffRaw.body), 'the strict projection accepts the real body').toEqual(staffRaw.body);
  checkStaffBody(staffRaw.body);
}, 120_000);
