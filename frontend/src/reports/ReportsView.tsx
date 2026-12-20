'use client';

import { useEffect, useRef, useState, type FormEvent } from 'react';
import { useFormatter, useLocale, useTranslations } from 'next-intl';
import type { Locale } from '../i18n/locale';
import { useSession } from '../auth/SessionProvider';
import { useSessionRedirect } from '../auth/sessionRedirect';
import { ApiError } from '../lib/api';
import { formatTaka } from '../lib/catalog';
import { saveFile } from '../lib/catalogExport';
import { dhakaDateValue, formatDate, formatDateTime } from '../lib/dateTime';
import {
  customRangeProblem, downloadReportCsv, formatSignedTaka, loadReportSummary, refreshDelay, reportRefreshMs,
  type ReportPreset, type ReportQuery, type ReportRangeProblem, type ReportSummary,
} from '../lib/reports';
import { Alert } from '../shell/Alert';
import { Icon } from '../shell/Icon';
import { MostSoldCard } from './MostSoldCard';

const presets: ReportPreset[] = ['TODAY', 'LAST_7_DAYS', 'LAST_30_DAYS'];

/** `failed` keeps any totals on screen; `denied` and `dates` (a `400`) clear them and stop the scheduled reads. */
type Failure = 'failed' | 'denied' | 'dates';
type RangeForm = { from: string; to: string; problem?: ReportRangeProblem; field?: 'from' | 'to' };
const dhakaToday = () => dhakaDateValue(Date.now());

/** `/staff/reports`: aggregate totals for one period, for staff only. Nothing is read before the session is staff. */
export function ReportsView() {
  const session = useSession();
  const t = useTranslations('staffReports');
  useSessionRedirect('staff');
  if (!session.profile || session.staff !== true || session.signingOut) {
    return session.restoring ? <p role="status" className="muted">{t('loading')}</p> : null;
  }
  return <Report key={session.generation} />;
}

/**
 * The period lives only here, so a reload is the last 30 days. While the tab is visible the period is read again every
 * `reportRefreshMs` from the start of the previous attempt; a hidden tab sends nothing and reads at once, when due, on
 * return. Only the latest read may change the page, and a failed one never changes the totals' time.
 */
