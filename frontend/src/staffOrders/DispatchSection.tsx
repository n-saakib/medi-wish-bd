'use client';

import { type FormEvent, useCallback, useEffect, useId, useRef, useState } from 'react';
import { useLocale, useTranslations } from 'next-intl';
import type { Locale } from '../i18n/locale';
import { useSession } from '../auth/SessionProvider';
import { ApiError, errorMessageKey, type ErrorMessageKey } from '../lib/api';
import { formatDateTime } from '../lib/dateTime';
import {
  arrangeRetry, changeDeliveryPerson, loadDeliveryPeople, loadStaffOrderDetail, markReadyForDelivery, recordFailedAttempt,
  recordReturn, type DeliveryPersonOption, type StaffOrderDetail, type StaffOrderDetailResult,
} from '../lib/staffOrders';
import { Alert } from '../shell/Alert';
import { FailedAttemptDialog } from '../shell/FailedAttemptDialog';
import { trapFocus } from '../shell/trapFocus';

/** What a dispatch or outcome command left to say on the detail page. */
export type DispatchNotice = 'ready' | 'changed' | 'retried' | 'returned' | 'failedRecorded' | 'stale' | 'dispatchWentThrough';
/** A finished staff delivery command: the detail to show, and a notice or a failure (whose **Try again** only reloads). */
export type DispatchOutcome = { order?: StaffOrderDetailResult; notice?: DispatchNotice; failure?: ErrorMessageKey };
/** The dialog a command is sent from: Ticket 40's ready and change, Ticket 41's retry and return. */
type Mode = 'ready' | 'change' | 'retry' | 'return';
/** One staff delivery command (Ticket 41 D19): the Ready, change and retry commands name a person; a failed attempt a note. */
type Command = { kind: 'ready' | 'change' | 'retry'; person: DeliveryPersonOption } | { kind: 'return' }
  | { kind: 'failed'; note: string };
type Order = Pick<StaffOrderDetail, 'id' | 'version' | 'status' | 'deliveryPerson' | 'history'>;
/** The notice each command's `200` answer tells. */
const notices = { ready: 'ready', change: 'changed', retry: 'retried', return: 'returned', failed: 'failedRecorded' } as const;
/** The status a retry, return or staff failed attempt leaves the Order in, for the lost-answer check. */
const targets = { retry: 'OUT_FOR_DELIVERY', return: 'RETURNED', failed: 'FAILED_DELIVERY' } as const;

/** Whether `reason` may hide a committed command: no answer, an unreadable answer or a server failure (§10.1). */
function uncertain(reason: unknown): boolean {
  return !(reason instanceof ApiError) || reason.status === 0 || reason.code === 'INVALID_RESPONSE' || reason.status >= 500;
}

/**
 * Whether the reloaded `order` shows this user's `command`: Ready with this user's last Ready entry, the last assignment
 * by this user to that person, or (retry, return and failed attempt, Ticket 41 section 7) a last History entry that is
 * this user's with the command's target status.
 */
function wentThrough(order: StaffOrderDetail, command: Command, username: string): boolean {
  if (command.kind === 'ready') {
    return order.status === 'READY_FOR_DELIVERY'
      && order.history.findLast((entry) => entry.status === 'READY_FOR_DELIVERY')?.actor === username;
  }
  if (command.kind === 'change') {
    const last = order.assignments.at(-1);
    return order.assignments.length > 1 && last?.actor === username && last.deliveryPerson === command.person.username;
  }
  const last = order.history.at(-1);
  return last?.status === targets[command.kind] && last.actor === username;
}

/** Whether the reloaded `order` is still where the command started, so nothing was written. */
function unchanged(order: StaffOrderDetail, start: Order): boolean {
  return order.version === start.version;
}

async function postCommand(session: Parameters<typeof loadStaffOrderDetail>[0], order: Order, command: Command)
  : Promise<StaffOrderDetail> {
  switch (command.kind) {
    case 'ready': return markReadyForDelivery(session, order.id, order.version, command.person.id);
    case 'change': return changeDeliveryPerson(session, order.id, order.version, command.person.id);
    case 'retry': return arrangeRetry(session, order.id, order.version, command.person.id);
    case 'return': return recordReturn(session, order.id, order.version);
    case 'failed': return recordFailedAttempt(session, order.id, order.version, command.note);
  }
}

/**
 * Sends one staff delivery command. `200` shows the answer. A `409` (every refusal, D11) or an uncertain failure
 * reloads once: a `409` is stale; after an uncertain failure an unchanged Order keeps the failure, this user's command
 * went through, and anything else is stale. A `404` is not found; a `400` for a failed-attempt note is `refused`, to be
 * answered in the note dialog; other refusals keep the page and show the failure.
 */
