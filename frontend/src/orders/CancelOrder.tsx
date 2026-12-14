'use client';

import { type ReactNode, useEffect, useEffectEvent, useId, useRef, useState } from 'react';
import { useTranslations } from 'next-intl';
import { ApiError, errorMessageKey, type ErrorMessageKey } from '../lib/api';
import { isUnknownOutcome } from '../lib/checkout';
import type { CancellationOption, TrackedOrder } from '../lib/orders';
import { Alert } from '../shell/Alert';
import { Icon } from '../shell/Icon';
import { trapFocus } from '../shell/trapFocus';

type Props<T extends TrackedOrder> = {
  /** What the API says the customer may do now (Ticket 38 D3); only `SELF_SERVICE` shows the button. */
  option: CancellationOption;
  /** Sends the cancel: the cancelled Order, or null when the Order can no longer be reached (a `404` or no access). */
  send: () => Promise<T | null>;
  /** Reads the Order again, like `send`. */
  reload: () => Promise<T | null>;
  /** Shows the Order that `send` or `reload` found, or leaves the view when it is null. */
  onOrder: (order: T | null) => void;
  /** Moves focus to the Order heading once the button that had it has gone. */
  focusHeading: () => void;
  /** Renders the Order view with the two parts of the control: `action` for its header and `notices` below it. */
  children: (slots: { action: ReactNode; notices: ReactNode }) => ReactNode;
};

/** `order` is undefined when nothing was read, and null when the Order can no longer be reached. */
type Outcome<T> = { order?: T | null; notice?: 'cancelled' | 'changed'; failure?: ErrorMessageKey };

/**
 * Ticket 38 §10.2: the cancel control of an Order view, shared by the account detail and the guest view. `SELF_SERVICE`
 * shows **Cancel order** and its confirmation dialog, `SUPPORT` one line pointing to support, `REQUESTED` (Ticket 43
 * §10.3) an information alert in `notices` instead, `NONE` nothing. `children` places the `action` (the button or the
 * line, null for `NONE` and `REQUESTED`) in the Order header and the `notices` below it. No
 * `version` is sent: the API checks the status and the current cutoff itself, so a stale page is refused (`409`). A
 * `409` or an uncertain failure reloads the Order and tells the truth: cancelled, or changed.
 */