function Report() {
  const t = useTranslations('staffReports');
  const errors = useTranslations('errors');
  const format = useFormatter();
  const locale = useLocale() as Locale;
  const currency = useTranslations('storefront')('currency');
  const { authenticatedFetch } = useSession();
  // A new object each time, so that Show with the range already shown reads it again.
  const [applied, setApplied] = useState<{ query: ReportQuery }>({ query: { period: 'LAST_30_DAYS' } });
  const [summary, setSummary] = useState<ReportSummary | null>(null);
  const [failure, setFailure] = useState<Failure | null>(null);
  const [busy, setBusy] = useState(false);
  const [downloading, setDownloading] = useState(false);
  const [downloadFailed, setDownloadFailed] = useState(false);
  const [range, setRange] = useState<RangeForm | null>(null);
  const read = useRef<() => void>(() => {});
  const refreshButton = useRef<HTMLButtonElement>(null);
  const refocus = useRef(false);
  const downloadButton = useRef<HTMLButtonElement>(null);
  const refocusDownload = useRef(false);
  const downloadRunning = useRef(false);
  const mounted = useRef(true);
  const fromInput = useRef<HTMLInputElement>(null);
  const toInput = useRef<HTMLInputElement>(null);

  useEffect(() => {
    let active = true;
    let latest = 0;
    let startedAt = -Infinity;
    let stopped = false;
    let timer: ReturnType<typeof setTimeout> | undefined;

    function schedule() {
      clearTimeout(timer);
      if (stopped || document.visibilityState === 'hidden') return;
      timer = setTimeout(load, refreshDelay(startedAt, Date.now(), reportRefreshMs));
    }
    function load() {
      const sequence = ++latest;
      const current = () => active && sequence === latest;
      startedAt = Date.now();
      stopped = false;
      // A disabled button loses focus in the browser; it gets it back when the read ends.
      if (document.activeElement === refreshButton.current) refocus.current = true;
      setBusy(true);
      loadReportSummary({ authenticatedFetch }, applied.query).then(
        (loaded) => {
          if (!current()) return;
          setSummary(loaded);
          setFailure(null);
          setBusy(false);
        },
        (reason: unknown) => {
          if (!current()) return;
          const status = reason instanceof ApiError ? reason.status : 0;
          // A 401 ends the session, which unmounts this view.
          if (status === 403 || status === 400) {
            stopped = true;
            clearTimeout(timer);
            setSummary(null);
            // The totals the alert belonged to are gone with them.
            setDownloadFailed(false);
          }
          setFailure(status === 403 ? 'denied' : status === 400 ? 'dates' : 'failed');
          setBusy(false);
        },
      );
      schedule();
    }

    read.current = load;
    document.addEventListener('visibilitychange', schedule);
    schedule();
    return () => {
      active = false;
      clearTimeout(timer);
      document.removeEventListener('visibilitychange', schedule);
    };
  }, [applied, authenticatedFetch]);

  useEffect(() => {
    if (busy || !refocus.current) return;
    refocus.current = false;
    if (document.activeElement === document.body) refreshButton.current?.focus();
  }, [busy]);

  useEffect(() => {
    if (downloading || !refocusDownload.current) return;
    refocusDownload.current = false;
    if (document.activeElement === document.body) downloadButton.current?.focus();
  }, [downloading]);

  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);

  function choose(query: ReportQuery) {
    setSummary(null);
    setFailure(null);
    setDownloadFailed(false);
    setApplied({ query });
  }
  function choosePreset(period: ReportPreset) {
    setRange(null);
    if (!('period' in applied.query) || applied.query.period !== period) choose({ period });
  }
  function openRange() {
    if (range) return;
    setRange({ from: summary?.from ?? '', to: summary?.to ?? '' });
  }
  function show(event: FormEvent) {
    event.preventDefault();
    if (!range) return;
    const { from, to } = range;
    const today = dhakaToday();
    const problem = customRangeProblem(from, to, today);
    if (!problem) {
      setRange({ from, to });
      choose({ from, to });
      return;
    }
    const toAtFault = (problem === 'choose' && from !== '') || (problem === 'future' && from <= today);
    setRange({ from, to, problem, field: toAtFault ? 'to' : 'from' });
    (toAtFault ? toInput : fromInput).current?.focus();
  }
  /**
   * Downloads the period of the totals on screen, as last applied (never unsubmitted Custom dates). A late answer is saved
   * under its own file name whatever the screen shows by then. A 403 starts the existing read, which clears the totals.
   */
  async function download() {
    if (!summary || downloadRunning.current) return;
    downloadRunning.current = true;
    if (document.activeElement === downloadButton.current) refocusDownload.current = true;
    setDownloadFailed(false);
    setDownloading(true);
    try {
      const file = await downloadReportCsv({ authenticatedFetch }, applied.query);
      saveFile(file.blob, file.fileName);
    } catch (reason) {
      const status = reason instanceof ApiError ? reason.status : 0;
      // A 401 ends the session, which unmounts this view.
      // After unmount a read would only start a polling loop that nothing clears.
      if (status === 403) { if (mounted.current) read.current(); }
      else if (status !== 401 && mounted.current) setDownloadFailed(true);
    } finally {
      downloadRunning.current = false;
      if (mounted.current) setDownloading(false);
    }
  }
  function retry() {
    // Retry goes away when the read succeeds (at once on a first load), so Refresh takes focus when the read ends.
    refocus.current = true;
    // A first load shows its progress again; a failed refresh keeps its warning, and Retry focus, until a read succeeds.
    if (!summary) {
      setFailure(null);
      refreshButton.current?.focus();
    }
    read.current();
  }

  const retryButton = <button type="button" className="btn btn-secondary" onClick={retry}>{t('retry')}</button>;
  const asOf = summary && formatDateTime(summary.asOf, locale);
  const negative = summary?.netCollections.startsWith('-');
  const tiles = summary && [
    ['orders', format.number(summary.ordersPlaced), 'ordersHint'],
    ['original', formatTaka(summary.originalOrderValue, currency, locale), 'originalHint'],
    ['collected', formatTaka(summary.collected, currency, locale), 'collectedHint'],
    ['refunded', formatTaka(summary.refunded, currency, locale), 'refundedHint'],
    ['net', formatSignedTaka(summary.netCollections, currency, locale), negative ? 'negativeHint' : 'netHint'],
  ] as const;
  const dateField = (name: 'from' | 'to', form: RangeForm) => <div className="field">
    <label htmlFor={`report-${name}`}>{t(name)}</label>
    <input id={`report-${name}`} ref={name === 'from' ? fromInput : toInput} className="input" type="date" max={dhakaToday()}
      value={form[name]} aria-invalid={form.field === name}
      aria-describedby={form.field === name ? 'report-range-error' : undefined}
      onChange={(event) => setRange({ ...form, [name]: event.target.value })} />
  </div>;

  return <>
    <div className="page-head">
      <div>
        <h1>{t('title')}</h1>
        <p>{t('intro')}</p>
      </div>
      <div className="row">
        {asOf && <span className={failure ? 'freshness is-stale' : 'freshness'}>
          <span className="live" aria-hidden="true" />{t('dataAsOf', { time: asOf })}
        </span>}
        <button ref={refreshButton} type="button" className="btn btn-secondary btn-sm" disabled={busy}
          aria-busy={busy || undefined} onClick={() => read.current()}>
          <Icon name="refresh" className="icon-s" />{t('refresh')}
        </button>
        <button ref={downloadButton} type="button" className="btn btn-primary btn-sm" disabled={!summary || downloading}
          aria-busy={downloading || undefined} onClick={download}>
          <Icon name="download" className="icon-s" />{t('download')}
        </button>
      </div>
    </div>

    <section className="card card-pad stack-s">
      <div className="pill-tabs" role="group" aria-label={t('period')}>
        {presets.map((period) => <button key={period} type="button"
          aria-pressed={!range && 'period' in applied.query && applied.query.period === period}
          onClick={() => choosePreset(period)}>{t(`presets.${period}`)}</button>)}
        <button type="button" aria-pressed={range !== null} onClick={openRange}>{t('presets.CUSTOM')}</button>
      </div>
      {range && <form className="stack-s" noValidate onSubmit={show}>
        <div className="catalog-filters report-range">
          {dateField('from', range)}
          {dateField('to', range)}
          <button type="submit" className="btn btn-primary">{t('show')}</button>
        </div>
        {range.problem && <div id="report-range-error" className="field-error">{t(`problems.${range.problem}`)}</div>}
      </form>}
      {summary && <div className="small muted">{t('range', { from: formatDate(summary.from, locale), to: formatDate(summary.to, locale) })}</div>}
    </section>

    {failure === 'denied' ? <Alert tone="danger" focusOnShow>{errors('accessDenied')}</Alert>
      : failure === 'dates' ? <Alert tone="danger" focusOnShow>{t('datesRejected')}</Alert>
      : failure && <div className="cart-error">
        {asOf ? <Alert tone="warn">{t('refreshFailed', { time: asOf })}</Alert>
          : <Alert tone="danger" focusOnShow>{t('loadFailed')}</Alert>}
        {retryButton}
      </div>}
    {downloadFailed && <Alert tone="danger" focusOnShow>{t('downloadFailed')}</Alert>}
    {tiles ? <>
      <section className="grid-5" aria-label={t('totals')}>
        {tiles.map(([key, value, hint]) => <div className="kpi" key={key}>
          <div className="label">{t(`tiles.${key}`)}</div>
          <div className="value">{value}</div>
          <div className="delta">{t(`tiles.${hint}`)}</div>
        </div>)}
      </section>
      <p className="hint mt-24">{t('csvHint')}</p>
    </> : !failure && <p role="status" className="muted">{t('loading')}</p>}
    <MostSoldCard />
  </>;
}