async function sendCommand(session: Parameters<typeof loadStaffOrderDetail>[0], order: Order, command: Command,
  username: string): Promise<DispatchOutcome | 'refused'> {
  try {
    const answered = await postCommand(session, order, command);
    return { order: { kind: 'found', order: answered }, notice: notices[command.kind] };
  } catch (failure) {
    const stale = failure instanceof ApiError && failure.code === 'STALE_UPDATE';
    if (command.kind === 'failed' && failure instanceof ApiError && failure.status === 400) return 'refused';
    if (failure instanceof ApiError && failure.status === 404) return { order: { kind: 'notFound' } };
    if (!stale && !uncertain(failure)) return { failure: errorMessageKey(failure) };
    try {
      const reloaded = await loadStaffOrderDetail(session, order.id);
      if (stale || reloaded.kind === 'notFound') return { order: reloaded, ...(stale ? { notice: 'stale' } : {}) };
      if (unchanged(reloaded.order, order)) return { order: reloaded, failure: errorMessageKey(failure) };
      return { order: reloaded, notice: wentThrough(reloaded.order, command, username) ? 'dispatchWentThrough' : 'stale' };
    } catch (reloadFailure) {
      return { failure: errorMessageKey(stale ? reloadFailure : failure) };
    }
  }
}

type ActionProps = {
  order: Order;
  /** The signed-in username: a lost answer whose reload shows this user's command went through. */
  username: string;
  /** Called when a command starts, so the page clears its last notice or failure and the next outcome is announced again. */
  onStart: () => void;
  /** Called once a command has finished; the dialog has closed by then. */
  onOutcome: (outcome: DispatchOutcome) => void;
};

/**
 * Ticket 40 (§10.1, OD3): the page's primary **Mark ready for delivery** on a Confirmed Order. Its dialog asks for the
 * delivery person; there is no separate assign step.
 */
export function MarkReadyAction({ order, username, onStart, onOutcome }: ActionProps) {
  const t = useTranslations('dispatch');
  const [open, setOpen] = useState(false);
  const button = useRef<HTMLButtonElement>(null);
  const returnFocus = useCallback(() => button.current?.focus(), []);
  return <>
    <button ref={button} type="button" className="btn btn-primary" onClick={() => setOpen(true)}>{t('markReady')}</button>
    {open && <DeliveryPersonDialog mode="ready" order={order} username={username} returnFocus={returnFocus}
      onStart={onStart} onClose={(outcome) => { setOpen(false); if (outcome) onOutcome(outcome); }} />}
  </>;
}

/**
 * Ticket 41 (§10.1, D19): the header actions of a Failed delivery Order: **Arrange retry** (primary), which asks for the
 * delivery person, and **Record return** (secondary).
 */
export function FailedDeliveryActions({ order, username, onStart, onOutcome }: ActionProps) {
  const t = useTranslations('outcome');
  const [open, setOpen] = useState(false);
  const retryButton = useRef<HTMLButtonElement>(null);
  const focusRetry = useCallback(() => retryButton.current?.focus(), []);
  return <div className="row">
    <button ref={retryButton} type="button" className="btn btn-primary" onClick={() => setOpen(true)}>
      {t('arrangeRetry')}</button>
    <RecordReturnAction order={order} username={username} onStart={onStart} onOutcome={onOutcome} />
    {open && <DeliveryPersonDialog mode="retry" order={order} username={username} returnFocus={focusRetry}
      onStart={onStart} onClose={(outcome) => { setOpen(false); if (outcome) onOutcome(outcome); }} />}
  </div>;
}

/**
 * Ticket 41 (§10.1, D19) and Ticket 43 (§10.1, D7): the secondary **Record return**, which asks to confirm the parcel is
 * back at the store. Offered on a Failed delivery Order and on an Out for delivery Order with an open Cancellation Request.
 */
export function RecordReturnAction({ order, username, onStart, onOutcome }: ActionProps) {
  const t = useTranslations('outcome');
  const [open, setOpen] = useState(false);
  const button = useRef<HTMLButtonElement>(null);
  const returnFocus = useCallback(() => button.current?.focus(), []);
  return <>
    <button ref={button} type="button" className="btn btn-secondary" onClick={() => setOpen(true)}>{t('recordReturn')}</button>
    {open && <DeliveryPersonDialog mode="return" order={order} username={username} returnFocus={returnFocus}
      onStart={onStart} onClose={(outcome) => { setOpen(false); if (outcome) onOutcome(outcome); }} />}
  </>;
}

