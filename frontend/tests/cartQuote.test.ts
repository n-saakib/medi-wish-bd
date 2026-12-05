import { afterEach, describe, expect, it, vi } from 'vitest';
import { ApiError, type ApiFetch } from '../src/lib/api';
import { nextDhakaMidnight, projectCartQuote, requestCartQuote, type QuoteRequestLine } from '../src/lib/cartQuote';
import { cartQuoteBody, stalledRoute } from './fakeApi';

const idA = '7d1c3a90-2b8e-4c7f-9e11-0a4b5c6d7e01';
const idB = '7d1c3a90-2b8e-4c7f-9e11-0a4b5c6d7e02';
const baseUrl = 'https://api.example.test';
const requested: QuoteRequestLine[] = [{ productId: idA, quantity: 1 }, { productId: idB, quantity: 3 }];
const image = { url: '/api/public/product-images/2e7a9c11-5b3d-4f8e-a0c2-9d8e7f6a5b01.png', altText: 'Front', width: 800, height: 800 };

/** The §4.2 example: A available with a 10 % Product Discount, B unavailable. */
const example = () => ({
  lines: [
    {
      productId: idA, quantity: 1, status: 'AVAILABLE',
      product: { name: 'Cetrizol 10', genericName: 'Cetirizine', saleUnit: 'Strip of 10 tablets', image },
      price: {
        sellingPrice: '30.00', mrp: '32.00', price: '27.00', saving: '3.00',
        discount: { targetType: 'PRODUCT', kind: 'PERCENTAGE', value: '10' },
      },
      lineTotal: '27.00', lineSaving: '3.00',
    },
    { productId: idB, quantity: 3, status: 'UNAVAILABLE', product: null, price: null, lineTotal: null, lineSaving: null },
  ],
  summary: { items: '27.00', saving: '3.00', availableLines: 1, unavailableLines: 1 },
  pricedOn: '2026-12-04',
});
type Example = ReturnType<typeof example>;

function recording(answer: (url: URL, init: RequestInit) => Response | Promise<Response>) {
  const calls: { url: URL; init: RequestInit }[] = [];
  const fetch: ApiFetch = async (url, init) => {
    calls.push({ url, init });
    return answer(url, init);
  };
  return { calls, fetch };
}

afterEach(() => vi.useRealTimers());

describe('requestCartQuote', () => {
  it('U-F17 posts exactly lines[{productId, quantity}] as JSON to the quote path', async () => {
    const api = recording(() => Response.json(example()));
    const lines = [
      { productId: idA, quantity: 1, seenPrice: '27.00', name: 'Cetrizol 10', saleUnit: 'Strip of 10 tablets', price: '0.01' },
      { productId: idB, quantity: 3, seenPrice: '5.00', name: 'Gone', saleUnit: 'Bottle' },
    ];
    await requestCartQuote(lines, new AbortController().signal, { baseUrl, fetch: api.fetch });
    const [{ url, init }] = api.calls;
    expect(url.href).toBe(`${baseUrl}/api/cart/quote`);
    expect(init.method).toBe('POST');
    expect(new Headers(init.headers).get('Content-Type')).toBe('application/json');
    expect(init.body).toBe(JSON.stringify({ lines: requested }));
    expect(init.body as string).not.toMatch(/price|name|saleUnit|seen/i);
  });

  it('U-F18 sends no cookie and no Authorization header', async () => {
    const api = recording(() => Response.json(example()));
    await requestCartQuote(requested, new AbortController().signal, { baseUrl, fetch: api.fetch });
    const [{ init }] = api.calls;
    expect(init).toMatchObject({ credentials: 'omit', cache: 'no-store', redirect: 'error' });
    expect(new Headers(init.headers).has('Authorization')).toBe(false);
  });

  it('U-F19 reads a 50-line quote with every text at its maximum length (over 16 KiB)', async () => {
    const lines = Array.from({ length: 50 }, (_, index) => ({
      productId: `00000000-0000-4000-8000-${String(index).padStart(12, '0')}`, quantity: 99,
    }));
    const catalog = Object.fromEntries(lines.map(({ productId }) => [productId, {
      name: 'n'.repeat(160), genericName: 'g'.repeat(200), saleUnit: 's'.repeat(80), price: '9999999.99',
      image: { ...image, altText: 'a'.repeat(160) },
    }]));
    const body = JSON.stringify(cartQuoteBody(lines, catalog));
    expect(body.length).toBeGreaterThan(16 * 1024);
    const api = recording(() => new Response(body, { status: 200, headers: { 'Content-Type': 'application/json' } }));
    const quote = await requestCartQuote(lines, new AbortController().signal, { baseUrl, fetch: api.fetch });
    expect(quote.lines).toHaveLength(50);
    expect(quote.summary.items).toBe('49499999950.50');
  });

  it.each([
    [400, 'INVALID_REQUEST'],
    [415, 'INVALID_REQUEST'],
    [500, 'INTERNAL_ERROR'],
  ])('U-F23 maps a %i to a bounded error without the message', async (status, code) => {
    const api = recording(() => Response.json({ code, message: 'secret Cetrizol detail', requestId: 'r1' }, { status }));
    const failure = await requestCartQuote(requested, new AbortController().signal, { baseUrl, fetch: api.fetch })
      .catch((reason: unknown) => reason);
    expect(failure).toBeInstanceOf(ApiError);
    expect(failure).toMatchObject({ code, status, message: '' });
    expect(JSON.stringify(failure)).not.toContain('Cetrizol');
  });

  it('U-F23 maps a network failure to REQUEST_FAILED', async () => {
    const fetch: ApiFetch = async () => { throw new TypeError('Failed to fetch'); };
    await expect(requestCartQuote(requested, new AbortController().signal, { baseUrl, fetch }))
      .rejects.toMatchObject({ code: 'REQUEST_FAILED', status: 0 });
  });

  it('U-F23 maps a timeout to REQUEST_FAILED', async () => {
    vi.useFakeTimers();
    const fetch: ApiFetch = (url, init) => Promise.resolve(stalledRoute(new Request(url, { signal: init.signal })));
    const pending = requestCartQuote(requested, new AbortController().signal, { baseUrl, fetch }).catch((reason: unknown) => reason);
    await vi.advanceTimersByTimeAsync(10_000);
    expect(await pending).toMatchObject({ code: 'REQUEST_FAILED', status: 0 });
  });

  it('U-F23 maps an invalid body to INVALID_RESPONSE', async () => {
    const api = recording(() => Response.json({ ...example(), pricedOn: 'today' }));
    await expect(requestCartQuote(requested, new AbortController().signal, { baseUrl, fetch: api.fetch }))
      .rejects.toMatchObject({ code: 'INVALID_RESPONSE', status: 200 });
  });

  it('rejects with REQUEST_FAILED when cancelled', async () => {
    const controller = new AbortController();
    controller.abort();
    const fetch: ApiFetch = async (_url, init) => {
      if (init.signal?.aborted) throw new DOMException('aborted', 'AbortError');
      return Response.json(example());
    };
    await expect(requestCartQuote(requested, controller.signal, { baseUrl, fetch }))
      .rejects.toMatchObject({ code: 'REQUEST_FAILED', status: 0 });
  });
});

