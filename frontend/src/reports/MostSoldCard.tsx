'use client';

import { useEffect, useState } from 'react';
import { useFormatter, useLocale, useTranslations } from 'next-intl';
import type { Locale } from '../i18n/locale';
import { useSession } from '../auth/SessionProvider';
import { ApiError } from '../lib/api';
import { formatDate, formatDateTime } from '../lib/dateTime';
import { loadStaffMostSold, type StaffMostSold } from '../lib/mostSold';
import { Alert } from '../shell/Alert';

type Failure = 'failed' | 'denied';

/**
 * The Most Sold card of `/staff/reports` (Ticket 49): the nightly ranking the homepage shows, with units. It is read once
 * when the card appears and again only by Retry; the Reports refresh never calls it. Its alerts stay inside the card and
 * take no focus, which stays with the Report's own alerts; Retry stays mounted while its read is open, unavailable through
 * `aria-disabled` and `aria-busy`, because a browser would drop the focus of a `disabled` button.
 */
export function MostSoldCard() {
  const t = useTranslations('staffReports.mostSold');
  const errors = useTranslations('errors');
  const format = useFormatter();
  const locale = useLocale() as Locale;
  const { authenticatedFetch } = useSession();
  const [ranking, setRanking] = useState<StaffMostSold | null>(null);
  const [failure, setFailure] = useState<Failure | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [retrying, setRetrying] = useState(false);

  useEffect(() => {
    let active = true;
    loadStaffMostSold({ authenticatedFetch }).then(
      (loaded) => {
        if (!active) return;
        setRanking(loaded);
        setFailure(null);
        setRetrying(false);
      },
      (reason: unknown) => {
        // A 401 ends the session, which unmounts this card.
        if (!active) return;
        setFailure(reason instanceof ApiError && reason.status === 403 ? 'denied' : 'failed');
        setRetrying(false);
      },
    );
    return () => { active = false; };
  }, [authenticatedFetch, attempt]);

  // The projection guarantees the three are all set or all null.
  const freshness = ranking?.calculatedAt && ranking.windowStart && ranking.windowEnd
    ? t('freshness', {
      calculatedAt: formatDateTime(ranking.calculatedAt, locale), from: formatDate(ranking.windowStart, locale), to: formatDate(ranking.windowEnd, locale),
    })
    : null;

  return (
    <section className="card" aria-labelledby="most-sold-title">
      <div className="card-head">
        <h2 id="most-sold-title">{t('title')}</h2>
        <span className="small muted">{t('subtitle')}</span>
        {freshness && <p className="small muted">{freshness}</p>}
      </div>
      {failure && <div className="cart-error">
        {!retrying && <Alert tone="danger">{failure === 'denied' ? errors('accessDenied') : t('loadFailed')}</Alert>}
        {failure === 'failed' && <button type="button" className="btn btn-secondary" aria-disabled={retrying || undefined} aria-busy={retrying || undefined}
          onClick={() => { if (retrying) return; setRetrying(true); setAttempt((count) => count + 1); }}>{t('retry')}</button>}
      </div>}
      {ranking ? (ranking.items.length > 0
        ? <div className="table-wrap"><table className="table">
          <thead><tr>
            <th scope="col">{t('columns.rank')}</th><th scope="col">{t('columns.product')}</th>
            <th scope="col">{t('columns.saleUnit')}</th><th scope="col" className="num">{t('columns.units')}</th>
          </tr></thead>
          <tbody>{ranking.items.map((item, index) => <tr key={item.productId}>
            <td>{format.number(index + 1, { useGrouping: false })}</td><td>{item.name}</td><td>{item.saleUnit}</td><td className="num">{format.number(item.units)}</td>
          </tr>)}</tbody>
        </table></div>
        : <p className="card-pad muted">{freshness ? t('empty') : t('neverCalculated')}</p>)
        : (!failure || retrying) && <p className="card-pad muted" role="status">{t('loading')}</p>}
    </section>
  );
}
