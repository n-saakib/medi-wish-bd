'use client';

import { useSyncExternalStore } from 'react';
import { boundedText, isRecord } from '../lib/api';
import type { CartQuote } from '../lib/cartQuote';
import { moneyPattern, publicIdPattern } from '../lib/publicCards';

/**
 * The guest cart: kept in memory and in one `sessionStorage` entry, so it lasts for the browser tab and nowhere else
 * (never a cookie, local storage or the server). Each line keeps only the Product id, the quantity and what the shopper
 * last saw: the price, the name and the Sale Unit. Prices are always quoted again by the API; `seenPrice` only tells
 * the cart page that a price changed.
 */
export type CartLine = { productId: string; quantity: number; seenPrice: string; name: string; saleUnit: string };
/** What a page showed for a Product when it was added. */
export type ShownProduct = { name: string; saleUnit: string; price: string };
export type AddOutcome = 'added' | 'capped' | 'full' | 'invalid';

export const cartStorageKey = 'mediwish.cart';
export const maxCartLines = 50;
export const maxLineQuantity = 99;
const empty: CartLine[] = [];

let current: CartLine[] | null = null;
const listeners = new Set<() => void>();

const validQuantity = (value: unknown): value is number =>
  Number.isInteger(value) && (value as number) >= 1 && (value as number) <= maxLineQuantity;
const validShown = (name: unknown, saleUnit: unknown, price: unknown) =>
  boundedText(name, 160) && boundedText(saleUnit, 80) && typeof price === 'string' && moneyPattern.test(price);

/**
 * The stored lines that are valid, in order: ids lower-cased, the first line kept for a repeated id, unknown keys
 * dropped, at most 50 lines. Anything else, including another version, is an empty cart.
 */
export function parseStoredCart(raw: string | null): CartLine[] {
  if (raw === null) return empty;
  let value: unknown;
  try {
    value = JSON.parse(raw);
  } catch {
    return empty;
  }
  if (!isRecord(value) || Array.isArray(value) || value.v !== 1 || !Array.isArray(value.lines)) return empty;
  const lines: CartLine[] = [];
  const seen = new Set<string>();
  for (const item of value.lines as unknown[]) {
    if (lines.length === maxCartLines) break;
    if (!isRecord(item) || Array.isArray(item) || typeof item.productId !== 'string') continue;
    const productId = item.productId.toLowerCase();
    if (!publicIdPattern.test(productId) || seen.has(productId) || !validQuantity(item.quantity)
      || !validShown(item.name, item.saleUnit, item.seenPrice)) continue;
    seen.add(productId);
    lines.push({
      productId, quantity: item.quantity, seenPrice: item.seenPrice as string, name: item.name as string, saleUnit: item.saleUnit as string,
    });
  }
  return lines;
}

/** The current lines; the same array until the next change, as `useSyncExternalStore` requires. Reading never writes. */
export function readCart(): CartLine[] {
  if (current === null) {
    try {
      current = parseStoredCart(window.sessionStorage.getItem(cartStorageKey));
    } catch {
      current = empty;
    }
  }
  return current;
}

function notify(): void {
  for (const listener of listeners) listener();
}

function commit(lines: CartLine[]): void {
  current = lines;
  try {
    window.sessionStorage.setItem(cartStorageKey, JSON.stringify({ v: 1, lines }));
  } catch {
    // Storage blocked or full: the cart still works for this page view.
  }
  notify();
}

/**
 * Adds `quantity` of a Product. A Product already in the cart keeps its first shown values and its quantity grows up to
 * 99 (`capped` when that limit cut it); a new Product is refused as `full` when the cart has 50 lines.
 */
export function addToCart(productId: string, quantity: number, shown: ShownProduct): AddOutcome {
  const id = productId.toLowerCase();
  if (!publicIdPattern.test(id) || !validQuantity(quantity) || !validShown(shown.name, shown.saleUnit, shown.price)) return 'invalid';
  const lines = readCart();
  const index = lines.findIndex((line) => line.productId === id);
  if (index >= 0) {
    const wanted = lines[index].quantity + quantity;
    const next = Math.min(maxLineQuantity, wanted);
    if (next !== lines[index].quantity) commit(lines.map((line, at) => (at === index ? { ...line, quantity: next } : line)));
    return wanted > maxLineQuantity ? 'capped' : 'added';
  }
  if (lines.length >= maxCartLines) return 'full';
  commit([...lines, { productId: id, quantity, seenPrice: shown.price, name: shown.name, saleUnit: shown.saleUnit }]);
  return 'added';
}

/** Sets a line's quantity, kept within 1–99; a non-integer or an id not in the cart changes nothing. */
export function setCartQuantity(productId: string, quantity: number): void {
  if (!Number.isInteger(quantity)) return;
  const id = productId.toLowerCase();
  const next = Math.min(maxLineQuantity, Math.max(1, quantity));
  const lines = readCart();
  const index = lines.findIndex((line) => line.productId === id);
  if (index < 0 || lines[index].quantity === next) return;
  commit(lines.map((line, at) => (at === index ? { ...line, quantity: next } : line)));
}

export function removeFromCart(productId: string): void {
  const id = productId.toLowerCase();
  const lines = readCart();
  if (!lines.some((line) => line.productId === id)) return;
  commit(lines.filter((line) => line.productId !== id));
}

/**
 * Records a quote's prices, names and Sale Units on the matching lines, so a price change is reported once. A quote
 * for other lines or quantities than the cart now has is ignored, and nothing is written when nothing changed.
 */
export function acknowledgePrices(quote: CartQuote): void {
  const lines = readCart();
  if (quote.lines.length !== lines.length
    || quote.lines.some((quoted, index) => quoted.productId !== lines[index].productId || quoted.quantity !== lines[index].quantity)) return;
  let changed = false;
  const next = lines.map((line, index) => {
    const { product, price } = quote.lines[index];
    if (!product || !price || (line.seenPrice === price.price && line.name === product.name && line.saleUnit === product.saleUnit)) return line;
    changed = true;
    return { ...line, seenPrice: price.price, name: product.name, saleUnit: product.saleUnit };
  });
  if (changed) commit(next);
}

/** Empties the cart in memory and in `sessionStorage`; used when a person signs out. */
export function clearCart(): void {
  current = empty;
  try {
    window.sessionStorage.removeItem(cartStorageKey);
  } catch {
    // Storage blocked: nothing was stored.
  }
  notify();
}

export function subscribeCart(listener: () => void): () => void {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

const serverSnapshot = () => null;

/** The lines, or `null` on the server and during hydration, before the stored cart can be read. */
export function useCart(): CartLine[] | null {
  return useSyncExternalStore(subscribeCart, readCart, serverSnapshot);
}

/** The number of lines (not Sale Units); 0 until the stored cart is read. */
export function useCartCount(): number {
  return useCart()?.length ?? 0;
}

/** One Product's line, or `null` when it is not in the cart or the cart is not read yet. */
export function useCartLine(productId: string): CartLine | null {
  const id = productId.toLowerCase();
  return useCart()?.find((line) => line.productId === id) ?? null;
}

/** Forgets the in-memory lines and listeners, so a test starts from `sessionStorage` again. */
export function resetCartForTests(): void {
  current = null;
  listeners.clear();
}
