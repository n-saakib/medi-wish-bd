import { boundedError, invalidResponse, isRecord, readJsonResponse } from './api';
import { projectCartLines, type CartQuote, type QuoteRequestLine } from './cartQuote';
import { moneyPattern, publicCatalogMaxJsonBytes, publicIdPattern } from './publicCards';
import type { SessionClient } from './session';

/**
 * The signed-in Customer's cart, stored with the account under `/api/user/me/cart`. Every request goes through the
 * session's `authenticatedFetch` (Bearer token, one refresh and retry on `401`); every answer is the whole cart, priced
 * by the server exactly like the guest quote. Commands carry absolute quantities, so a repeated command is harmless.
 */
export type SeenPrice = { productId: string; price: string };
export type NotMergedReason = 'UNAVAILABLE' | 'CART_FULL';
export type MergeOutcome = {
  mergeId: string; replayed: boolean; merged: string[]; capped: string[];
  notMerged: { productId: string; reason: NotMergedReason }[];
};
/** The owner's account state; `CLOSURE_REQUESTED` makes the cart read-only (P4). */
export type CartAccountState = 'ACTIVE' | 'CLOSURE_REQUESTED';
export type AccountCart = { cart: CartQuote; seenPrices: SeenPrice[]; accountState: CartAccountState; merge: MergeOutcome | null };

type AuthenticatedSession = Pick<SessionClient, 'authenticatedFetch'>;
const cartPath = '/api/user/me/cart';
const json = { 'Content-Type': 'application/json' };

const idList = (value: unknown): value is string[] =>
  Array.isArray(value) && value.length <= 50 && value.every((id) => typeof id === 'string' && publicIdPattern.test(id))
  && new Set(value).size === value.length;

function projectMerge(value: unknown): MergeOutcome | null | undefined {
  if (value === null) return null;
  if (!isRecord(value) || typeof value.mergeId !== 'string' || !publicIdPattern.test(value.mergeId)
    || typeof value.replayed !== 'boolean' || !idList(value.merged) || !idList(value.capped)
    || !Array.isArray(value.notMerged) || value.notMerged.length > 50) return undefined;
  const merged = new Set(value.merged);
  if (value.capped.some((id) => !merged.has(id))) return undefined;
  const notMerged: MergeOutcome['notMerged'] = [];
  for (const item of value.notMerged as unknown[]) {
    if (!isRecord(item) || typeof item.productId !== 'string' || !publicIdPattern.test(item.productId)
      || (item.reason !== 'UNAVAILABLE' && item.reason !== 'CART_FULL') || merged.has(item.productId)
      || notMerged.some((other) => other.productId === item.productId)) return undefined;
    notMerged.push({ productId: item.productId, reason: item.reason });
  }
  return { mergeId: value.mergeId, replayed: value.replayed, merged: [...value.merged], capped: [...value.capped], notMerged };
}

/** The cart answer when it is well formed: a valid cart, seen prices only for its lines, a known account state, and a `merge` key. */
export function projectAccountCart(value: unknown): AccountCart | undefined {
  if (!isRecord(value) || !('merge' in value) || !Array.isArray(value.seenPrices)) return undefined;
  const accountState = value.accountState;
  if (accountState !== 'ACTIVE' && accountState !== 'CLOSURE_REQUESTED') return undefined;
  const cart = projectCartLines(value.cart);
  if (!cart) return undefined;
  const lineIds = new Set(cart.lines.map((line) => line.productId));
  const seenPrices: SeenPrice[] = [];
  for (const item of value.seenPrices as unknown[]) {
    if (!isRecord(item) || typeof item.productId !== 'string' || !lineIds.has(item.productId)
      || typeof item.price !== 'string' || !moneyPattern.test(item.price)
      || seenPrices.some((other) => other.productId === item.productId)) return undefined;
    seenPrices.push({ productId: item.productId, price: item.price });
  }
  const merge = projectMerge(value.merge);
  if (merge === undefined) return undefined;
  return { cart, seenPrices, accountState, merge };
}

async function readCart(response: Response): Promise<AccountCart> {
  if (response.status !== 200) throw await boundedError(response);
  const result = projectAccountCart(await readJsonResponse(response, publicCatalogMaxJsonBytes));
  if (!result) throw invalidResponse(response.status);
  return result;
}

const linePath = (productId: string) => `${cartPath}/lines/${encodeURIComponent(productId.toLowerCase())}`;

export function loadAccountCart(session: AuthenticatedSession): Promise<AccountCart> {
  return session.authenticatedFetch(cartPath, { method: 'GET' }, readCart);
}

/** Sets a line to `quantity` (1–99), creating it when the Product is not in the cart. */
export function putCartLine(session: AuthenticatedSession, productId: string, quantity: number): Promise<AccountCart> {
  return session.authenticatedFetch(linePath(productId), { method: 'PUT', headers: json, body: JSON.stringify({ quantity }) }, readCart);
}

export function deleteCartLine(session: AuthenticatedSession, productId: string): Promise<AccountCart> {
  return session.authenticatedFetch(linePath(productId), { method: 'DELETE' }, readCart);
}

/** Merges the guest selection once per `mergeId`; only ids and quantities leave the browser. */
export function mergeGuestCart(session: AuthenticatedSession, mergeId: string, lines: QuoteRequestLine[]): Promise<AccountCart> {
  const body = { mergeId, lines: lines.map(({ productId, quantity }) => ({ productId, quantity })) };
  return session.authenticatedFetch(`${cartPath}/merges`, { method: 'POST', headers: json, body: JSON.stringify(body) }, readCart);
}

/** Records the current prices as seen; the server reads them itself, no price is sent. */
export function markCartPricesSeen(session: AuthenticatedSession): Promise<AccountCart> {
  return session.authenticatedFetch(`${cartPath}/seen-prices`, { method: 'PUT' }, readCart);
}
