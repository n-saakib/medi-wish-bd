'use client';

import { type FormEvent, useCallback, useEffect, useId, useRef, useState } from 'react';
import { useTranslations } from 'next-intl';
import { useSession } from '../auth/SessionProvider';
import { ApiError, errorMessageKey, type ErrorMessageKey } from '../lib/api';
import {
  changeDeliveryPerson, loadDeliveryPeople, loadStaffOrderDetail, markReadyForDelivery, type DeliveryPersonOption,
  type StaffOrderDetail, type StaffOrderDetailResult,
} from '../lib/staffOrders';
import { Alert } from '../shell/Alert';
import { trapFocus } from '../shell/trapFocus';

/** What a dispatch command left to say on the detail page. */
export type DispatchNotice = 'ready' | 'changed' | 'stale' | 'dispatchWentThrough';
/** A finished dispatch command: the detail to show, and a notice or a failure (whose **Try again** only reloads). */
export type DispatchOutcome = { order?: StaffOrderDetailResult; notice?: DispatchNotice; failure?: ErrorMessageKey };
type Mode = 'ready' | 'change';
type Order = Pick<StaffOrderDetail, 'id' | 'version' | 'status' | 'deliveryPerson'>;

/** Whether `reason` may hide a committed command: no answer, an unreadable answer or a server failure (§10.1). */
function uncertain(reason: unknown): boolean {
  return !(reason instanceof ApiError) || reason.status === 0 || reason.code === 'INVALID_RESPONSE' || reason.status >= 500;
}

/**
 * Whether the reloaded `order` shows this user's command of `mode` for `person`: Ready with this user's last Ready entry,
 * or the last assignment by this user to that person.
 */
function wentThrough(order: StaffOrderDetail, mode: Mode, person: DeliveryPersonOption, username: string): boolean {
  if (mode === 'ready') {
    return order.status === 'READY_FOR_DELIVERY'
      && order.history.findLast((entry) => entry.status === 'READY_FOR_DELIVERY')?.actor === username;
  }
  const last = order.assignments.at(-1);
  return order.assignments.length > 1 && last?.actor === username && last.deliveryPerson === person.username;
}

/** Whether the reloaded `order` is still where the command started, so nothing was written. */
function unchanged(order: StaffOrderDetail, start: Order): boolean {
  return order.version === start.version;
}

/**
 * Sends one Mark ready or change command. `200` shows the answer. A `409` (every refusal, D11) or an uncertain failure
 * reloads once: a `409` is stale; after an uncertain failure an unchanged Order keeps the failure, this user's command
 * for that person went through, and anything else is stale. A `404` is not found; other refusals keep the page and
 * show the failure.
 */
