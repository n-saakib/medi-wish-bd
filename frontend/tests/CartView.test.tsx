// @vitest-environment jsdom
import { NextIntlClientProvider } from 'next-intl';
import { act, createElement, StrictMode } from 'react';
import { createRoot, hydrateRoot, type Root } from 'react-dom/client';
import { renderToString } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import messages from '../messages/en.json';
import { CartView } from '../src/cart/CartView';
import { cartStorageKey, readCart, resetCartForTests, type CartLine } from '../src/cart/cartStore';
import { apiRoutes, cartQuoteBody, deferred, type FakeCartProduct } from './fakeApi';

vi.mock('next/link', () => ({ default: ({ href, children, ...props }: React.AnchorHTMLAttributes<HTMLAnchorElement> & { href: string }) =>
  createElement('a', { href, ...props }, children) }));
vi.mock('next/image', () => ({ default: ({ preload, ...props }: React.ImgHTMLAttributes<HTMLImageElement> & { preload?: boolean }) =>
  createElement('img', { ...props, 'data-preload': preload ? 'true' : undefined }) }));

Object.defineProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT', { value: true, configurable: true });

const idA = '7d1c3a90-2b8e-4c7f-9e11-0a4b5c6d7e01';
const idB = '7d1c3a90-2b8e-4c7f-9e11-0a4b5c6d7e02';
const idC = '7d1c3a90-2b8e-4c7f-9e11-0a4b5c6d7e03';
const baseUrl = 'https://api.example.test';
const image = { url: '/api/public/product-images/2e7a9c11-5b3d-4f8e-a0c2-9d8e7f6a5b01.png', altText: 'Front of Cetrizol', width: 800, height: 800 };
const stored = (productId: string, quantity: number, seenPrice: string, name: string, saleUnit = 'Strip of 10 tablets'): CartLine =>
  ({ productId, quantity, seenPrice, name, saleUnit });
const cetrizol = (quantity = 1, seenPrice = '27.00') => stored(idA, quantity, seenPrice, 'Cetrizol 10');
const glucosense = (quantity = 1) => stored(idB, quantity, '1150.00', 'Glucosense', 'Box of 50 strips');

type QuoteLines = { productId: string; quantity: number }[];
type Pending = { lines: QuoteLines; respond: (body?: unknown) => void; fail: () => void };

let catalog: Record<string, FakeCartProduct>;
let pricedOn: string;
/** auto: answer at once from `catalog`; held: queue each request until the test answers it; deaf: as held, but abort is ignored. */
let mode: 'auto' | 'held' | 'deaf';
let pending: Pending[];
/** The Delivery Fee route (Ticket 25): answers at once, is held until `feeAnswer` settles, or fails. */
let feeMode: 'auto' | 'held' | 'fail';
let feeAnswer: ReturnType<typeof deferred<Response>>;
let api: ReturnType<typeof apiRoutes>;
let root: Root | undefined;
let container: HTMLElement;

function setCart(lines: CartLine[]) {
  sessionStorage.setItem(cartStorageKey, JSON.stringify({ v: 1, lines }));
  resetCartForTests();
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'Date'] });
  vi.setSystemTime(new Date('2026-12-04T06:00:00Z'));
  sessionStorage.clear();
  resetCartForTests();
  catalog = {
    [idA]: { name: 'Cetrizol 10', saleUnit: 'Strip of 10 tablets', price: '27.00', saving: '3.00', image },
    [idB]: { name: 'Glucosense', saleUnit: 'Box of 50 strips', price: '1150.00' },
    [idC]: { name: 'Napa', saleUnit: 'Strip of 10 tablets', price: '12.00' },
  };
  pricedOn = '2026-12-04';
  mode = 'auto';
  pending = [];
  feeMode = 'auto';
  feeAnswer = deferred<Response>();
  api = apiRoutes({
    '/api/checkout/delivery-fee': () => {
      if (feeMode === 'auto') return Response.json({ deliveryFee: '17.25' });
      if (feeMode === 'fail') return Response.json({ code: 'INTERNAL_ERROR', message: 'x', requestId: 'r' }, { status: 500 });
      return feeAnswer.promise;
    },
    '/api/cart/quote': async (request) => {
      const { lines } = await request.clone().json() as { lines: QuoteLines };
      if (mode === 'auto') return Response.json(cartQuoteBody(lines, catalog, pricedOn));
      const answer = deferred<Response>();
      if (mode === 'held') request.signal.addEventListener('abort', () => answer.reject(new DOMException('aborted', 'AbortError')));
      const snapshot = { ...catalog };
      pending.push({
        lines,
        respond: (body) => answer.resolve(Response.json(body ?? cartQuoteBody(lines, snapshot, pricedOn))),
        fail: () => answer.resolve(Response.json({ code: 'INTERNAL_ERROR', message: 'x', requestId: 'r' }, { status: 500 })),
      });
      return answer.promise;
    },
  });
});