/**
 * Ticket 40 (§10.1, D19): the **Delivery person** card in the detail's single column: the assignee's username, or
 * "Not assigned". While the Order is Ready for delivery it also offers **Change delivery person** (OD4; no unassign),
 * with a warning when the assignee can no longer deliver (OD11). Ticket 41 (§10.1, OD3): a Failed delivery Order shows
 * the last attempt's time and note (and the warning); an Out for delivery Order whose assignee can no longer deliver
 * shows the warning and **Record failed attempt**. Otherwise only the username.
 */
export function DeliveryPersonCard({ order, username, locked, onStart, onOutcome }: ActionProps & {
  /** True while a reload is in flight: the change control is hidden so a late reload can't overwrite a change. */
  locked: boolean;
}) {
  const t = useTranslations('dispatch');
  const locale = useLocale() as Locale;
  const [open, setOpen] = useState(false);
  const button = useRef<HTMLButtonElement>(null);
  const returnFocus = useCallback(() => button.current?.focus(), []);
  const copy = useTranslations('outcome');
  const [recording, setRecording] = useState(false);
  const recordButton = useRef<HTMLButtonElement>(null);
  const focusRecord = useCallback(() => recordButton.current?.focus(), []);
  const ready = order.status === 'READY_FOR_DELIVERY';
  const ineligible = order.deliveryPerson?.eligible === false;
  const lastFailure = order.status === 'FAILED_DELIVERY'
    ? order.history.findLast((entry) => entry.status === 'FAILED_DELIVERY') : undefined;
  return <section className="card" aria-labelledby="delivery-person-heading">
    <div className="card-head"><h2 id="delivery-person-heading">{t('deliveryPerson')}</h2></div>
    <div className="card-body stack-s">
      {order.deliveryPerson
        ? <p className="mb-0 strong">{order.deliveryPerson.username}</p>
        : <p className="mb-0 muted">{t('notAssigned')}</p>}
      {lastFailure?.note != null && <p className="mb-0 muted review-reason">{copy('lastAttempt', {
        time: formatDateTime(lastFailure.at, locale), note: lastFailure.note })}</p>}
      {(ready || order.status === 'FAILED_DELIVERY') && ineligible && <Alert tone="warn">{t('ineligible')}</Alert>}
      {order.status === 'OUT_FOR_DELIVERY' && ineligible && <Alert tone="warn">{copy('ineligibleOut')}</Alert>}
      {ready && !locked && <div>
        <button ref={button} type="button" className="btn btn-secondary" onClick={() => setOpen(true)}>{t('change')}</button>
      </div>}
      {order.status === 'OUT_FOR_DELIVERY' && ineligible && !locked && <div>
        <button ref={recordButton} type="button" className="btn btn-secondary" onClick={() => setRecording(true)}>
          {copy('recordFailed')}</button>
      </div>}
    </div>
    {open && <DeliveryPersonDialog mode="change" order={order} username={username} returnFocus={returnFocus}
      onStart={onStart} onClose={(outcome) => { setOpen(false); if (outcome) onOutcome(outcome); }} />}
    {recording && <RecordFailedDialog order={order} username={username} onStart={onStart} returnFocus={focusRecord}
      onClose={(outcome) => { setRecording(false); if (outcome) onOutcome(outcome); }} />}
  </section>;
}

/**
 * The staff **Record failed attempt** dialog (OD3): the shared note dialog with the hint that the next delivery person
 * sees the note. The command's outcome waits until the dialog has closed, so the page places focus after it; a dismissal
 * returns focus to the opener.
 */
function RecordFailedDialog({ order, username, returnFocus, onStart, onClose }: {
  order: Order; username: string; returnFocus: () => void; onStart: () => void; onClose: (outcome?: DispatchOutcome) => void;
}) {
  const t = useTranslations('outcome');
  const { authenticatedFetch } = useSession();
  const answered = useRef<DispatchOutcome | null>(null);
  return <FailedAttemptDialog title={t('recordFailed')} hint={t('failedHint')}
    onClose={(decided) => {
      if (decided && answered.current) onClose(answered.current);
      else { onClose(); returnFocus(); }
    }}
    send={async (note) => {
      onStart();
      const outcome = await sendCommand({ authenticatedFetch }, order, { kind: 'failed', note }, username);
      if (outcome === 'refused') return 'refused';
      answered.current = outcome;
      return 'sent';
    }} />;
}

/**
 * The Mark ready, change or retry dialog with its required **Delivery person** select, or the Record return dialog
 * with no field. The eligible people are read when a person dialog opens (the current assignee is left out of a change,
 * and preselected for a retry when still eligible); an empty list says who can fix it and a failed read shows the error,
 * and neither can be submitted. Escape and **Back** send nothing and return focus to the opener.
 */
