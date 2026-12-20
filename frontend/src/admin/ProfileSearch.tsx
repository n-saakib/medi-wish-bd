'use client';

import Link from 'next/link';
import { useEffect, useState, type FormEvent } from 'react';
import { useLocale, useTranslations } from 'next-intl';
import type { Locale } from '../i18n/locale';
import { useSession } from '../auth/SessionProvider';
import { useSessionRedirect } from '../auth/sessionRedirect';
import { profileFilter, searchProfiles, type ProfileFilter, type ProfilePage } from '../lib/adminProfiles';
import { ApiError } from '../lib/api';
import { formatMonth } from '../lib/dateTime';
import { Alert } from '../shell/Alert';
import { usePagerFocus } from '../shell/usePagerFocus';

/** The Admin submits each profile search explicitly; opening this mode sends no profile request. */
export function ProfileSearch({ onDenied }: { onDenied: () => void }) {
  const t = useTranslations('adminProfiles');
  const locale = useLocale() as Locale;
  const users = useTranslations('adminUsers');
  const roles = useTranslations('staffHome.roleNames');
  const session = useSession();
  useSessionRedirect('staff');
  const staffSession = session.profile !== null && session.staff === true && !session.signingOut;
  const { authenticatedFetch } = session;
  const [text, setText] = useState('');
  const [submitted, setSubmitted] = useState<{ filter: ProfileFilter; page: number } | 'noMatch' | null>(null);
  const [loaded, setLoaded] = useState<ProfilePage | null>(null);
  const [failure, setFailure] = useState<'genericError' | null>(null);
  const { pager, markTurn } = usePagerFocus(loaded);

  useEffect(() => {
    if (!staffSession || !submitted || submitted === 'noMatch') return;
    let current = true;
    searchProfiles({ authenticatedFetch }, submitted.filter, submitted.page).then(
      (page) => { if (current) setLoaded(page); },
      (reason: unknown) => {
        if (!current) return;
        if (reason instanceof ApiError && reason.code === 'ACCESS_DENIED') onDenied();
        else setFailure('genericError');
      },
    );
    return () => { current = false; };
  }, [authenticatedFetch, submitted, staffSession, onDenied]);

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const filter = profileFilter(text);
    setLoaded(null);
    setFailure(null);
    setSubmitted(filter ? { filter, page: 0 } : 'noMatch');
  }
  function turn(page: number) {
    if (!submitted || submitted === 'noMatch') return;
    markTurn();
    setFailure(null);
    setSubmitted({ ...submitted, page });
  }
  function retry() {
    if (!submitted || submitted === 'noMatch') return;
    setLoaded(null);
    setFailure(null);
    setSubmitted({ ...submitted });
  }
  if (!staffSession) return null;
  return <section className="card">
    <form method="post" className="toolbar" onSubmit={submit}>
      <div className="field admin-search"><label htmlFor="admin-profile-search">{users('searchLabel')}</label>
        <input id="admin-profile-search" className="input" value={text} maxLength={254}
          placeholder={t('searchPlaceholder')} onChange={(event) => setText(event.target.value)} />
      </div>
      <button type="submit" className="btn btn-primary">{users('search')}</button>
    </form>
    {submitted === null ? null : submitted === 'noMatch' ? <p className="card-body">{users('empty')}</p>
      : failure ? <div className="card-body"><Alert tone="danger" focusOnShow>{users(failure)}{' '}<button type="button" className="btn btn-secondary" onClick={retry}>{t('retry')}</button></Alert></div>
      : !loaded ? <p className="card-body muted" role="status">{users('checking')}</p>
      : loaded.items.length === 0 ? <p className="card-body">{users('empty')}</p>
      : <><div className="table-wrap"><table className="table" aria-label={t('results')}>
        <thead><tr><th>{users('user')}</th><th>{users('role')}</th><th>{t('account')}</th><th>{users('joined')}</th><th><span className="sr-only">{users('open')}</span></th></tr></thead>
        <tbody>{loaded.items.map((user) => <tr key={user.id}>
          <td>{user.fullName ? <strong>{user.fullName}</strong> : <span className="muted">{t('noName')}</span>}<div className="small muted">{user.username}</div></td>
          <td><span className="chip chip-brand">{roles(user.role)}</span></td>
          <td><span className={`chip ${user.accountState === 'ACTIVE' ? 'chip-success' : 'chip-warn'}`}>{t(`accountStates.${user.accountState}`)}</span></td>
          <td>{formatMonth(user.createdAt, locale)}</td>
          <td><Link className="btn btn-secondary" href={`/admin/users/${user.id}`} aria-label={users('openUser', { username: user.username })}>{users('open')}</Link></td>
        </tr>)}</tbody>
      </table></div>
      <div className="pager" ref={pager}><span aria-live="polite">{users('showing', { start: loaded.page * loaded.size + 1,
        end: loaded.page * loaded.size + loaded.items.length, total: loaded.totalItems })}</span>
        <div className="row"><button type="button" className="btn btn-secondary" disabled={loaded.page === 0}
          onClick={() => turn(loaded.page - 1)}>{users('previous')}</button>
          <button type="button" className="btn btn-secondary" disabled={(loaded.page + 1) * loaded.size >= loaded.totalItems}
            onClick={() => turn(loaded.page + 1)}>{users('next')}</button></div>
      </div></>}
  </section>;
}