afterEach(async () => {
  if (root) await act(async () => root!.unmount());
  root = undefined;
  document.body.replaceChildren();
  delete (document as unknown as Record<string, unknown>).visibilityState;
  vi.useRealTimers();
  vi.restoreAllMocks();
});

// React 19's createElement typing requires the provider's children as a prop.
// eslint-disable-next-line react/no-children-prop
const view = () => createElement(NextIntlClientProvider, {
  locale: 'en', messages, children: createElement(CartView, { api: { baseUrl, fetch: api.fetch } }),
});

async function render(strict = false) {
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
  await act(async () => root!.render(strict ? createElement(StrictMode, null, view()) : view()));
}

/** Lets promise chains (fetch, body reading, projection) finish without moving the fake clock. */
async function flush() {
  await act(async () => {
    for (let index = 0; index < 5; index += 1) {
      await vi.advanceTimersByTimeAsync(0);
      await new Promise<void>((resolve) => setImmediate(resolve));
    }
  });
}

async function advance(ms: number) {
  await act(async () => { await vi.advanceTimersByTimeAsync(ms); });
  await flush();
}

const quoteCount = () => api.paths().filter((path) => path === '/api/cart/quote').length;
const lastQuoteBody = async () => {
  const requests = api.requests.filter((request) => new URL(request.url).pathname === '/api/cart/quote');
  return JSON.parse(await requests[requests.length - 1].clone().text()) as unknown;
};
const text = () => container.textContent ?? '';
const lines = () => Array.from(container.querySelectorAll('.line-item'));
const lineOf = (name: string) => lines().find((line) =>
  Array.from(line.querySelectorAll('*')).some((element) => element.textContent === name)) as HTMLElement | undefined;
const button = (label: string) => container.querySelector<HTMLButtonElement>(`button[aria-label="${label}"]`);
const buttonWithText = (label: string) => Array.from(container.querySelectorAll('button')).find((item) => item.textContent === label);
const summary = () => container.querySelector('.totals');
const notices = () => Array.from(container.querySelectorAll('.alert-warn'), (notice) => notice.textContent);
const stepperCount = (name: string) => {
  const stepper = lineOf(name)?.querySelector('.stepper');
  return stepper ? Array.from(stepper.childNodes).filter((node) => !(node instanceof HTMLButtonElement))
    .map((node) => node.textContent).join('').trim() : null;
};
const click = async (target: HTMLElement | null | undefined) => {
  if (!target) throw new Error('Expected a control');
  await act(async () => target.click());
};

describe('CartView loading and empty states', () => {
  it('U-F34 the server render shows loading (never empty) and requests nothing; hydration shows the stored lines', async () => {
    setCart([cetrizol()]);
    const html = renderToString(view());
    container = document.createElement('div');
    container.innerHTML = html;
    expect(text()).toContain('Updating prices…');
    expect(text()).not.toContain('Your cart is empty');
    expect(text()).not.toContain('৳');
    expect(quoteCount()).toBe(0);
    document.body.append(container);
    const recoverable = vi.fn();
    const errors = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    root = await act(async () => hydrateRoot(container, view(), { onRecoverableError: recoverable }));
    expect(lineOf('Cetrizol 10')).toBeDefined();
    expect(text()).toContain('Updating prices…');
    expect(text()).not.toContain('Your cart is empty');
    expect(text()).not.toContain('৳');
    expect(recoverable).not.toHaveBeenCalled();
    expect(errors).not.toHaveBeenCalled();
    expect(quoteCount()).toBe(0);
    await advance(300);
    expect(quoteCount()).toBe(1);
    expect(text()).toContain('৳27.00');
  });

  it('U-F35 an empty cart shows the empty state with Start shopping and sends no quote', async () => {
    await render();
    await advance(1000);
    const heading = container.querySelector('h2');
    expect(heading?.textContent).toBe('Your cart is empty');
    expect(heading?.getAttribute('tabindex')).toBe('-1');
    const link = Array.from(container.querySelectorAll('a')).find((item) => item.textContent === 'Start shopping');
    expect(link?.getAttribute('href')).toBe('/');
    expect(container.querySelector('h1')?.textContent).toBe('Cart');
    expect(quoteCount()).toBe(0);
  });
});

