'use client';

import { Fragment, type RefObject, useEffect, useId, useRef, useState } from 'react';
import { useLocale, useTranslations } from 'next-intl';
import type { Locale } from '../i18n/locale';
import { useSession } from '../auth/SessionProvider';
import { ApiError, errorMessageKey, type ErrorMessageKey } from '../lib/api';
import {
  eventLabelKey, followUpMessages, loadCustomerMessages, markFollowedUp, messageKey, openItems, type CustomerMessage,
  type CustomerMessages as Messages,
} from '../lib/customerMessages';
import { formatDateTime } from '../lib/dateTime';
import { Icon } from '../shell/Icon';

type MessagesState = { kind: 'loading' } | { kind: 'failed' } | { kind: 'loaded'; messages: Messages };
/** The Order's customer messages as the detail page holds them (Ticket 52 plan 8). */
export type CustomerMessagesHandle = { state: MessagesState; retry: () => void; replace: (messages: Messages) => void };

/**
 * Reads the Order's customer messages once its detail has loaded (`version` is null until then) and again whenever the
 * Order's version changes or `retry` is called. Each read and `replace` takes a new request number, so an earlier read
 * that finishes late never overwrites newer messages.
 */
export function useCustomerMessages(orderId: string, version: number | null): CustomerMessagesHandle {
  const { authenticatedFetch } = useSession();
  const [state, setState] = useState<MessagesState>({ kind: 'loading' });
  const [attempt, setAttempt] = useState(0);
  const latest = useRef(0);
  useEffect(() => {
    if (version === null) return;
    const request = ++latest.current;
    const settle = (next: MessagesState) => { if (request === latest.current) setState(next); };
    loadCustomerMessages({ authenticatedFetch }, orderId).then(
      (messages) => settle({ kind: 'loaded', messages }),
      () => settle({ kind: 'failed' }),
    );
  }, [authenticatedFetch, orderId, version, attempt]);
  return {
    state,
    retry: () => { setState({ kind: 'loading' }); setAttempt((value) => value + 1); },
    replace: (messages) => { latest.current += 1; setState({ kind: 'loaded', messages }); },
  };
}

/**
 * The warn alert while a message is not delivered or may not have arrived and nobody followed it up: what to do (call
 * the customer on `mobile`) and one secondary **Mark followed up** while a known event type is open (the server refuses
 * an unknown one). Each open message counts, so two failed occurrences of one notice read "2 customer messages". A
 * click sends the first 200 open messages (`followUpMessages`); with more open, the alert stays with the remaining
 * count and the next click sends the rest. It is a polite live region and takes no focus, so a changed sentence is
 * announced. The button is disabled while saving, which drops its focus, so once the save settles focus moves back: to
 * the Customer messages summary (`summary`) when the alert has gone, otherwise to the button (or the summary if no
 * button is left). A `404` calls `onNotFound`; a `403` or another failure shows its error in the alert until the next
 * save starts.
 */