describe('projectCartQuote', () => {
  it('U-F19 accepts the §4.2 example with an UNAVAILABLE line of explicit nulls', () => {
    expect(projectCartQuote(example(), requested)).toEqual(example());
  });

  it('U-F19 accepts a summary and line totals at the 12-digit limit', () => {
    const wide = example();
    wide.lines[0].lineTotal = '49499999950.50';
    wide.summary.items = '49499999950.50';
    expect(projectCartQuote(wide, requested)?.summary.items).toBe('49499999950.50');
  });

  it('drops unknown keys', () => {
    const extra = { ...example(), cartId: 'x' } as Example & { cartId: string };
    expect(projectCartQuote(extra, requested)).toEqual(example());
  });

  const broken: [string, (quote: Example) => void][] = [
    ['a 13-digit summary', (quote) => { quote.summary.items = '1234567890123.00'; }],
    ['a 13-digit line total', (quote) => { quote.lines[0].lineTotal = '1234567890123.00'; }],
    ['a unit price over 7 digits', (quote) => { quote.lines[0].price!.price = '12345678.00'; }],
    ['a missing status', (quote) => { delete (quote.lines[0] as Partial<Example['lines'][0]>).status; }],
    ['an unknown status', (quote) => { quote.lines[0].status = 'RESERVED'; }],
    ['an AVAILABLE line without a price', (quote) => { quote.lines[0].price = null; }],
    ['an AVAILABLE line without a product', (quote) => { quote.lines[0].product = null; }],
    ['an AVAILABLE line without a line total', (quote) => { quote.lines[0].lineTotal = null; }],
    ['an UNAVAILABLE line with a price', (quote) => { quote.lines[1].price = example().lines[0].price; }],
    ['an UNAVAILABLE line with a product', (quote) => { quote.lines[1].product = example().lines[0].product; }],
    ['an UNAVAILABLE line with a line total', (quote) => { quote.lines[1].lineTotal = '1.00'; }],
    ['an UNAVAILABLE line missing a null key', (quote) => { delete (quote.lines[1] as Partial<Example['lines'][1]>).lineSaving; }],
    ['a bad pricedOn', (quote) => { quote.pricedOn = '04/12/2026'; }],
    ['an impossible pricedOn', (quote) => { quote.pricedOn = '2026-13-40'; }],
    ['a missing summary', (quote) => { (quote as Partial<Example>).summary = undefined; }],
    ['a wrong available count', (quote) => { quote.summary.availableLines = 2; }],
    ['an overlong name', (quote) => { quote.lines[0].product!.name = 'n'.repeat(161); }],
    ['lines that are not an array', (quote) => { (quote as unknown as { lines: unknown }).lines = {}; }],
  ];
  it.each(broken)('U-F20 rejects %s', (_name, change) => {
    const quote = example();
    change(quote);
    expect(projectCartQuote(quote, requested)).toBeUndefined();
  });

  it.each([
    ['fewer lines', requested.slice(0, 1)],
    ['more lines', [...requested, { productId: idA.replace('7e01', '7e03'), quantity: 1 }]],
    ['another order', [requested[1], requested[0]]],
    ['another id', [{ productId: idA.replace('01', '09'), quantity: 1 }, requested[1]]],
    ['another quantity', [{ productId: idA, quantity: 2 }, requested[1]]],
  ])('U-F21 rejects a quote that does not match the request: %s', (_name, request) => {
    expect(projectCartQuote(example(), request)).toBeUndefined();
  });

  it('U-F22 an upper-case requested id matches the lower-case response id', () => {
    const upper = requested.map((line) => ({ ...line, productId: line.productId.toUpperCase() }));
    expect(projectCartQuote(example(), upper)).toEqual(example());
  });
});

describe('nextDhakaMidnight', () => {
  it('is the Asia/Dhaka midnight that ends pricedOn (18:00 UTC that day)', () => {
    expect(new Date(nextDhakaMidnight('2026-12-04')).toISOString()).toBe('2026-12-04T18:00:00.000Z');
    expect(new Date(nextDhakaMidnight('2026-12-31')).toISOString()).toBe('2026-12-31T18:00:00.000Z');
  });
});