describe('CartView prices', () => {
  it('U-F36 shows each line and the summary exactly as quoted (no client arithmetic) with the line image', async () => {
    setCart([cetrizol(2), glucosense(1)]);
    mode = 'held';
    await render();
    await advance(300);
    expect(pending).toHaveLength(1);
    expect(await lastQuoteBody()).toEqual({ lines: [{ productId: idA, quantity: 2 }, { productId: idB, quantity: 1 }] });
    const body = cartQuoteBody(pending[0].lines, catalog, pricedOn);
    body.lines[0].lineTotal = '111.11';
    body.summary.items = '2222.22';
    body.summary.saving = '33.33';
    pending[0].respond(body);
    await flush();
    expect(lineOf('Cetrizol 10')?.textContent).toContain('Strip of 10 tablets · ৳27.00');
    expect(lineOf('Cetrizol 10')?.textContent).toContain('৳111.11');
    expect(lineOf('Glucosense')?.textContent).toContain('Box of 50 strips · ৳1,150.00');
    expect(stepperCount('Cetrizol 10')).toBe('2');
    expect(summary()?.textContent).toMatch(/Items\s*৳2,222\.22/);
    expect(summary()?.textContent).toMatch(/You save\s*৳33\.33/);
    expect(summary()?.getAttribute('aria-busy')).not.toBe('true');
    const img = lineOf('Cetrizol 10')?.querySelector('img');
    expect(img?.getAttribute('src')).toContain('2e7a9c11-5b3d-4f8e-a0c2-9d8e7f6a5b01.png');
    expect(img?.getAttribute('alt')).toBe('Front of Cetrizol');
    // Ticket 25 adds Delivery (the fee read), Total (items + fee, in paisa) and the Checkout link.
    expect(summary()?.textContent).toMatch(/Delivery\s*৳17\.25/);
    expect(summary()?.querySelector('.grand')?.textContent).toMatch(/Total\s*৳2,239\.47/);
    expect(summary()?.querySelector('a[href="/checkout"]')?.textContent).toBe('Checkout');
  });

  it('U-F37 a price change notice stays for the visit, keeps the first "was", saves seenPrice and goes with its line', async () => {
    setCart([cetrizol(1, '27.00'), stored(idC, 1, '12.00', 'Napa')]);
    catalog[idA].price = '36.00';
    await render(true);
    const region = container.querySelector('.cart-notices');
    expect(region?.getAttribute('aria-live'), 'an empty polite region waits for the notices').toBe('polite');
    expect(region?.getAttribute('role')).toBeNull();
    expect(region?.textContent).toBe('');
    await advance(300);
    expect(notices()).toEqual(['Cetrizol 10 is now ৳36.00 (was ৳27.00).']);
    expect(container.querySelector('.cart-notices'), 'the same region receives the notice').toBe(region);
    expect(region?.textContent).toBe('Cetrizol 10 is now ৳36.00 (was ৳27.00).');
    expect(region?.querySelector('[role]'), 'one live region: the notice has no role of its own').toBeNull();
    expect(lineOf('Cetrizol 10')?.querySelector('.line-thumb')?.closest('[aria-hidden="true"]'),
      'the thumbnail is decorative beside the name').not.toBeNull();
    expect(readCart()[0].seenPrice).toBe('36.00');
    expect(JSON.parse(sessionStorage.getItem(cartStorageKey)!).lines[0].seenPrice).toBe('36.00');

    await click(button('Increase quantity of Napa'));
    await advance(300);
    expect(quoteCount()).toBe(2);
    expect(notices()).toEqual(['Cetrizol 10 is now ৳36.00 (was ৳27.00).']);

    catalog[idA].price = '40.00';
    await click(button('Increase quantity of Napa'));
    await advance(300);
    expect(notices()).toEqual(['Cetrizol 10 is now ৳40.00 (was ৳27.00).']);
    expect(readCart()[0].seenPrice).toBe('40.00');

    await click(button('Remove Cetrizol 10'));
    expect(notices()).toEqual([]);
  });

  it('U-F38 acknowledging a price does not request another quote', async () => {
    setCart([cetrizol(1, '20.00')]);
    await render();
    await advance(300);
    expect(notices()).toHaveLength(1);
    await advance(2000);
    expect(quoteCount()).toBe(1);
  });

  it('U-F39 U-F52 an unavailable line keeps its stored name and Sale Unit, says so and offers only Remove', async () => {
    setCart([cetrizol(), stored(idB, 2, '5.00', 'Vanished Syrup', 'Bottle of 100 ml')]);
    delete catalog[idB];
    await render();
    await advance(300);
    const gone = lineOf('Vanished Syrup')!;
    expect(gone.textContent).toContain('Bottle of 100 ml');
    expect(gone.textContent).toContain('This Product is no longer available. Remove it from your cart.');
    expect(gone.textContent).not.toContain('৳');
    expect(Array.from(gone.querySelectorAll('button'), (item) => item.getAttribute('aria-label'))).toEqual(['Remove Vanished Syrup']);
    expect(gone.querySelector('a')).toBeNull();
    const link = lineOf('Cetrizol 10')!.querySelector('a');
    expect(link?.textContent).toBe('Cetrizol 10');
    expect(link?.getAttribute('href')).toBe(`/products/${idA}`);
    expect(summary()?.textContent).toMatch(/Items\s*৳27\.00/);
  });

  it('U-F51 a changed name or Sale Unit at the same price updates the stored values and the line silently', async () => {
    setCart([cetrizol()]);
    catalog[idA] = { ...catalog[idA], name: 'Cetrizol 10 mg', saleUnit: 'Strip of 12 tablets' };
    await render();
    await advance(300);
    expect(lineOf('Cetrizol 10 mg')?.textContent).toContain('Strip of 12 tablets · ৳27.00');
    expect(lineOf('Cetrizol 10')).toBeUndefined();
    expect(notices()).toEqual([]);
    expect(readCart()[0]).toMatchObject({ name: 'Cetrizol 10 mg', saleUnit: 'Strip of 12 tablets', seenPrice: '27.00' });
  });
});