export function FollowUpAlert({ messages, orderId, mobile, summary, onNotFound }: {
  messages: CustomerMessagesHandle; orderId: string; mobile: string; summary: RefObject<HTMLElement | null>;
  onNotFound: () => void;
}) {
  const t = useTranslations('customerMessages');
  const errors = useTranslations('errors');
  const { authenticatedFetch } = useSession();
  const [saving, setSaving] = useState(false);
  const [failure, setFailure] = useState<ErrorMessageKey | 'saveFailed' | null>(null);
  const savingRef = useRef(false);
  const settled = useRef(false);
  const button = useRef<HTMLButtonElement>(null);
  const messageId = useId();
  const { state } = messages;
  const open = state.kind === 'loaded' ? openItems(state.messages.items) : [];
  useEffect(() => {
    if (saving || !settled.current) return;
    settled.current = false;
    (open.length > 0 ? button.current ?? summary.current : summary.current)?.focus();
  }, [saving, open.length, summary]);
  if (state.kind !== 'loaded' || open.length === 0) return null;
  const listed = followUpMessages(state.messages.items);

  async function save() {
    if (savingRef.current) return;
    savingRef.current = true;
    setSaving(true);
    setFailure(null);
    try {
      messages.replace(await markFollowedUp({ authenticatedFetch }, orderId, listed));
    } catch (reason) {
      if (reason instanceof ApiError && reason.status === 404) { onNotFound(); return; }
      setFailure(reason instanceof ApiError && reason.status === 403 ? errorMessageKey(reason) : 'saveFailed');
    } finally {
      savingRef.current = false;
      settled.current = true;
      setSaving(false);
    }
  }

  const kind = open.every((item) => item.status === 'UNCERTAIN') ? 'uncertain' : 'failed';
  const [only] = open;
  return <div className="alert alert-warn follow-up-alert" role="status" aria-live="polite" aria-labelledby={messageId}>
    <Icon name="alert" />
    <div className="alert-body">
      <p id={messageId} data-testid="customer-messages-alert-message">{open.length === 1 && only.channel !== null
        ? t('alertSingle', { event: t(`events.${eventLabelKey(only.event)}`), channel: t(`channels.${only.channel}`), kind, mobile })
        : t('alertMany', { count: open.length, kind, mobile })}</p>
      {listed.length > 0 && <button ref={button} type="button" className="btn btn-secondary"
        disabled={saving} onClick={() => void save()}>
        {t('markFollowedUp')}</button>}
      {failure && <p className="mb-0">{failure === 'saveFailed' ? t('saveFailed') : errors(failure)}</p>}
    </div>
  </div>;
}

/** One message as a line: `event · channel · status · reason · tries · time`, then who followed it up. */
function MessageRow({ item }: { item: CustomerMessage }) {
  const t = useTranslations('customerMessages');
  const locale = useLocale() as Locale;
  const chip = item.status === 'FAILED' ? 'chip chip-danger' : item.status === 'UNCERTAIN' ? 'chip chip-warn'
    : item.status === 'SENT' ? 'chip chip-success' : 'chip';
  const parts = [
    <strong key="event">{t(`events.${eventLabelKey(item.event)}`)}</strong>,
    ...(item.channel === null ? [] : [<Fragment key="channel">{t(`channels.${item.channel}`)}</Fragment>]),
    <span key="status" className={chip}>{t(`status.${item.status}`)}</span>,
    ...(item.reason === null ? [] : [<Fragment key="reason">{t(`reasons.${item.reason}`)}</Fragment>]),
    ...(item.attempts > 0 ? [<Fragment key="attempts">{t('attempts', { count: item.attempts })}</Fragment>] : []),
    <time key="time" dateTime={item.updatedAt}>{formatDateTime(item.updatedAt, locale)}</time>,
  ];
  return <li>
    <div className="small">{parts.map((part, index) => <Fragment key={index}>{index > 0 && ' · '}{part}</Fragment>)}</div>
    {item.followedUp && <p className="small muted">{t('followedUp', {
      by: item.followedUp.by ?? t('formerStaff'), time: formatDateTime(item.followedUp.at, locale),
    })}</p>}
  </li>;
}

/**
 * The collapsed **Customer messages** disclosure: every message of the Order, newest first, whatever its status. Rows
 * are keyed by `(event, channel, occurrence)`; the occurrence is not shown, repeated notices differ by their time.
 * **Try again** moves focus to the summary, since the button goes while the messages load.
 */
export function CustomerMessagesSection({ messages, summary }: {
  messages: CustomerMessagesHandle; summary: RefObject<HTMLElement | null>;
}) {
  const t = useTranslations('customerMessages');
  const { state } = messages;
  return <details className="card card-pad order-more">
    <summary ref={summary} className="strong">{t('section')}</summary>
    {state.kind === 'loading' ? <p role="status" className="muted mt-16 mb-0">{t('loading')}</p>
      : state.kind === 'failed' ? <div className="stack mt-16">
        <p className="mb-0">{t('loadFailed')}</p>
        <button type="button" className="btn btn-secondary" onClick={() => { messages.retry(); summary.current?.focus(); }}>{t('retry')}</button>
      </div>
      : state.messages.items.length === 0 ? <p className="mt-16 mb-0">{t('empty')}</p>
      : <ul className="message-list">{state.messages.items.map((item) => <MessageRow key={messageKey(item)}
        item={item} />)}</ul>}
  </details>;
}
