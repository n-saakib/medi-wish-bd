'use client';

import { useSyncExternalStore } from 'react';
import {
  deleteCartLine, loadAccountCart, markCartPricesSeen, mergeGuestCart, putCartLine, type AccountCart, type SeenPrice,
} from '../lib/accountCart';
import { ApiError } from '../lib/api';
import type { CartQuote, QuoteLine } from '../lib/cartQuote';
import type { SessionClient } from '../lib/session';
import { clearCart, ensureMergeId, readCart, readMergeId, type ShownProduct } from './cartStore';
import { buildMergeItems, writeMergeNotice } from './mergeNotice';

/**
 * The signed-in Customer's cart in the browser: an in-memory copy of the account cart (never written to web storage).
 * One session generation is served at a time; every answer for an earlier one is dropped. Edits are applied to the copy
 * at once and sent one command at a time as absolute quantities; a queued command that a later edit of the same
 * Product supersedes is never sent. Only the newest answer replaces the copy.
 */
export type AccountCartStatus = 'idle' | 'loading' | 'ready' | 'failed';
/** A line as shown: the server line, or the edit not yet answered (`changed`, its money not current). */
export type AccountLine = QuoteLine & { changed: boolean };
export type CartFailureReason = 'updateFailed' | 'closing' | 'full';
/** The latest refused or failed edit; `serial` grows with each, so a control shows only failures after its own press. */
export type CartFailure = { productId: string | null; reason: CartFailureReason; serial: number };
export type AccountCartState = {
  generation: number | null;
  status: AccountCartStatus;
  cart: CartQuote | null;
  seenPrices: SeenPrice[];
  lines: AccountLine[] | null;
  pending: boolean;
  mergeFailed: boolean;
  closing: boolean;
  updateFailed: boolean;
  failure: CartFailure | null;
  /** The name and Sale Unit of every Product this page saw AVAILABLE, for a line that later answers UNAVAILABLE. */
  names: Readonly<Record<string, { name: string; saleUnit: string }>>;
};

type AuthenticatedSession = Pick<SessionClient, 'authenticatedFetch'>;
type Edit = { quantity: number; shown?: ShownProduct };

const initialState: AccountCartState = {
  generation: null, status: 'idle', cart: null, seenPrices: [], lines: null, pending: false,
  mergeFailed: false, closing: false, updateFailed: false, failure: null, names: {},
};

let state = initialState;
let session: AuthenticatedSession | null = null;
/** Changes at every reset, so callbacks of an earlier session do nothing. */
let epoch = 0;
/** Numbers every request; an answer replaces the copy only when it is newer than the last one applied. */
let requests = 0;
let applied = 0;
let failures = 0;
const edits = new Map<string, Edit>();
let queue: string[] = [];
let inFlight = false;
/** A merge is on its way: a reload then waits for its answer, which already carries the whole cart. */
let merging = false;
let seenKey: string | null = null;
const listeners = new Set<() => void>();

function notify(): void {
  for (const listener of listeners) listener();
}

function displayLines(cart: CartQuote | null): AccountLine[] | null {
  if (!cart) return null;
  const lines: AccountLine[] = [];
  for (const line of cart.lines) {
    const edit = edits.get(line.productId);
    if (!edit) lines.push({ ...line, changed: false });
    else if (edit.quantity > 0) lines.push({ ...line, quantity: edit.quantity, changed: true });
  }
  for (const [productId, edit] of edits) {
    if (edit.quantity === 0 || cart.lines.some((line) => line.productId === productId)) continue;
    const shown = edit.shown;
    lines.push({
      productId, quantity: edit.quantity, status: 'AVAILABLE', changed: true,
      product: shown ? { name: shown.name, genericName: null, saleUnit: shown.saleUnit, image: null } : null,
      price: shown ? { sellingPrice: shown.price, mrp: null, price: shown.price, saving: '0.00', discount: null } : null,
      lineTotal: null, lineSaving: null,
    });
  }
  return lines;
}

function update(patch: Partial<AccountCartState>): void {
  const next = { ...state, ...patch };
  state = { ...next, lines: displayLines(next.cart), pending: edits.size > 0 };
  notify();
}

function isCode(reason: unknown, code: string): boolean {
  return reason instanceof ApiError && reason.code === code;
}

function isUnauthorized(reason: unknown): boolean {
  return reason instanceof ApiError && reason.status === 401;
}

/**
 * Applies a cart answer when it is the newest so far; an older one is dropped. The answer's account state sets
 * `closing`, so a closing account is read-only from its first read, before any refused write.
 */
function apply(result: AccountCart, request: number, patch: Partial<AccountCartState> = {}): void {
  if (request <= applied) {
    update(patch);
    return;
  }
  applied = request;
  const names = { ...state.names };
  for (const line of result.cart.lines) {
    if (line.product) names[line.productId] = { name: line.product.name, saleUnit: line.product.saleUnit };
  }
  update({
    ...patch, status: 'ready', cart: result.cart, seenPrices: result.seenPrices, names,
    closing: result.accountState === 'CLOSURE_REQUESTED',
  });
}

/**
 * A write refused with `ACCOUNT_CLOSING`: the account is closing now. Answers sent before the refusal are dropped, so
 * an older read that still saw `ACTIVE` cannot lift the read-only state again.
 */
function refusedAsClosing(request: number, patch: Partial<AccountCartState> = {}): void {
  applied = Math.max(applied, request);
  update({ ...patch, closing: true });
}

function fail(productId: string | null, reason: CartFailureReason): CartFailure {
  failures += 1;
  return { productId, reason, serial: failures };
}