describe('CartView failures and overlapping quotes', () => {
  it('U-F40 a failed quote keeps the lines without any price; Try again requests again', async () => {
    setCart([cetrizol(2), glucosense()]);
    mode = 'held';
    await render();
    await advance(300);
    pending[0].fail();
    await flush();
    const alert = container.querySelector('[role="alert"]');
    expect(alert?.textContent).toContain("We couldn't update prices. Try again.");
    expect(lines()).toHaveLength(2);
    expect(lineOf('Cetrizol 10')?.textContent).toContain('Strip of 10 tablets');
    expect(lineOf('Glucosense')?.textContent).toContain('Box of 50 strips');
    expect(stepperCount('Cetrizol 10')).toBe('2');
    expect(text()).not.toContain('৳');
    const retry = buttonWithText('Try again')!;
    retry.focus();
    await click(retry);
    const heading = container.querySelector('h1');
    expect(heading?.getAttribute('tabindex')).toBe('-1');
    expect(document.activeElement, 'focus stays on the page, not the body').toBe(heading);
    await advance(300);
    expect(pending).toHaveLength(2);
    pending[1].respond();
    await flush();
    expect(container.querySelector('[role="alert"]')).toBeNull();
    expect(lineOf('Cetrizol 10')?.textContent).toContain('৳54.00');
    expect(readCart().map((line) => line.quantity)).toEqual([2, 1]);
  });

  it('U-F53 after a failure, Try again never shows the prices of the quote before it while the new one is pending', async () => {
    setCart([cetrizol(2)]);
    mode = 'held';
    await render();
    await advance(300);
    pending[0].respond();
    await flush();
    expect(lineOf('Cetrizol 10')?.textContent).toContain('৳54.00');
    Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'visible' });
    try {
      await act(async () => { document.dispatchEvent(new Event('visibilitychange')); });
    } finally {
      delete (document as unknown as Record<string, unknown>).visibilityState;
    }
    await advance(300);
    pending[1].fail();
    await flush();
    expect(text()).not.toContain('৳');
    await click(buttonWithText('Try again'));
    expect(text(), 'pending after Try again').not.toContain('৳');
    await advance(300);
    expect(pending).toHaveLength(3);
    expect(text(), 'still pending').not.toContain('৳');
    expect(summary()?.getAttribute('aria-busy')).toBe('true');
    catalog[idA].price = '30.00';
    pending[2].respond(cartQuoteBody([{ productId: idA, quantity: 2 }], catalog, pricedOn));
    await flush();
    expect(lineOf('Cetrizol 10')?.textContent).toContain('৳60.00');
  });

  it('U-F54 a price notice is hidden while prices are hidden (failure, pending Try again, unavailable) and returns with a good quote', async () => {
    setCart([cetrizol(1, '27.00')]);
    catalog[idA].price = '36.00';
    mode = 'held';
    await render();
    await advance(300);
    pending[0].respond();
    await flush();
    expect(notices()).toEqual(['Cetrizol 10 is now ৳36.00 (was ৳27.00).']);
    Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'visible' });
    await act(async () => { document.dispatchEvent(new Event('visibilitychange')); });
    await advance(300);
    pending[1].fail();
    await flush();
    expect(notices()).toEqual([]);
    expect(text()).not.toContain('৳');
    expect(container.querySelector('.cart-notices'), 'the live region stays for the next notice').not.toBeNull();
    await click(buttonWithText('Try again'));
    await advance(300);
    expect(text(), 'pending after Try again').not.toContain('৳');
    pending[2].respond();
    await flush();
    expect(notices(), 'the notice stays for the visit').toEqual(['Cetrizol 10 is now ৳36.00 (was ৳27.00).']);
    delete catalog[idA];
    await act(async () => { document.dispatchEvent(new Event('visibilitychange')); });
    await advance(300);
    pending[3].respond();
    await flush();
    expect(lineOf('Cetrizol 10')?.textContent).toContain('no longer available');
    expect(notices(), 'no price notice beside an unavailable line').toEqual([]);
  });

  it('U-F41 a quote whose lines do not match the request shows the failure state', async () => {
    setCart([cetrizol(2)]);
    mode = 'held';
    await render();
    await advance(300);
    pending[0].respond(cartQuoteBody([{ productId: idA, quantity: 3 }], catalog, pricedOn));
    await flush();
    expect(container.querySelector('[role="alert"]')).not.toBeNull();
    expect(text()).not.toContain('৳');
  });

  it('U-F42 a stale response that arrives after a newer one is ignored', async () => {
    setCart([cetrizol(1)]);
    mode = 'deaf';
    await render();
    await advance(300);
    await click(button('Increase quantity of Cetrizol 10'));
    await advance(300);
    expect(pending).toHaveLength(2);
    pending[1].respond();
    await flush();
    expect(lineOf('Cetrizol 10')?.textContent).toContain('৳54.00');
    const stale = cartQuoteBody(pending[0].lines, { ...catalog, [idA]: { ...catalog[idA], price: '99.00' } }, pricedOn);
    pending[0].respond(stale);
    await flush();
    expect(text()).not.toContain('৳99.00');
    expect(lineOf('Cetrizol 10')?.textContent).toContain('৳54.00');
    expect(notices()).toEqual([]);
    expect(readCart()[0].seenPrice).toBe('27.00');
  });

  it('U-F43 a removed line does not come back from an older response', async () => {
    setCart([cetrizol(), glucosense()]);
    mode = 'deaf';
    await render();
    await advance(300);
    await click(button('Remove Glucosense'));
    expect(lineOf('Glucosense')).toBeUndefined();
    pending[0].respond();
    await flush();
    expect(lineOf('Glucosense')).toBeUndefined();
    expect(lines()).toHaveLength(1);
    await advance(300);
    pending[1].respond();
    await flush();
    expect(lines()).toHaveLength(1);
    expect(summary()?.textContent).toMatch(/Items\s*৳27\.00/);
  });

  it('U-F44 an edit re-quotes once after 300 ms; meanwhile its line total and the summary are hidden', async () => {
    setCart([cetrizol(2), glucosense()]);
    await render();
    await advance(300);
    expect(lineOf('Cetrizol 10')?.textContent).toContain('৳54.00');
    mode = 'held';
    await click(button('Increase quantity of Cetrizol 10'));
    const edited = lineOf('Cetrizol 10')!;
    expect(stepperCount('Cetrizol 10')).toBe('3');
    expect(edited.textContent).toContain('Strip of 10 tablets · ৳27.00');
    expect(edited.textContent).not.toContain('৳54.00');
    expect(edited.textContent).not.toContain('৳81.00');
    expect(lineOf('Glucosense')?.textContent).toContain('৳1,150.00');
    expect(summary()?.getAttribute('aria-busy')).toBe('true');
    expect(summary()?.textContent).toContain('Updating prices…');
    expect(summary()?.textContent).not.toContain('৳');
    await advance(299);
    expect(quoteCount()).toBe(1);
    await advance(1);
    expect(quoteCount()).toBe(2);
    pending[0].respond();
    await flush();
    expect(lineOf('Cetrizol 10')?.textContent).toContain('৳81.00');
    expect(summary()?.getAttribute('aria-busy')).not.toBe('true');
    expect(summary()?.textContent).toMatch(/Items\s*৳1,231\.00/);
  });

  it('U-F45 an aborted request is not shown as an error', async () => {
    setCart([cetrizol()]);
    mode = 'held';
    await render();
    await advance(300);
    await click(button('Increase quantity of Cetrizol 10'));
    await flush();
    expect(container.querySelector('[role="alert"]')).toBeNull();
    await advance(300);
    pending[1].respond();
    await flush();
    expect(container.querySelector('[role="alert"]')).toBeNull();
    expect(lineOf('Cetrizol 10')?.textContent).toContain('৳54.00');
  });

  it('a quantity edited back (1→2→1) waits for its own new quote, never an older settled one', async () => {
    setCart([cetrizol(1)]);
    mode = 'held';
    await render();
    await advance(300);
    pending[0].fail();
    await flush();
    expect(container.querySelector('[role="alert"]')).not.toBeNull();
    await click(button('Increase quantity of Cetrizol 10'));
    await advance(300);
    expect(pending).toHaveLength(2);
    await click(button('Decrease quantity of Cetrizol 10'));
    expect(stepperCount('Cetrizol 10')).toBe('1');
    expect(container.querySelector('[role="alert"]'), 'the old failure is not shown again').toBeNull();
    expect(summary()?.getAttribute('aria-busy')).toBe('true');
    expect(summary()?.textContent).toContain('Updating prices…');
    await advance(300);
    expect(pending).toHaveLength(3);
    pending[2].respond();
    await flush();
    expect(summary()?.getAttribute('aria-busy')).not.toBe('true');
    expect(summary()?.textContent).toMatch(/Items\s*৳27\.00/);

    await click(button('Increase quantity of Cetrizol 10'));
    await advance(300);
    await click(button('Decrease quantity of Cetrizol 10'));
    expect(summary()?.getAttribute('aria-busy'), 'the earlier success is not reused either').toBe('true');
    expect(summary()?.textContent).not.toContain('৳');
    await advance(300);
    pending[pending.length - 1].respond();
    await flush();
    expect(summary()?.getAttribute('aria-busy')).not.toBe('true');
    expect(summary()?.textContent).toMatch(/Items\s*৳27\.00/);
  });
});

