import { keys } from './addresses';
import { boundedError, invalidResponse, readJsonResponse, requestFailure } from './api';
import { formatTaka } from './catalog';
import { isCalendarDate } from './discounts';
import { isCount, isInstant, moneyMinor } from './orders';
import type { SessionClient } from './session';

/** The server resolves a preset to its Asia/Dhaka dates, so the client sends only the name. */
export type ReportPreset = 'TODAY' | 'LAST_7_DAYS' | 'LAST_30_DAYS';
export type ReportQuery = { period: ReportPreset } | { from: string; to: string };
/** The totals of one period; `from` and `to` are inclusive Asia/Dhaka dates and money is exact decimal text. */
export type ReportSummary = {
  period: ReportPreset | 'CUSTOM'; from: string; to: string; timezone: 'Asia/Dhaka'; asOf: string; ordersPlaced: number;
  originalOrderValue: string; collected: string; refunded: string; netCollections: string;
};
export type ReportRangeProblem = 'choose' | 'order' | 'future' | 'length';

/** How often a visible report is read again, so that what is on screen stays within five minutes. */
export const reportRefreshMs = 240_000;

const maxRangeDays = 366;
const dayMs = 86_400_000;
const periods: unknown[] = ['TODAY', 'LAST_7_DAYS', 'LAST_30_DAYS', 'CUSTOM'];
const amountPattern = /^(?:0|[1-9]\d{0,10})\.\d{2}$/;
/** A UTC instant with 0, 3, 6 or 9 fraction digits. */
export const asOfPattern = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.(?:\d{3}){1,3})?Z$/;
const isAmount = (value: unknown): value is string => typeof value === 'string' && amountPattern.test(value);

/** Whether `net` is the canonical text of collected minus refunded: a `-` exactly when negative, never `-0.00`. */
function isNet(net: unknown, collected: string, refunded: string): boolean {
  if (typeof net !== 'string') return false;
  const expected = moneyMinor(collected) - moneyMinor(refunded);
  const magnitude = net.startsWith('-') ? net.slice(1) : net;
  return isAmount(magnitude) && net.startsWith('-') === expected < 0n
    && moneyMinor(magnitude) === (expected < 0n ? -expected : expected);
}

export function projectReportSummary(body: unknown): ReportSummary | undefined {
  if (!keys(body, ['period', 'from', 'to', 'timezone', 'asOf', 'ordersPlaced', 'originalOrderValue', 'collected',
    'refunded', 'netCollections'])
    || !periods.includes(body.period) || !isCalendarDate(body.from) || !isCalendarDate(body.to) || body.from > body.to
    || body.timezone !== 'Asia/Dhaka' || !isInstant(body.asOf) || !asOfPattern.test(body.asOf) || !isCount(body.ordersPlaced)
    || !isAmount(body.originalOrderValue) || !isAmount(body.collected) || !isAmount(body.refunded)
    || !isNet(body.netCollections, body.collected, body.refunded)) return undefined;
  return body as ReportSummary;
}

export function reportQueryString(query: ReportQuery): string {
  return new URLSearchParams('period' in query ? { period: query.period } : { from: query.from, to: query.to }).toString();
}

/** The CSV of the same period as the totals; the server resolves a preset itself, so the file names its own dates. */
export function reportExportPath(query: ReportQuery): string {
  return `/api/staff/reports/summary/export?${reportQueryString(query)}`;
}

const exportFileNamePattern = /^medi-wish-report-\d{8}-\d{8}\.csv$/;

/**
 * Downloads the report file of `query`: the blob and the server's file name when it has the expected form, otherwise a
 * fixed one. A `200` that is not CSV is an invalid response. One request, never retried here.
 */
export function downloadReportCsv(session: Pick<SessionClient, 'authenticatedFetch'>, query: ReportQuery): Promise<{ blob: Blob; fileName: string }> {
  return session.authenticatedFetch(reportExportPath(query), { method: 'GET' }, async (response) => {
    if (!response.ok) throw await boundedError(response);
    const mediaType = (response.headers.get('Content-Type') ?? '').split(';')[0].trim().toLowerCase();
    if (mediaType !== 'text/csv') throw invalidResponse(response.status);
    let blob: Blob;
    try { blob = await response.blob(); } catch { throw requestFailure(); }
    const name = /filename="([^"]*)"/.exec(response.headers.get('Content-Disposition') ?? '')?.[1];
    return { blob, fileName: name && exportFileNamePattern.test(name) ? name : 'medi-wish-report.csv' };
  });
}

/** Reads the totals of `query`. An answer for another period or range is an invalid response. */
export function loadReportSummary(session: Pick<SessionClient, 'authenticatedFetch'>, query: ReportQuery): Promise<ReportSummary> {
  return session.authenticatedFetch(`/api/staff/reports/summary?${reportQueryString(query)}`, {}, async (response) => {
    if (!response.ok) throw await boundedError(response);
    const summary = response.status === 200 ? projectReportSummary(await readJsonResponse(response)) : undefined;
    const echoed = summary && ('period' in query ? summary.period === query.period
      : summary.period === 'CUSTOM' && summary.from === query.from && summary.to === query.to);
    if (!summary || !echoed) throw invalidResponse(response.status);
    return summary;
  });
}

/** Why a custom range cannot be asked for, or null. `today` is the Asia/Dhaka date; both ends are included. */
export function customRangeProblem(from: string, to: string, today: string): ReportRangeProblem | null {
  if (!isCalendarDate(from) || !isCalendarDate(to)) return 'choose';
  if (from > to) return 'order';
  if (to > today) return 'future';
  return (Date.parse(to) - Date.parse(from)) / dayMs >= maxRangeDays ? 'length' : null;
}

/** The time left until the next read, counted from the start of the last attempt; a clock set back cannot lengthen it. */
export function refreshDelay(startedAt: number, now: number, interval: number): number {
  return Math.min(Math.max(startedAt + interval - now, 0), interval);
}

/** As `formatTaka`, with a U+2212 minus before the symbol of a negative amount. */
export function formatSignedTaka(amount: string, symbol: string, locale: 'bn' | 'en' = 'en'): string {
  return amount.startsWith('-') ? `−${formatTaka(amount.slice(1), symbol, locale)}` : formatTaka(amount, symbol, locale);
}