function load(): void {
  if (!session) return;
  const started = epoch;
  const request = ++requests;
  loadAccountCart(session).then((result) => {
    if (started === epoch) apply(result, request);
  }, () => {
    // A copy already shown stays; only a cart never loaded shows the failure (401 is the session's expiry path).
    if (started === epoch && state.cart === null) update({ status: 'failed' });
  });
}

function merge(): void {
  if (!session) return;
  const guest = readCart();
  const mergeId = ensureMergeId();
  const started = epoch;
  const request = ++requests;
  merging = true;
  mergeGuestCart(session, mergeId, guest).then((result) => {
    if (started !== epoch) return;
    merging = false;
    if (readMergeId() === mergeId) clearCart();
    if (result.merge) writeMergeNotice(buildMergeItems(result.merge, guest, result.cart));
    const stale = request <= applied;
    apply(result, request, { mergeFailed: false });
    // A newer answer may have been read before the merge committed; read once more so the merged lines are shown.
    if (stale) load();
  }, (reason: unknown) => {
    if (started !== epoch) return;
    merging = false;
    if (isUnauthorized(reason)) return;
    // Closing: not merged and not retried this session (P4). Anything else is offered again with the same merge id.
    if (isCode(reason, 'ACCOUNT_CLOSING')) refusedAsClosing(request, { mergeFailed: false });
    else update({ mergeFailed: true });
    load();
  });
}

/**
 * Starts the account cart of session `generation`: the guest lines in this tab are merged into it, or, when there are
 * none, it is read. A second call for the same generation does nothing.
 */
export function syncAccountCart(client: AuthenticatedSession, generation: number): void {
  if (state.generation === generation && session) return;
  resetAccountCart();
  session = client;
  update({ generation, status: 'loading' });
  if (readCart().length > 0) merge();
  else load();
}

/** Reads the cart again (tab visible again, Dhaka midnight, **Try again**); a merge that failed is retried first. */
export function reloadAccountCart(): void {
  if (!session || merging) return;
  if (state.status === 'failed') update({ status: 'loading' });
  if (state.mergeFailed && !state.closing && readCart().length > 0) merge();
  else load();
}

function pump(): void {
  if (inFlight || !session) return;
  const productId = queue.shift();
  if (productId === undefined) return;
  const edit = edits.get(productId);
  const held = state.cart?.lines.find((line) => line.productId === productId)?.quantity ?? 0;
  if (!edit || edit.quantity === held) {
    if (edit) edits.delete(productId);
    update({});
    pump();
    return;
  }
  inFlight = true;
  const started = epoch;
  const request = ++requests;
  const command = edit.quantity === 0 ? deleteCartLine(session, productId) : putCartLine(session, productId, edit.quantity);
  command.then((result) => {
    if (started !== epoch) return;
    inFlight = false;
    if (edits.get(productId) === edit) edits.delete(productId);
    const stale = request <= applied;
    apply(result, request, { updateFailed: false });
    // An older answer than the copy shown may predate this command; read once more so the copy catches up.
    if (stale && edits.size === 0) load();
    pump();
  }, (reason: unknown) => {
    if (started !== epoch) return;
    inFlight = false;
    // Queued edits of other Products are dropped with this one; they revert, so they count as a failed update.
    const othersDropped = [...edits.keys()].some((id) => id !== productId);
    edits.clear();
    queue = [];
    if (isUnauthorized(reason)) {
      update({});
      return;
    }
    if (isCode(reason, 'ACCOUNT_CLOSING')) {
      refusedAsClosing(request, { failure: fail(productId, 'closing') });
      return;
    }
    update(isCode(reason, 'CART_FULL')
      ? { failure: fail(productId, 'full'), ...(othersDropped ? { updateFailed: true } : {}) }
      : { updateFailed: true, failure: fail(productId, 'updateFailed') });
    load();
  });
}

/**
 * Sets a line to `quantity` (0 removes it) in the copy at once and queues the command. `shown` names a Product that
 * is not in the cart yet. A closing account changes nothing and records why.
 */
export function setAccountQuantity(productId: string, quantity: number, shown?: ShownProduct): void {
  if (!session || state.status !== 'ready' || !Number.isInteger(quantity) || quantity < 0 || quantity > 99) return;
  const id = productId.toLowerCase();
  if (state.closing) {
    update({ failure: fail(id, 'closing') });
    return;
  }
  edits.set(id, { quantity, shown: shown ?? edits.get(id)?.shown });
  if (!queue.includes(id)) queue.push(id);
  update({});
  pump();
}

export function removeAccountLine(productId: string): void {
  setAccountQuantity(productId, 0);
}

/** Records the current prices as seen, once per set of changed prices (`key`) in this session. */
export function markAccountPricesSeen(key: string): void {
  if (!session || seenKey === key || state.closing) return;
  seenKey = key;
  const started = epoch;
  const request = ++requests;
  markCartPricesSeen(session).then((result) => {
    if (started === epoch) apply(result, request);
  }, (reason: unknown) => {
    if (started !== epoch) return;
    if (isCode(reason, 'ACCOUNT_CLOSING')) refusedAsClosing(request);
    // Any other failure lets the next answer showing the same changed prices ask again.
    else if (seenKey === key) seenKey = null;
  });
}

/** Forgets the account cart and drops every queued command; answers still on their way are ignored. */
export function resetAccountCart(): void {
  epoch += 1;
  session = null;
  edits.clear();
  queue = [];
  inFlight = false;
  merging = false;
  seenKey = null;
  if (state === initialState) return;
  state = initialState;
  notify();
}

export function readAccountCart(): AccountCartState {
  return state;
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

const serverSnapshot = () => initialState;

export function useAccountCart(): AccountCartState {
  return useSyncExternalStore(subscribe, readAccountCart, serverSnapshot);
}

/** The serial of the latest failure, so a control can show only the failures that follow its own press. */
export function failureSerial(): number {
  return failures;
}