describe('CartView controls', () => {
  it('U-F46 Remove is an icon button; focus goes to the next Remove, else the previous one, else the empty heading', async () => {
    setCart([cetrizol(), glucosense(), stored(idC, 1, '12.00', 'Napa')]);
    await render();
    await advance(300);
    expect(text()).not.toMatch(/stock|reserve|hold/i);
    const remove = button('Remove Glucosense')!;
    expect(remove.textContent).toBe('');
    expect(remove.querySelector('svg')).not.toBeNull();
    await click(remove);
    expect(document.activeElement).toBe(button('Remove Napa'));
    await click(button('Remove Napa'));
    expect(document.activeElement).toBe(button('Remove Cetrizol 10'));
    await click(button('Remove Cetrizol 10'));
    const heading = container.querySelector('h2');
    expect(heading?.textContent).toBe('Your cart is empty');
    expect(document.activeElement).toBe(heading);
    expect(readCart()).toEqual([]);
  });

  it('the /cart stepper keeps 1–99: − disabled at 1, + disabled at 99', async () => {
    setCart([cetrizol(1), stored(idC, 99, '12.00', 'Napa')]);
    await render();
    await advance(300);
    expect(button('Decrease quantity of Cetrizol 10')?.disabled).toBe(true);
    expect(button('Increase quantity of Napa')?.disabled).toBe(true);
    await click(button('Decrease quantity of Napa'));
    expect(stepperCount('Napa')).toBe('98');
    expect(readCart()[1].quantity).toBe(98);
  });

  it('a stepper button that disables itself while focused hands focus to the other stepper button', async () => {
    setCart([cetrizol(2), stored(idC, 98, '12.00', 'Napa')]);
    await render();
    await advance(300);
    const decrease = button('Decrease quantity of Cetrizol 10')!;
    decrease.focus();
    await click(decrease);
    expect(decrease.disabled).toBe(true);
    expect(document.activeElement).toBe(button('Increase quantity of Cetrizol 10'));
    const increase = button('Increase quantity of Napa')!;
    increase.focus();
    await click(increase);
    expect(increase.disabled).toBe(true);
    expect(document.activeElement).toBe(button('Decrease quantity of Napa'));
  });
});

