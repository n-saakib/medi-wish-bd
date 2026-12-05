import { randomUUID } from 'node:crypto';
import { expect, it } from 'vitest';
import { ApiError } from '../src/lib/api';
import { requestCartQuote, type QuoteRequestLine } from '../src/lib/cartQuote';

function apiBase(): string {
  const baseUrl = process.env.MEDI_WISH_API_URL;
  if (!baseUrl) throw new Error('Set MEDI_WISH_API_URL to the running test backend before integration tests.');
  return baseUrl;
}

const isoDate = /^\d{4}-\d{2}-\d{2}$/;

it('ticket 23: the real quote client reads an empty cart and unknown Products as UNAVAILABLE lines with nulls', async () => {
  const options = { baseUrl: apiBase() };
  const empty = await requestCartQuote([], new AbortController().signal, options);
  expect(empty).toMatchObject({ lines: [], summary: { items: '0.00', saving: '0.00', availableLines: 0, unavailableLines: 0 } });
  expect(empty.pricedOn).toMatch(isoDate);

  const lines: QuoteRequestLine[] = [{ productId: randomUUID(), quantity: 3 }, { productId: randomUUID(), quantity: 99 }];
  const quote = await requestCartQuote(lines, new AbortController().signal, options);
  expect(quote.lines).toEqual(lines.map(({ productId, quantity }) => ({
    productId, quantity, status: 'UNAVAILABLE', product: null, price: null, lineTotal: null, lineSaving: null,
  })));
  expect(quote.summary).toEqual({ items: '0.00', saving: '0.00', availableLines: 0, unavailableLines: 2 });
  expect(quote.pricedOn).toMatch(isoDate);
});

it('ticket 23: the real API rejections reach the client as bounded errors without the cart', async () => {
  const options = { baseUrl: apiBase() };
  const id = randomUUID();
  const invalid: QuoteRequestLine[][] = [
    [{ productId: id, quantity: 0 }],
    [{ productId: id, quantity: 100 }],
    [{ productId: id, quantity: 1 }, { productId: id.toUpperCase(), quantity: 2 }],
    Array.from({ length: 51 }, () => ({ productId: randomUUID(), quantity: 1 })),
  ];
  for (const lines of invalid) {
    const failure = await requestCartQuote(lines, new AbortController().signal, options).catch((reason: unknown) => reason);
    expect(failure).toBeInstanceOf(ApiError);
    expect(failure).toMatchObject({ code: 'INVALID_REQUEST', status: 400 });
    expect(String((failure as Error).message)).not.toContain(id);
  }
});