function DeliveryPersonDialog({ mode, order, username, returnFocus, onStart, onClose }: {
  mode: Mode; order: Order; username: string; returnFocus: () => void; onStart: () => void;
  onClose: (outcome?: DispatchOutcome) => void;
}) {
  const t = useTranslations('dispatch');
  const o = useTranslations('outcome');
  const errors = useTranslations('errors');
  const { authenticatedFetch } = useSession();
  const id = useId();
  const element = useRef<HTMLDialogElement>(null);
  const flight = useRef(false);
  // Set when an outcome closes the dialog: the parent places focus, so the cleanup does not return it.
  const decided = useRef(false);
  const [people, setPeople] = useState<DeliveryPersonOption[] | null>(null);
  const [loadFailure, setLoadFailure] = useState<ErrorMessageKey | null>(null);
  const [chosen, setChosen] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    const dialog = element.current;
    if (dialog && !dialog.open) dialog.showModal();
    return () => {
      if (dialog?.open) dialog.close();
      if (!decided.current) returnFocus();
    };
  }, [returnFocus]);
  useEffect(() => {
    if (mode === 'return') return;
    let current = true;
    const assignee = order.deliveryPerson?.username;
    loadDeliveryPeople({ authenticatedFetch }).then(
      (loaded) => {
        if (!current) return;
        if (mode === 'retry') {
          setPeople(loaded.items);
          const same = order.deliveryPerson?.eligible ? loaded.items.find((person) => person.username === assignee) : undefined;
          if (same) setChosen(same.id);
        } else setPeople(loaded.items.filter((person) => person.username !== assignee));
      },
      (reason: unknown) => { if (current) setLoadFailure(errorMessageKey(reason)); },
    );
    return () => { current = false; };
  }, [authenticatedFetch, mode, order.deliveryPerson]);

  /** Ignored while a command is in flight, so its answer is never dropped. */
  function close() {
    if (!flight.current) onClose();
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const person = people?.find((option) => option.id === chosen);
    if (flight.current || (mode !== 'return' && !person)) return;
    const command: Command = mode === 'return' ? { kind: 'return' } : { kind: mode, person: person as DeliveryPersonOption };
    flight.current = true;
    setBusy(true);
    onStart();
    let outcome: DispatchOutcome | 'refused';
    try {
      outcome = await sendCommand({ authenticatedFetch }, order, command, username);
    } finally {
      flight.current = false;
      setBusy(false);
    }
    if (outcome === 'refused') return;
    decided.current = true;
    onClose(outcome);
  }

  const copy = {
    ready: [t('readyTitle'), t('readyBody'), t('confirmReady')], change: [t('changeTitle'), t('changeBody'), t('changeSubmit')],
    retry: [o('retryTitle'), o('retryBody'), o('retrySubmit')], return: [o('returnTitle'), o('returnBody'), o('recordReturn')],
  }[mode];
  const canSubmit = !busy && (mode === 'return' || (people !== null && people.length > 0));
  return <dialog ref={element} className="discount-dialog" aria-labelledby={`${id}-title`}
    aria-describedby={`${id}-body`} onKeyDown={trapFocus}
    onCancel={(event) => { event.preventDefault(); close(); }}
    onClose={() => {
      const dialog = element.current;
      if (!dialog || dialog.open) return;
      // A browser may close a modal without a cancel event; keep it open until the command in flight has answered.
      if (flight.current) dialog.showModal(); else close();
    }}>
    <form className="stack" onSubmit={(event) => void submit(event)}>
      <h2 id={`${id}-title`}>{copy[0]}</h2>
      <p id={`${id}-body`} className="mb-0">{copy[1]}</p>
      {mode === 'return' ? null : loadFailure ? <Alert tone="danger">{errors(loadFailure)}</Alert>
        : people === null ? <p role="status" className="muted mb-0">{t('loadingPeople')}</p>
        : people.length === 0 ? <p className="mb-0">{t('noneAvailable')}</p>
        : <div className="field">
          <label htmlFor={`${id}-person`}>{t('deliveryPerson')}</label>
          <select id={`${id}-person`} className="select" required value={chosen} disabled={busy}
            onChange={(event) => setChosen(event.target.value)}>
            <option value="">{t('choose')}</option>
            {people.map((person) => <option key={person.id} value={person.id}>{person.username}</option>)}
          </select>
        </div>}
      <div className="profile-actions">
        <button type="button" className="btn btn-secondary" disabled={busy} onClick={close}>{t('back')}</button>
        <button type="submit" className="btn btn-primary" disabled={!canSubmit}>{copy[2]}</button>
      </div>
    </form>
  </dialog>;
}