describe('CartView freshness (D7, U-F50)', () => {
  const showTab = (state: 'hidden' | 'visible') => act(async () => {
    Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => state });
    document.dispatchEvent(new Event('visibilitychange'));
  });

  it('returning to the tab re-quotes once', async () => {
    setCart([cetrizol()]);
    await render();
    await advance(300);
    catalog[idA].price = '30.00';
    await showTab('hidden');
    await advance(1000);
    expect(quoteCount()).toBe(1);
    await showTab('visible');
    await advance(300);
    expect(quoteCount()).toBe(2);
    expect(notices()).toEqual(['Cetrizol 10 is now ৳30.00 (was ৳27.00).']);
    await advance(1000);
    expect(quoteCount()).toBe(2);
  });

  it('passing Asia/Dhaka midnight after pricedOn re-quotes once', async () => {
    vi.setSystemTime(new Date('2026-12-04T17:59:00Z'));
    setCart([cetrizol()]);
    await render();
    await advance(300);
    expect(quoteCount()).toBe(1);
    pricedOn = '2026-12-05';
    await advance(64_000);
    expect(quoteCount(), 'not before midnight plus the 5 s margin').toBe(1);
    await advance(1_000);
    await advance(300);
    expect(quoteCount()).toBe(2);
    await advance(60 * 60 * 1000);
    expect(quoteCount()).toBe(2);
  });

  it('when the device clock is ahead and pricedOn has not moved, retries each minute up to 10 times', async () => {
    vi.setSystemTime(new Date('2026-12-04T17:59:00Z'));
    setCart([cetrizol()]);
    await render();
    await advance(300);
    await advance(65_000);
    await advance(300);
    expect(quoteCount(), 'the midnight re-quote').toBe(2);
    await advance(60_000);
    await advance(300);
    expect(quoteCount(), 'same pricedOn: one retry a minute later').toBe(3);
    for (let minute = 0; minute < 15; minute += 1) {
      await advance(60_000);
      await advance(300);
    }
    expect(quoteCount(), 'at most 10 retries').toBe(12);
  });

  it('the retry stops once pricedOn moves', async () => {
    vi.setSystemTime(new Date('2026-12-04T17:59:00Z'));
    setCart([cetrizol()]);
    await render();
    await advance(300);
    await advance(65_000);
    await advance(300);
    expect(quoteCount()).toBe(2);
    pricedOn = '2026-12-05';
    await advance(60_000);
    await advance(300);
    expect(quoteCount()).toBe(3);
    await advance(60 * 60 * 1000);
    expect(quoteCount()).toBe(3);
  });

  it('a pricedOn already past midnight (delay ≤ 0) arms no timer and never loops', async () => {
    vi.setSystemTime(new Date('2026-12-04T19:00:00Z'));
    setCart([cetrizol()]);
    await render();
    await advance(300);
    expect(quoteCount()).toBe(1);
    await advance(3 * 60 * 60 * 1000);
    expect(quoteCount()).toBe(1);
  });

  it('no midnight re-quote after the cart empties', async () => {
    vi.setSystemTime(new Date('2026-12-04T17:59:00Z'));
    setCart([cetrizol()]);
    await render();
    await advance(300);
    await click(button('Remove Cetrizol 10'));
    await advance(5 * 60 * 1000);
    expect(quoteCount()).toBe(1);
  });

  it('neither is armed while the cart is empty', async () => {
    vi.setSystemTime(new Date('2026-12-04T17:59:00Z'));
    const listen = vi.spyOn(document, 'addEventListener');
    await render();
    expect(listen.mock.calls.filter(([type]) => type === 'visibilitychange'), 'no tab listener').toEqual([]);
    expect(vi.getTimerCount(), 'no midnight timer').toBe(0);
    await showTab('visible');
    await advance(2 * 60 * 1000);
    expect(quoteCount()).toBe(0);
  });

  it('a device clock 30 days behind the API arms no midnight re-quote', async () => {
    vi.setSystemTime(new Date('2026-11-04T06:00:00Z'));
    setCart([cetrizol()]);
    await render();
    await advance(300);
    expect(quoteCount()).toBe(1);
    expect(vi.getTimerCount(), 'nothing armed for a midnight 30 days away').toBe(0);
    await advance(10 * 60 * 1000);
    expect(quoteCount()).toBe(1);
  });
});

