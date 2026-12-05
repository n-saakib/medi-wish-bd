'use client';

import { useSyncExternalStore } from 'react';
import type { MergeOutcome } from '../lib/accountCart';
import { boundedText, isRecord } from '../lib/api';
import type { CartQuote } from '../lib/cartQuote';
import { moneyPattern } from '../lib/publicCards';
import type { CartLine } from './cartStore';

/**
 * What a merge did that the Customer should know (E12): a line capped at 99, a Product left out because the cart was
 * full or because it is no longer sold, and a price that changed since the guest tab saw it. Names are the ones the
 * guest tab stored, because a left-out Product is saved nowhere else. The notice is kept in `sessionStorage` until
 * `/cart` shows it, so a reload before then does not lose it; it holds public catalog text only and is validated on
 * read like the cart.
 */
export type MergeItem =
  | { kind: 'capped'; name: string; saleUnit: string }
  | { kind: 'full' | 'unavailable'; name: string }
  | { kind: 'price'; name: string; price: string; previous: string };

export const mergeNoticeKey = 'mediwish.cartMerge';
/** 50 guest lines can give at most one capped or left-out item and one price item each. */
const maxItems = 100;

/** `undefined` until read from storage; `null` when there is no notice. */
let current: MergeItem[] | null | undefined;
let clearTimer: ReturnType<typeof setTimeout> | null = null;
const listeners = new Set<() => void>();

function notify(): void {
  for (const listener of listeners) listener();
}

/** The items for a merge answer, in guest-cart order; empty for a clean merge. */
export function buildMergeItems(outcome: MergeOutcome, guest: CartLine[], cart: CartQuote): MergeItem[] {
  const items: MergeItem[] = [];
  const capped = new Set(outcome.capped);
  const merged = new Set(outcome.merged);
  for (const line of guest) {
    const id = line.productId;
    const left = outcome.notMerged.find((item) => item.productId === id);
    if (left) items.push({ kind: left.reason === 'CART_FULL' ? 'full' : 'unavailable', name: line.name });
    if (capped.has(id)) items.push({ kind: 'capped', name: line.name, saleUnit: line.saleUnit });
    const price = merged.has(id) ? cart.lines.find((item) => item.productId === id)?.price?.price : undefined;
    if (price && price !== line.seenPrice) items.push({ kind: 'price', name: line.name, price, previous: line.seenPrice });
  }
  return items;
}

function parseItem(value: unknown): MergeItem | undefined {
  if (!isRecord(value) || Array.isArray(value) || !boundedText(value.name, 160)) return undefined;
  const { kind, name } = value;
  if (kind === 'full' || kind === 'unavailable') return { kind, name };
  if (kind === 'capped' && boundedText(value.saleUnit, 80)) return { kind, name, saleUnit: value.saleUnit };
  if (kind === 'price' && typeof value.price === 'string' && moneyPattern.test(value.price)
    && typeof value.previous === 'string' && moneyPattern.test(value.previous)) return { kind, name, price: value.price, previous: value.previous };
  return undefined;
}

/** The stored items when the whole value is valid (version 1, 1–100 known items); anything else is no notice. */
export function parseMergeNotice(raw: string | null): MergeItem[] | null {
  if (raw === null) return null;
  let value: unknown;
  try {
    value = JSON.parse(raw);
  } catch {
    return null;
  }
  if (!isRecord(value) || value.v !== 1 || !Array.isArray(value.items) || value.items.length === 0
    || value.items.length > maxItems) return null;
  const items = value.items.map(parseItem);
  return items.some((item) => !item) ? null : items as MergeItem[];
}

export function readMergeNotice(): MergeItem[] | null {
  if (current === undefined) {
    try {
      current = parseMergeNotice(window.sessionStorage.getItem(mergeNoticeKey));
    } catch {
      current = null;
    }
  }
  return current;
}

function removeStored(): void {
  try {
    window.sessionStorage.removeItem(mergeNoticeKey);
  } catch {
    // Storage blocked: nothing was stored.
  }
}

/** Keeps a merge's items for `/cart`; nothing is written for a clean merge. */
export function writeMergeNotice(items: MergeItem[]): void {
  if (items.length === 0) return;
  current = items.slice(0, maxItems);
  try {
    window.sessionStorage.setItem(mergeNoticeKey, JSON.stringify({ v: 1, items: current }));
  } catch {
    // Storage blocked: the notice lasts for this page view.
  }
  notify();
}

/** Called while `/cart` shows the notice: it is no longer stored, so leaving or reloading the page ends it. */
export function holdMergeNotice(): void {
  if (clearTimer !== null) clearTimeout(clearTimer);
  clearTimer = null;
  removeStored();
}

/**
 * Called when `/cart` stops showing the notice: the in-memory copy goes on the next task, unless the page shows it
 * again at once (React's development remount).
 */
export function releaseMergeNotice(): void {
  if (clearTimer !== null) clearTimeout(clearTimer);
  clearTimer = setTimeout(() => {
    clearTimer = null;
    clearMergeNotice();
  }, 0);
}

/** Forgets the notice in memory and storage: at sign-out, at expiry and once it was shown. */
export function clearMergeNotice(): void {
  const had = current !== null && current !== undefined;
  current = null;
  removeStored();
  if (had) notify();
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

const serverSnapshot = () => null;

export function useMergeNotice(): MergeItem[] | null {
  return useSyncExternalStore(subscribe, readMergeNotice, serverSnapshot);
}

export function resetMergeNoticeForTests(): void {
  if (clearTimer !== null) clearTimeout(clearTimer);
  clearTimer = null;
  current = undefined;
  listeners.clear();
}
