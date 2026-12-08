'use client';

import { useEffect, useRef } from 'react';
import { Icon, type IconName } from './Icon';

type AlertTone = 'info' | 'success' | 'warn' | 'danger';

const toneIcons: Record<AlertTone, IconName> = { info: 'info', success: 'check', warn: 'alert', danger: 'alert' };

type AlertProps = {
  tone: AlertTone;
  children: React.ReactNode;
  /** Move focus here when shown, so the message is read even when it replaces the page's context. */
  focusOnShow?: boolean;
  /** Replaces the tone's icon, as the design does for a wait (`clock`). */
  icon?: IconName;
  /** Announces a non-danger alert assertively, for a refusal the user must hear at once. */
  urgent?: boolean;
};

/** A design-system alert. Danger and urgent alerts use `role="alert"`; the others are polite status messages. */
export function Alert({ tone, children, focusOnShow = false, icon, urgent = false }: AlertProps) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (focusOnShow) ref.current?.focus();
  }, [focusOnShow]);
  return (
    <div ref={ref} className={`alert alert-${tone}`} role={tone === 'danger' || urgent ? 'alert' : 'status'}
      tabIndex={focusOnShow ? -1 : undefined}>
      <Icon name={icon ?? toneIcons[tone]} />
      <p>{children}</p>
    </div>
  );
}
