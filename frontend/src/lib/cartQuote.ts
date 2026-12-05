import { apiRequest, boundedError, boundedText, endpoint, invalidResponse, isRecord, readJsonResponse, type ApiClientOptions } from './api';
import { isCalendarDate } from './discounts';
import {
  nonNegativeInteger, nullableText, projectImage, projectPrice, publicCatalogMaxJsonBytes, publicIdPattern, type PublicImage,
  type PublicPrice,
} from './publicCards';

/**
 * The cart quote from the browser: today's price of each cart line, read from `POST /api/cart/quote`. Only Product ids
 * and quantities are sent, in the JSON body of an anonymous request (no cookie, no `Authorization` header). The quote is
 * accepted only when its lines answer the request one for one.
 */
export type QuoteRequestLine = { productId: string; quantity: number };
export type CartProduct = { name: string; genericName: string | null; saleUnit: string; image: PublicImage | null };
export type QuoteLine = {
  productId: string; quantity: number; status: 'AVAILABLE' | 'UNAVAILABLE'; product: CartProduct | null;
  price: PublicPrice | null; lineTotal: string | null; lineSaving: string | null;
};
export type CartQuote = {
  lines: QuoteLine[];
  summary: { items: string; saving: string; availableLines: number; unavailableLines: number };
  pricedOn: string;
};

/** Line and cart money: up to 99 × 50 of a 7-digit price fits in 12 digits. */
const totalPattern = /^\d{1,12}\.\d{2}$/;
const total = (value: unknown): value is string => typeof value === 'string' && totalPattern.test(value);

function projectProduct(value: unknown): CartProduct | undefined {
  if (!isRecord(value) || !boundedText(value.name, 160) || !nullableText(value.genericName, 200)
    || !boundedText(value.saleUnit, 80)) return undefined;
  const image = value.image === null ? null : projectImage(value.image);
  if (image === undefined) return undefined;
  return { name: value.name, genericName: value.genericName, saleUnit: value.saleUnit, image };
}

function projectLine(value: unknown): QuoteLine | undefined {
  if (!isRecord(value) || typeof value.productId !== 'string' || !publicIdPattern.test(value.productId)
    || !Number.isInteger(value.quantity) || (value.quantity as number) < 1 || (value.quantity as number) > 99) return undefined;
  const productId = value.productId;
  const quantity = value.quantity as number;
  if (value.status === 'UNAVAILABLE') {
    if (value.product !== null || value.price !== null || value.lineTotal !== null || value.lineSaving !== null) return undefined;
    return { productId, quantity, status: 'UNAVAILABLE', product: null, price: null, lineTotal: null, lineSaving: null };
  }
  if (value.status !== 'AVAILABLE' || !total(value.lineTotal) || !total(value.lineSaving)) return undefined;
  const product = projectProduct(value.product);
  const price = projectPrice(value.price);
  if (!product || !price) return undefined;
  return { productId, quantity, status: 'AVAILABLE', product, price, lineTotal: value.lineTotal, lineSaving: value.lineSaving };
}

/**
 * A well-formed cart of at most 50 lines with distinct lower-case ids, quantities 1–99 and a summary that counts them;
 * shared by the guest quote and the account cart.
 */
export function projectCartLines(value: unknown): CartQuote | undefined {
  if (!isRecord(value) || !Array.isArray(value.lines) || value.lines.length > 50
    || !isCalendarDate(value.pricedOn) || !isRecord(value.summary)) return undefined;
  const lines = value.lines.map(projectLine);
  if (lines.some((line) => !line) || new Set(lines.map((line) => line!.productId)).size !== lines.length) return undefined;
  const { items, saving, availableLines, unavailableLines } = value.summary;
  const available = lines.filter((line) => line!.status === 'AVAILABLE').length;
  if (!total(items) || !total(saving) || !nonNegativeInteger(availableLines) || !nonNegativeInteger(unavailableLines)
    || availableLines !== available || unavailableLines !== lines.length - available) return undefined;
  return { lines: lines as QuoteLine[], summary: { items, saving, availableLines, unavailableLines }, pricedOn: value.pricedOn };
}

/** The quote when it is well formed and its lines match `requested` in length, order, id and quantity. */
export function projectCartQuote(value: unknown, requested: QuoteRequestLine[]): CartQuote | undefined {
  const quote = projectCartLines(value);
  if (!quote || quote.lines.length !== requested.length || quote.lines.some((line, index) =>
    line.productId !== requested[index].productId.toLowerCase() || line.quantity !== requested[index].quantity)) return undefined;
  return quote;
}

/** Prices the cart lines; only each line's id and quantity leave the browser. */
export function requestCartQuote(lines: QuoteRequestLine[], signal: AbortSignal, options: ApiClientOptions = {}): Promise<CartQuote> {
  const fetcher = options.fetch ?? ((input, init) => fetch(input, init));
  const requested = lines.map(({ productId, quantity }) => ({ productId, quantity }));
  return apiRequest(fetcher, endpoint('/api/cart/quote', options.baseUrl), {
    method: 'POST',
    credentials: 'omit',
    signal,
    headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
    body: JSON.stringify({ lines: requested }),
  }, async (response) => {
    if (response.status !== 200) throw await boundedError(response);
    const result = projectCartQuote(await readJsonResponse(response, publicCatalogMaxJsonBytes), requested);
    if (!result) throw invalidResponse(response.status);
    return result;
  });
}

/** The instant (epoch ms) of the Asia/Dhaka midnight that ends `pricedOn`: Dhaka is UTC+6 all year. */
export function nextDhakaMidnight(pricedOn: string): number {
  return Date.parse(`${pricedOn}T18:00:00Z`);
}
