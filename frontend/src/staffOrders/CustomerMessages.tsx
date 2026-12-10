'use client';

import { Fragment, type RefObject, useEffect, useRef, useState } from 'react';
import { useTranslations } from 'next-intl';
import { useSession } from '../auth/SessionProvider';
import { ApiError, errorMessageKey, type ErrorMessageKey } from '../lib/api';
import {
  eventLabelKey, followUpMessages, loadCustomerMessages, markFollowedUp, openItems, type CustomerMessage,
  type CustomerMessages as Messages,
} from '../lib/customerMessages';
import { formatDateTime } from '../lib/dateTime';
import { Icon } from '../shell/Icon';

type MessagesState = { kind: 'loading' } | { kind: 'failed' } | { kind: 'loaded'; messages: Messages };
/** The Order's customer messages as the detail page holds them (Ticket 52 plan 8). */
export type CustomerMessagesHandle = { state: MessagesState; retry: () => void; replace: (messages: Messages) => void };

/**
 * Reads the Order's customer messages once its detail has loaded (`version` is null until then) and again whenever the
 * Order's version changes. A failed read leaves the rest of the page alone; **Try again** reads once more.
 */
export function useCustomerMessages(orderId: string, version: number | null): CustomerMessagesHandle {
  const { authenticatedFetch } = useSession();
  const [state, setState] = useState<MessagesState>({ kind: 'loading' });
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    if (version === null) return;
    let current = true;
    loadCustomerMessages({ authenticatedFetch }, orderId).then(
      (messages) => { if (current) setState({ kind: 'loaded', messages }); },
      () => { if (current) setState({ kind: 'failed' }); },
    );
    return () => { current = false; };
  }, [authenticatedFetch, orderId, version, attempt]);
  return {
    state,
    retry: () => { setState({ kind: 'loading' }); setAttempt((value) => value + 1); },
    replace: (messages) => setState({ kind: 'loaded', messages }),
  };
}

/**
 * The warn alert while a message is not delivered or may not have arrived and nobody followed it up: what to do (call
 * the customer on `mobile`) and one secondary **Mark followed up**. It is polite and takes no focus. After a save that
 * clears it, focus moves to the Customer messages summary (`summary`), which the removed button can no longer hold.
 */
export function FollowUpAlert({ messages, orderId, mobile, summary }: {
  messages: CustomerMessagesHandle; orderId: string; mobile: string; summary: RefObject<HTMLElement | null>;
}) {
  const t = useTranslations('customerMessages');
  const errors = useTranslations('errors');
  const { authenticatedFetch } = useSession();
  const [saving, setSaving] = useState(false);
  const [failure, setFailure] = useState<ErrorMessageKey | 'saveFailed' | null>(null);
  const saved = useRef(false);
  const open = messages.state.kind === 'loaded' ? openItems(messages.state.messages.items) : [];
  useEffect(() => {
    if (open.length === 0 && saved.current) {
      saved.current = false;
      summary.current?.focus();
    }
  }, [open.length, summary]);
  if (messages.state.kind !== 'loaded' || open.length === 0) return null;
  const { items } = messages.state.messages;

  async function save() {
    if (saving) return;
    setSaving(true);
    setFailure(null);
    try {
      messages.replace(await markFollowedUp({ authenticatedFetch }, orderId, followUpMessages(items)));
      saved.current = true;
    } catch (reason) {
      setFailure(reason instanceof ApiError && (reason.status === 403 || reason.status === 404)
        ? errorMessageKey(reason) : 'saveFailed');
    } finally {
      setSaving(false);
    }
  }

  const kind = open.every((item) => item.status === 'UNCERTAIN') ? 'uncertain' : 'failed';
  const [only] = open;
  return <div className="alert alert-warn follow-up-alert" role="status">
    <Icon name="alert" />
    <div className="alert-body">
      <p data-testid="customer-messages-alert-message">{open.length === 1 && only.channel !== null
        ? t('alertSingle', { event: t(`events.${eventLabelKey(only.event)}`), channel: t(`channels.${only.channel}`), kind, mobile })
        : t('alertMany', { count: open.length, kind, mobile })}</p>
      <button type="button" className="btn btn-secondary" disabled={saving} onClick={() => void save()}>
        {t('markFollowedUp')}</button>
      {failure && <p className="mb-0">{failure === 'saveFailed' ? t('saveFailed') : errors(failure)}</p>}
    </div>
  </div>;
}

/** One message as a line: `event · channel · status · reason · tries · time`, then who followed it up. */
function MessageRow({ item }: { item: CustomerMessage }) {
  const t = useTranslations('customerMessages');
  const chip = item.status === 'FAILED' ? 'chip chip-danger' : item.status === 'UNCERTAIN' ? 'chip chip-warn'
    : item.status === 'SENT' ? 'chip chip-success' : 'chip';
  const parts = [
    <strong key="event">{t(`events.${eventLabelKey(item.event)}`)}</strong>,
    ...(item.channel === null ? [] : [<Fragment key="channel">{t(`channels.${item.channel}`)}</Fragment>]),
    <span key="status" className={chip}>{t(`status.${item.status}`)}</span>,
    ...(item.reason === null ? [] : [<Fragment key="reason">{t(`reasons.${item.reason}`)}</Fragment>]),
    ...(item.attempts > 0 ? [<Fragment key="attempts">{t('attempts', { count: item.attempts })}</Fragment>] : []),
    <time key="time" dateTime={item.updatedAt}>{formatDateTime(item.updatedAt)}</time>,
  ];
  return <li>
    <div className="small">{parts.map((part, index) => <Fragment key={index}>{index > 0 && ' · '}{part}</Fragment>)}</div>
    {item.followedUp && <p className="small muted">{t('followedUp', {
      by: item.followedUp.by ?? t('formerStaff'), time: formatDateTime(item.followedUp.at),
    })}</p>}
  </li>;
}

/** The collapsed **Customer messages** disclosure: every message of the Order, newest first, whatever its status. */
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
        <button type="button" className="btn btn-secondary" onClick={messages.retry}>{t('retry')}</button>
      </div>
      : state.messages.items.length === 0 ? <p className="mt-16 mb-0">{t('empty')}</p>
      : <ul className="message-list">{state.messages.items.map((item) => <MessageRow key={`${item.event}/${item.channel}`}
        item={item} />)}</ul>}
  </details>;
}
