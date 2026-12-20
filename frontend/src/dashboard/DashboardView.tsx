'use client';

import Link from 'next/link';
import { useEffect, useRef, useState } from 'react';
import { useFormatter, useLocale, useTranslations } from 'next-intl';
import type { Locale } from '../i18n/locale';
import { useSession } from '../auth/SessionProvider';
import { useSessionRedirect } from '../auth/sessionRedirect';
import { ApiError } from '../lib/api';
import { formatDateTime } from '../lib/dateTime';
import { refreshDelay } from '../lib/reports';
import {
  ageParts, loadWorkQueues, queueHref, workQueueNames, workQueuesRefreshMs, type WorkQueues,
} from '../lib/workQueues';
import { Alert } from '../shell/Alert';
import { Icon } from '../shell/Icon';

/** `failed` keeps any figures on screen; `denied` clears them and stops the scheduled reads. */
type Failure = 'failed' | 'denied';
const orderQueues = workQueueNames.slice(0, 5);
const actionQueues = workQueueNames.slice(5);
/** Queues that mean "someone must act" while they hold anything, by kind and never by age. */
const alertQueues: readonly string[] = ['REVIEW', 'FAILED_DELIVERY', 'MESSAGES'];

/** `/staff/dashboard`: the current outstanding work for staff, whenever it was placed. Nothing is read before the session is staff. */
export function DashboardView() {
  const session = useSession();
  const t = useTranslations('staffDashboard');
  useSessionRedirect('staff');
  if (!session.profile || session.staff !== true || session.signingOut) {
    return session.restoring ? <p role="status" className="muted">{t('loading')}</p> : null;
  }
  return <Dashboard key={session.generation} />;
}

/**
 * While the tab is visible the queues are read again every `workQueuesRefreshMs` from the start of the previous attempt; a hidden
 * tab sends nothing (the first read included) and reads at once, when due, on return. Only the latest started read may change the
 * page, and a failed one never changes the figures' time or relabels them as current.
 */