async function sendCommand(session: Parameters<typeof loadStaffOrderDetail>[0], order: Order, mode: Mode,
  person: DeliveryPersonOption, username: string): Promise<DispatchOutcome> {
  try {
    const answered = mode === 'ready'
      ? await markReadyForDelivery(session, order.id, order.version, person.id)
      : await changeDeliveryPerson(session, order.id, order.version, person.id);
    return { order: { kind: 'found', order: answered }, notice: mode === 'ready' ? 'ready' : 'changed' };
  } catch (failure) {
    const stale = failure instanceof ApiError && failure.code === 'STALE_UPDATE';
    if (failure instanceof ApiError && failure.status === 404) return { order: { kind: 'notFound' } };
    if (!stale && !uncertain(failure)) return { failure: errorMessageKey(failure) };
    try {
      const reloaded = await loadStaffOrderDetail(session, order.id);
      if (stale || reloaded.kind === 'notFound') return { order: reloaded, ...(stale ? { notice: 'stale' } : {}) };
      if (unchanged(reloaded.order, order)) return { order: reloaded, failure: errorMessageKey(failure) };
      return { order: reloaded, notice: wentThrough(reloaded.order, mode, person, username) ? 'dispatchWentThrough' : 'stale' };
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
 * Ticket 40 (§10.1, D19): the **Delivery person** card in the detail's single column: the assignee's username, or
 * "Not assigned". While the Order is Ready for delivery it also offers **Change delivery person** (OD4; no unassign),
 * with a warning when the assignee can no longer deliver (OD11). After dispatch, or once cancelled, only the username.
 */
export function DeliveryPersonCard({ order, username, locked, onStart, onOutcome }: ActionProps & {
  /** True while a reload is in flight: the change control is hidden so a late reload can't overwrite a change. */
  locked: boolean;
}) {
  const t = useTranslations('dispatch');
  const [open, setOpen] = useState(false);
  const button = useRef<HTMLButtonElement>(null);
  const returnFocus = useCallback(() => button.current?.focus(), []);
  const ready = order.status === 'READY_FOR_DELIVERY';
  return <section className="card" aria-labelledby="delivery-person-heading">
    <div className="card-head"><h2 id="delivery-person-heading">{t('deliveryPerson')}</h2></div>
    <div className="card-body stack-s">
      {order.deliveryPerson
        ? <p className="mb-0 strong">{order.deliveryPerson.username}</p>
        : <p className="mb-0 muted">{t('notAssigned')}</p>}
      {ready && order.deliveryPerson?.eligible === false && <Alert tone="warn">{t('ineligible')}</Alert>}
      {ready && !locked && <div>
        <button ref={button} type="button" className="btn btn-secondary" onClick={() => setOpen(true)}>{t('change')}</button>
      </div>}
    </div>
    {open && <DeliveryPersonDialog mode="change" order={order} username={username} returnFocus={returnFocus}
      onStart={onStart} onClose={(outcome) => { setOpen(false); if (outcome) onOutcome(outcome); }} />}
  </section>;
}

/**
 * The Mark ready or change dialog with its required **Delivery person** select. The eligible people are read when the
 * dialog opens (the current assignee is left out of a change); an empty list says who can fix it and a failed read
 * shows the error, and neither can be submitted. Escape and **Back** send nothing and return focus to the opener.
 */
function DeliveryPersonDialog({ mode, order, username, returnFocus, onStart, onClose }: {
  mode: Mode; order: Order; username: string; returnFocus: () => void; onStart: () => void;
  onClose: (outcome?: DispatchOutcome) => void;
}) {
  const t = useTranslations('dispatch');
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
    let current = true;
    const assignee = order.deliveryPerson?.username;
    loadDeliveryPeople({ authenticatedFetch }).then(
      (loaded) => { if (current) setPeople(loaded.items.filter((person) => person.username !== assignee)); },
      (reason: unknown) => { if (current) setLoadFailure(errorMessageKey(reason)); },
    );
    return () => { current = false; };
  }, [authenticatedFetch, order.deliveryPerson]);

  /** Ignored while a command is in flight, so its answer is never dropped. */
  function close() {
    if (!flight.current) onClose();
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const person = people?.find((option) => option.id === chosen);
    if (flight.current || !person) return;
    flight.current = true;
    setBusy(true);
    onStart();
    let outcome: DispatchOutcome;
    try {
      outcome = await sendCommand({ authenticatedFetch }, order, mode, person, username);
    } finally {
      flight.current = false;
      setBusy(false);
    }
    decided.current = true;
    onClose(outcome);
  }

  const ready = mode === 'ready';
  const canSubmit = !busy && people !== null && people.length > 0;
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
      <h2 id={`${id}-title`}>{t(ready ? 'readyTitle' : 'changeTitle')}</h2>
      <p id={`${id}-body`} className="mb-0">{t(ready ? 'readyBody' : 'changeBody')}</p>
      {loadFailure ? <Alert tone="danger">{errors(loadFailure)}</Alert>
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
        <button type="submit" className="btn btn-primary" disabled={!canSubmit}>
          {t(ready ? 'confirmReady' : 'changeSubmit')}</button>
      </div>
    </form>
  </dialog>;
}
