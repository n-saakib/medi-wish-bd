'use client';

import { useEffect, useRef } from 'react';
import { Icon, type IconName } from './Icon';

type AlertTone = 'success' | 'warn' | 'danger';

const toneIcons: Record<AlertTone, IconName> = { success: 'check', warn: 'alert', danger: 'alert' };

type AlertProps = {
  tone: AlertTone;
  children: React.ReactNode;
  /** Move focus here when shown, so the message is read even when it replaces the page's context. */
  focusOnShow?: boolean;
  /** Overrides the tone's role, for an outcome that must be announced at once whatever its tone. */
  role?: 'alert' | 'status';
};

/** A design-system alert. Danger alerts use `role="alert"`; the others are polite status messages unless `role` says otherwise. */
export function Alert({ tone, children, focusOnShow = false, role }: AlertProps) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (focusOnShow) ref.current?.focus();
  }, [focusOnShow]);
  return (
    <div ref={ref} className={`alert alert-${tone}`} role={role ?? (tone === 'danger' ? 'alert' : 'status')}
      tabIndex={focusOnShow ? -1 : undefined}>
      <Icon name={toneIcons[tone]} />
      <p>{children}</p>
    </div>
  );
}