function Dashboard() {
  const t = useTranslations('staffDashboard');
  const errors = useTranslations('errors');
  const format = useFormatter();
  const locale = useLocale() as Locale;
  const { authenticatedFetch } = useSession();
  const [queues, setQueues] = useState<WorkQueues | null>(null);
  const [failure, setFailure] = useState<Failure | null>(null);
  const [resumed, setResumed] = useState(false);
  const [busy, setBusy] = useState(false);
  const read = useRef<() => void>(() => {});
  const refreshButton = useRef<HTMLButtonElement>(null);
  const refocus = useRef(false);

  useEffect(() => {
    let active = true;
    let latest = 0;
    let startedAt = -Infinity;
    let stopped = false;
    let timer: ReturnType<typeof setTimeout> | undefined;

    function schedule() {
      clearTimeout(timer);
      if (stopped || document.visibilityState === 'hidden') return;
      timer = setTimeout(load, refreshDelay(startedAt, Date.now(), workQueuesRefreshMs));
    }
    function load() {
      const sequence = ++latest;
      const current = () => active && sequence === latest;
      startedAt = Date.now();
      stopped = false;
      // A disabled button loses focus in the browser; it gets it back when the read ends.
      if (document.activeElement === refreshButton.current) refocus.current = true;
      setBusy(true);
      loadWorkQueues({ authenticatedFetch }).then(
        (loaded) => {
          if (!current()) return;
          setQueues(loaded);
          setFailure(null);
          setResumed(false);
          setBusy(false);
        },
        (reason: unknown) => {
          if (!current()) return;
          // A 401 ends the session, which unmounts this view.
          if (reason instanceof ApiError && reason.status === 403) {
            stopped = true;
            clearTimeout(timer);
            setQueues(null);
          }
          setFailure(reason instanceof ApiError && reason.status === 403 ? 'denied' : 'failed');
          setBusy(false);
        },
      );
      schedule();
    }
    function visibilityChanged() {
      // The figures are older than one interval until the read that is due on return succeeds.
      if (document.visibilityState === 'visible' && !stopped && refreshDelay(startedAt, Date.now(), workQueuesRefreshMs) === 0) setResumed(true);
      schedule();
    }

    read.current = load;
    document.addEventListener('visibilitychange', visibilityChanged);
    schedule();
    return () => {
      active = false;
      clearTimeout(timer);
      document.removeEventListener('visibilitychange', visibilityChanged);
    };
  }, [authenticatedFetch]);

  useEffect(() => {
    if (busy || !refocus.current) return;
    refocus.current = false;
    if (document.activeElement === document.body) refreshButton.current?.focus();
  }, [busy]);

  function retry() {
    // Retry goes away when the read succeeds (at once on a first load), so Refresh takes focus when the read ends.
    refocus.current = true;
    // A first load shows its progress again; a failed refresh keeps its warning, and Retry focus, until a read succeeds.
    if (!queues) {
      setFailure(null);
      refreshButton.current?.focus();
    }
    read.current();
  }

  const asOf = queues && formatDateTime(queues.asOf, locale);
  const retryButton = <button type="button" className="btn btn-secondary" onClick={retry}>{t('retry')}</button>;

  const ageText = (since: string) => {
    const { days, hours, minutes } = ageParts(queues!.asOf, since);
    return days > 0 ? t('age.daysHours', { days, hours }) : hours > 0 ? t('age.hours', { hours })
      : minutes > 0 ? t('age.minutes', { minutes }) : t('age.underMinute');
  };
  const tile = (name: (typeof workQueueNames)[number]) => {
    const entry = queues!.queues.find((candidate) => candidate.queue === name)!;
    const href = queueHref(name);
    const className = alertQueues.includes(name) && entry.count > 0 ? 'kpi is-alert' : 'kpi';
    const content = <>
      <div className="label">{t(`queues.${name}`)}</div>
      <div className="value">{format.number(entry.count)}</div>
      {entry.oldestSince !== null && <div className="delta">{t('oldest', { age: ageText(entry.oldestSince) })}</div>}
    </>;
    return href ? <Link key={name} className={className} href={href}>{content}</Link>
      : <div key={name} className={className}>{content}</div>;
  };

  /** The three bucket headings: each boundary in days when a multiple of 24 hours, else in hours; a shared unit is written once. */
  const bucketLabels = (boundaries: [number, number]) => {
    const [first, second] = boundaries.map((hours) => (hours % 24 === 0 ? { unit: 'day', count: hours / 24 } : { unit: 'hour', count: hours }));
    const write = ({ unit, count }: { unit: string; count: number }) => t(`waiting.unit.${unit}`, { count });
    return [t('waiting.under', { first: write(first) }),
      t('waiting.between', { first: first.unit === second.unit ? format.number(first.count) : write(first), second: write(second) }),
      t('waiting.orMore', { second: write(second) })];
  };

  const aged = queues?.queues.filter((entry) => entry.aging !== null && entry.count > 0) ?? [];
  const load = queues?.deliveryLoad;

  return <>
    <div className="page-head">
      <div>
        <h1>{t('title')}</h1>
        <p>{t('intro')}</p>
      </div>
      <div className="row">
        {asOf && <span className={failure || resumed ? 'freshness is-stale' : 'freshness'}>
          <span className="live" aria-hidden="true" />{t('updated', { time: asOf })}
        </span>}
        <button ref={refreshButton} type="button" className="btn btn-secondary btn-sm" disabled={busy}
          aria-busy={busy || undefined} onClick={() => read.current()}>
          <Icon name="refresh" className="icon-s" />{t('refresh')}
        </button>
      </div>
    </div>

    {failure === 'denied' ? <Alert tone="danger" focusOnShow>{errors('accessDenied')}</Alert>
      : failure && <div className="cart-error">
        {asOf ? <Alert tone="warn">{t('refreshFailed', { time: asOf })}</Alert>
          : <Alert tone="danger" focusOnShow>{t('loadFailed')}</Alert>}
        {retryButton}
      </div>}

    {queues && load ? <>
      <section className="grid-5" aria-label={t('inProgress')}>{orderQueues.map(tile)}</section>
      <section className="grid-5" aria-label={t('needsAction')}>{actionQueues.map(tile)}</section>

      <section className="card" aria-labelledby="dashboard-waiting-title">
        <div className="card-head"><h2 id="dashboard-waiting-title">{t('waiting.title')}</h2></div>
        {aged.length === 0 ? <p className="muted dashboard-note">{t('waiting.empty')}</p> : <>
          <div className="table-wrap"><table className="table">
            <caption className="sr-only">{t('waiting.caption')}</caption>
            <thead><tr>
              <th scope="col">{t('waiting.queue')}</th>
              {bucketLabels(queues.agingBoundaryHours).map((label) => <th key={label} scope="col" className="num">{label}</th>)}
            </tr></thead>
            <tbody>{aged.map((entry) => {
              const href = queueHref(entry.queue);
              const name = t(`queues.${entry.queue}`);
              return <tr key={entry.queue}>
                <th scope="row">{href ? <Link className="orders-link" href={href}>{name}</Link> : name}</th>
                {entry.aging!.map((count, bucket) => <td key={bucket} className="num">{format.number(count)}</td>)}
              </tr>;
            })}</tbody>
          </table></div>
          <p className="small muted dashboard-note">{t('waiting.note')}</p>
        </>}
      </section>

      <details className="card dashboard-load">
        <summary>{t('load.summary', { total: load.totalPeople })}</summary>
        {load.people.length === 0 ? <p className="muted dashboard-note">{t('load.empty')}</p> : <>
          <div className="table-wrap"><table className="table">
            <caption className="sr-only">{t('load.caption')}</caption>
            <thead><tr>
              <th scope="col">{t('load.person')}</th>
              <th scope="col" className="num">{t('load.ready')}</th>
              <th scope="col" className="num">{t('load.out')}</th>
            </tr></thead>
            <tbody>{load.people.map((person) => <tr key={person.username}>
              <th scope="row">{person.username}</th>
              <td className="num">{format.number(person.ready)}</td>
              <td className="num">{format.number(person.out)}</td>
            </tr>)}</tbody>
          </table></div>
          {load.totalPeople > load.people.length && <p className="small muted dashboard-note">
            {t('load.truncated', { shown: load.people.length, total: load.totalPeople })}</p>}
        </>}
      </details>
    </> : !failure && <p role="status" className="muted">{t('loading')}</p>}
  </>;
}
