'use client';

import Link from 'next/link';
import { useEffect, useRef, useState } from 'react';
import { useTranslations } from 'next-intl';
import { useSession } from '../auth/SessionProvider';
import { useSessionRedirect } from '../auth/sessionRedirect';
import { errorMessageKey, type ErrorMessageKey } from '../lib/api';
import { fetchStaffAccess, type StaffAccess } from '../lib/staff';
import { Alert } from '../shell/Alert';

/**
 * The staff landing page, reachable only with a staff session. It proves staff access by loading
 * `GET /api/staff/me` and shows the username, roles and, as text, whether this Admin is the Super Admin.
 */
export function StaffHome() {
  const t = useTranslations('staffHome');
  const tErrors = useTranslations('errors');
  const session = useSession();
  useSessionRedirect('staff');
  const { authenticatedFetch } = session;
  const staffSession = session.profile !== null && session.staff === true;
  const [access, setAccess] = useState<StaffAccess | null>(null);
  const [failure, setFailure] = useState<ErrorMessageKey | null>(null);
  const headingRef = useRef<HTMLHeadingElement>(null);

  useEffect(() => {
    if (!staffSession) return;
    let current = true;
    fetchStaffAccess({ authenticatedFetch }).then(
      (loaded) => {
        if (current) setAccess(loaded);
      },
      (reason: unknown) => {
        if (current) setFailure(errorMessageKey(reason));
      },
    );
    return () => {
      current = false;
    };
  }, [staffSession, authenticatedFetch]);

  // Arriving from sign-in replaces the page and leaves nothing focused; the heading takes focus then.
  useEffect(() => {
    if (access && (document.activeElement === null || document.activeElement === document.body)) headingRef.current?.focus();
  }, [access]);

  if (!staffSession || (!access && !failure)) {
    return staffSession || session.restoring || session.profile
      ? <p className="muted" role="status">{t('checking')}</p>
      : null;
  }

  if (!access) return <Alert tone="danger" focusOnShow>{tErrors(failure ?? 'genericError')}</Alert>;

  return (
    <section className="card card-pad stack" aria-labelledby="staff-home-title">
      <h1 ref={headingRef} id="staff-home-title" tabIndex={-1}>{t('title')}</h1>
      <dl className="dl">
        <dt>{t('username')}</dt>
        <dd>{access.username}</dd>
        <dt>{t('roles')}</dt>
        <dd>{access.roles.map((role) => (t.has(`roleNames.${role}`) ? t(`roleNames.${role}`) : role)).join(', ')}</dd>
      </dl>
      {access.superAdmin && <p><span className="chip chip-brand">{t('superAdmin')}</span></p>}
      {(access.roles.includes('ADMIN') || access.roles.includes('MODERATOR')) &&
        <nav className="staff-home-links" aria-label={t('staffPages')}>
          <Link className="btn btn-secondary" href="/staff/dashboard">{t('dashboard')}</Link>
          <Link className="btn btn-secondary" href="/staff/orders">{t('orders')}</Link>
          <Link className="btn btn-secondary" href="/staff/guest-orders">{t('guestOrders')}</Link>
          <Link className="btn btn-secondary" href="/staff/reports">{t('reports')}</Link>
          {access.roles.includes('ADMIN') && <Link className="btn btn-secondary" href="/admin/users">{t('usersAndRoles')}</Link>}
          {access.roles.includes('ADMIN') && <Link className="btn btn-secondary" href="/staff/discounts">{t('discounts')}</Link>}
          {access.roles.includes('ADMIN') && <Link className="btn btn-secondary" href="/admin/settings">{t('storeSettings')}</Link>}
          <Link className="btn btn-secondary" href="/staff/products">{t('products')}</Link>
          <Link className="btn btn-secondary" href="/staff/categories">{t('categories')}</Link>
        </nav>}
    </section>
  );
}