describe('CartView Delivery, Total and Checkout (Ticket 25 U-F13)', () => {
  const grand = () => summary()?.querySelector('.grand') ?? null;
  const checkoutLink = () => container.querySelector('a[href="/checkout"]');

  it('U-F13 shows Delivery = the fee, Total = items + fee and the Checkout link once quote and fee are in', async () => {
    setCart([cetrizol(2)]);
    await render();
    await advance(300);
    expect(summary()?.textContent).toMatch(/Items\s*৳54\.00/);
    expect(summary()?.textContent).toMatch(/Delivery\s*৳17\.25/);
    expect(grand()?.textContent).toMatch(/Total\s*৳71\.25/);
    expect(checkoutLink()?.textContent).toBe('Checkout');
    expect(checkoutLink()?.className).toContain('btn-primary');
    expect(container.querySelector('.cart-prompt'), 'the guest keeps the sign-in prompt').not.toBeNull();
    expect(api.paths().filter((path) => path === '/api/checkout/delivery-fee')).toHaveLength(1);
  });

  it('U-F13 while the fee loads Delivery says so; Total and Checkout wait for it', async () => {
    feeMode = 'held';
    setCart([cetrizol()]);
    await render();
    await advance(300);
    expect(summary()?.textContent).toMatch(/Delivery\s*Updating prices…/);
    expect(grand()).toBeNull();
    expect(checkoutLink()).toBeNull();
    feeAnswer.resolve(Response.json({ deliveryFee: '17.25' }));
    await flush();
    expect(grand()?.textContent).toMatch(/Total\s*৳44\.25/);
    expect(checkoutLink()).not.toBeNull();
  });

  it('U-F13 a failed fee read keeps Delivery with a failure line and no amount, Total or Checkout', async () => {
    feeMode = 'fail';
    setCart([cetrizol()]);
    await render();
    await advance(300);
    expect(summary()?.textContent).toMatch(/Items\s*৳27\.00/);
    expect(summary()?.textContent).toContain('Delivery');
    expect(summary()?.textContent).toContain('Couldn\'t load the delivery fee.');
    expect(summary()?.textContent).not.toContain('৳17.25');
    expect(grand()).toBeNull();
    expect(checkoutLink()).toBeNull();
  });

  it('U-F13 while a quote is pending neither Total nor Checkout shows', async () => {
    setCart([cetrizol()]);
    await render();
    await advance(300);
    expect(checkoutLink()).not.toBeNull();
    mode = 'held';
    await click(button('Increase quantity of Cetrizol 10'));
    await flush();
    expect(summary()?.getAttribute('aria-busy')).toBe('true');
    expect(grand()).toBeNull();
    expect(checkoutLink()).toBeNull();
  });

  it('U-F13 a cart with no available line offers no Checkout; an empty cart reads no fee', async () => {
    delete catalog[idA];
    setCart([cetrizol()]);
    await render();
    await advance(300);
    expect(summary()?.textContent).toMatch(/Delivery\s*৳17\.25/);
    expect(checkoutLink()).toBeNull();
    await click(button('Remove Cetrizol 10'));
    await flush();
    expect(text()).toContain('Your cart is empty');
    expect(api.paths().filter((path) => path === '/api/checkout/delivery-fee')).toHaveLength(1);
  });
});