export function CancelOrder<T extends TrackedOrder>({ option, send, reload, onOrder, focusHeading, children }: Props<T>) {
  const t = useTranslations('orders');
  const errors = useTranslations('errors');
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<'cancelled' | 'changed' | null>(null);
  const [failure, setFailure] = useState<ErrorMessageKey | null>(null);
  const flight = useRef(false);
  const actionButton = useRef<HTMLButtonElement>(null);
  /** Where focus goes once the dialog has closed: while a modal is open the rest of the page is inert and cannot take it. */
  const focusAfterClose = useRef<'action' | 'heading' | null>(null);

  function keep() {
    focusAfterClose.current = 'action';
    setOpen(false);
  }

  function dialogClosed() {
    const target = focusAfterClose.current;
    focusAfterClose.current = null;
    if (target === 'action') actionButton.current?.focus();
    else if (target === 'heading') focusHeading();
  }

  /** What a failed send leaves to say; the reload decides it for a `409` or a lost answer. */
  async function recover(reason: unknown): Promise<Outcome<T>> {
    const stale = reason instanceof ApiError && reason.code === 'STALE_UPDATE';
    if (!stale && !isUnknownOutcome(reason)) return { failure: errorMessageKey(reason) };
    try {
      const order = await reload();
      if (!order || order.status === 'CANCELLED') return { order, notice: 'cancelled' };
      // A lost answer that left the Order as it was is a plain failure; anything else is a change to tell.
      return stale || order.cancellation !== option ? { order, notice: 'changed' } : { order, failure: errorMessageKey(reason) };
    } catch (reloadReason) {
      return { failure: errorMessageKey(reloadReason) };
    }
  }

  async function confirm() {
    if (flight.current) return;
    flight.current = true;
    setBusy(true);
    setNotice(null);
    setFailure(null);
    let outcome: Outcome<T>;
    try {
      outcome = { order: await send(), notice: 'cancelled' };
    } catch (reason) {
      outcome = await recover(reason);
    }
    flight.current = false;
    focusAfterClose.current = outcome.order && outcome.notice === 'cancelled' ? 'heading' : null;
    setBusy(false);
    setOpen(false);
    if (outcome.order !== undefined) onOrder(outcome.order);
    setFailure(outcome.failure ?? null);
    if (outcome.order && outcome.notice) setNotice(outcome.notice);
  }

  const action = option === 'SELF_SERVICE'
    ? <button ref={actionButton} type="button" className="btn btn-danger-outline btn-sm" onClick={() => setOpen(true)}>{t('cancel.action')}</button>
    : option === 'SUPPORT' ? <p className="small muted mb-0">{t('cancel.support')}</p> : null;
  const notices = <>
    {/* Mounted with the Order, so the outcome is a text change in a live region screen readers already track. */}
    <div role="status" className={notice === 'cancelled' ? 'alert alert-success' : undefined}>
      {notice === 'cancelled' && <><Icon name="check" /><p>{t('cancel.cancelled')}</p></>}
    </div>
    {option === 'REQUESTED' && <Alert tone="info">{t('cancel.requested')}</Alert>}
    {notice === 'changed' && <Alert tone="warn" urgent focusOnShow>{t('cancel.changed')}</Alert>}
    {failure && <Alert tone="danger" focusOnShow>{errors(failure)}</Alert>}
  </>;
  return <>
    {children({ action, notices })}
    {open && <CancelDialog busy={busy} onKeep={keep} onConfirm={() => void confirm()} onClosed={dialogClosed} />}
  </>;
}

/**
 * The confirmation: **Keep order** has the initial focus, and Escape keeps the Order unless a cancel is in flight.
 * `onClosed` runs after the modal has closed on unmount, so the page can take focus again.
 */
function CancelDialog({ busy, onKeep, onConfirm, onClosed }: {
  busy: boolean; onKeep: () => void; onConfirm: () => void; onClosed: () => void;
}) {
  const t = useTranslations('orders');
  const id = useId();
  const element = useRef<HTMLDialogElement>(null);
  const keepButton = useRef<HTMLButtonElement>(null);
  const closed = useEffectEvent(onClosed);
  useEffect(() => {
    const dialog = element.current;
    if (dialog && !dialog.open) dialog.showModal();
    keepButton.current?.focus();
    return () => {
      if (dialog?.open) dialog.close();
      closed();
    };
  }, []);
  return <dialog ref={element} className="discount-dialog" aria-labelledby={`${id}-title`} aria-describedby={`${id}-body`}
    onKeyDown={trapFocus} onCancel={(event) => { event.preventDefault(); if (!busy) onKeep(); }}
    onClose={() => {
      const dialog = element.current;
      if (!dialog || dialog.open) return;
      // A browser may close a modal without a cancel event; keep it open until the cancel in flight has answered.
      if (busy) dialog.showModal(); else onKeep();
    }}>
    <div className="stack">
      <div className="row-between">
        <h2 id={`${id}-title`} className="mb-0">{t('cancel.dialogTitle')}</h2>
        <button type="button" className="icon-btn" aria-label={t('cancel.close')} disabled={busy} onClick={onKeep}>
          <Icon name="x" /></button>
      </div>
      <p id={`${id}-body`} className="mb-0">{t('cancel.dialogBody')}</p>
      <div className="profile-actions">
        <button ref={keepButton} type="button" className="btn btn-secondary" disabled={busy} onClick={onKeep}>
          {t('cancel.keep')}</button>
        <button type="button" className="btn btn-danger" disabled={busy} aria-busy={busy || undefined} onClick={onConfirm}>
          {t('cancel.confirm')}</button>
      </div>
    </div>
  </dialog>;
}
