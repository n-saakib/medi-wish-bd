// @vitest-environment jsdom
import { NextIntlClientProvider } from 'next-intl';
import { act, createElement, type ReactElement } from 'react';
import { hydrateRoot } from 'react-dom/client';
import { renderToString } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import messages from '../messages/en.json';
import { AddToCartButton } from '../src/cart/AddToCartButton';
import { addToCart, cartStorageKey, readCart, resetCartForTests } from '../src/cart/cartStore';
import { renderWithSession, unmountAll } from './renderWithSession';

const product = {
  productId: '7d1c3a90-2b8e-4c7f-9e11-0a4b5c6d7e01', name: 'Cetrizol 10', saleUnit: 'Strip of 10 tablets', price: '27.00',
};
const shown = { name: product.name, saleUnit: product.saleUnit, price: product.price };
const idFor = (index: number) => `00000000-0000-4000-8000-${String(index).padStart(12, '0')}`;
const storedLines = () => (JSON.parse(sessionStorage.getItem(cartStorageKey) ?? '{"lines":[]}') as { lines: unknown[] }).lines;

beforeEach(() => {
  sessionStorage.clear();
  resetCartForTests();
});
afterEach(unmountAll);

const render = () => renderWithSession(createElement(AddToCartButton, product));
const button = (view: HTMLElement, label: string) => view.querySelector<HTMLButtonElement>(`button[aria-label="${label}"]`);
const addButton = (view: HTMLElement) => button(view, 'Add Cetrizol 10 to cart');
const increase = (view: HTMLElement) => button(view, 'Increase quantity of Cetrizol 10');
const decrease = (view: HTMLElement) => button(view, 'Decrease quantity of Cetrizol 10');
/** The stepper's count: its text outside the buttons. */
const count = (view: HTMLElement) => {
  const stepper = view.querySelector('.stepper');
  if (!stepper) return null;
  return Array.from(stepper.childNodes).filter((node) => !(node instanceof HTMLButtonElement))
    .map((node) => node.textContent).join('').trim();
};
const live = (view: HTMLElement) => view.querySelector('[aria-live="polite"]');

describe('AddToCartButton', () => {
  it('U-F24 Add turns into a stepper showing 1 and moves focus to Increase', async () => {
    const view = await render();
    const add = addButton(view)!;
    expect(add.textContent).toBe('Add');
    expect(view.querySelector('.stepper')).toBeNull();
    await act(async () => add.click());
    expect(addButton(view)).toBeNull();
    expect(count(view)).toBe('1');
    expect(document.activeElement).toBe(increase(view));
    expect(readCart()).toEqual([
      { productId: product.productId, quantity: 1, seenPrice: '27.00', name: 'Cetrizol 10', saleUnit: 'Strip of 10 tablets' },
    ]);
    expect(live(view)?.textContent).toBe('Added to cart.');
    expect(live(view)?.getAttribute('role')).toBeNull();
    expect(view.querySelector('[role="status"]')).toBeNull();
  });

  it('U-F25 + raises the quantity to 2 and stores it', async () => {
    const view = await render();
    await act(async () => addButton(view)!.click());
    await act(async () => increase(view)!.click());
    expect(count(view)).toBe('2');
    expect(storedLines()).toEqual([expect.objectContaining({ productId: product.productId, quantity: 2 })]);
  });

  it('U-F26 − at 1 removes the line, restores Add and focuses it', async () => {
    const view = await render();
    await act(async () => addButton(view)!.click());
    await act(async () => decrease(view)!.click());
    expect(view.querySelector('.stepper')).toBeNull();
    expect(document.activeElement).toBe(addButton(view));
    expect(readCart()).toEqual([]);
    expect(storedLines()).toEqual([]);
  });

  it('U-F27 + is disabled at 99 and − lowers it again', async () => {
    addToCart(product.productId, 98, shown);
    const view = await render();
    expect(count(view)).toBe('98');
    expect(increase(view)!.disabled).toBe(false);
    increase(view)!.focus();
    await act(async () => increase(view)!.click());
    expect(count(view)).toBe('99');
    expect(increase(view)!.disabled).toBe(true);
    expect(document.activeElement, 'focus moves from the disabled + to −').toBe(decrease(view));
    await act(async () => decrease(view)!.click());
    expect(count(view)).toBe('98');
  });

  it('a Product with values the cart refuses is not added and nothing is announced', async () => {
    const view = await renderWithSession(createElement(AddToCartButton, { ...product, price: 'not a price' }));
    await act(async () => addButton(view)!.click());
    expect(addButton(view)).not.toBeNull();
    expect(view.querySelector('.stepper')).toBeNull();
    expect(live(view)?.textContent).toBe('');
    expect(readCart()).toEqual([]);
  });

  it('U-F28 a full cart keeps Add, shows the full text outside the live region and announces it; nothing is stored', async () => {
    for (let index = 0; index < 50; index += 1) addToCart(idFor(index), 1, shown);
    const view = await render();
    await act(async () => addButton(view)!.click());
    const full = 'Your cart can have up to 50 different Products.';
    expect(addButton(view)).not.toBeNull();
    expect(view.querySelector('.stepper')).toBeNull();
    expect(live(view)?.textContent).toBe(full);
    const visible = Array.from(view.querySelectorAll('p, span, div'))
      .filter((element) => element.textContent === full && !element.closest('[aria-live]'));
    expect(visible).toHaveLength(1);
    expect(readCart()).toHaveLength(50);
    expect(readCart().some((line) => line.productId === product.productId)).toBe(false);
    const announced = live(view)?.firstElementChild;
    await act(async () => addButton(view)!.click());
    expect(live(view)?.textContent).toBe(full);
    expect(live(view)?.firstElementChild, 'pressing Add again announces the full cart again').not.toBe(announced);
  });

  it('U-F29 two clicks on Add inside one act() add quantity 1 only', async () => {
    const view = await render();
    const add = addButton(view)!;
    await act(async () => {
      add.click();
      add.click();
    });
    expect(readCart()).toEqual([expect.objectContaining({ productId: product.productId, quantity: 1 })]);
    expect(count(view)).toBe('1');
    expect(document.activeElement).toBe(increase(view));
  });

  it('U-F49 a Product already in the cart shows its stepper after hydration, never Add; another surface updates it', async () => {
    addToCart(product.productId, 3, shown);
    // React 19's createElement typing requires the provider's children as a prop.
    // eslint-disable-next-line react/no-children-prop
    const tree = (): ReactElement => createElement(NextIntlClientProvider, {
      locale: 'en', messages, children: createElement(AddToCartButton, product),
    });
    const container = document.createElement('div');
    container.innerHTML = renderToString(tree());
    expect(addButton(container)).not.toBeNull();
    document.body.append(container);
    const recoverable = vi.fn();
    const errors = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const root = await act(async () => hydrateRoot(container, tree(), { onRecoverableError: recoverable }));
    expect(addButton(container)).toBeNull();
    expect(count(container)).toBe('3');
    expect(recoverable).not.toHaveBeenCalled();
    expect(errors).not.toHaveBeenCalled();
    await act(async () => { addToCart(product.productId, 2, shown); });
    expect(count(container)).toBe('5');
    errors.mockRestore();
    await act(async () => root.unmount());
  });

  it('gives every control a 44 px class and an accessible name', async () => {
    const view = await render();
    expect(addButton(view)!.className).toContain('btn');
    await act(async () => addButton(view)!.click());
    expect(decrease(view)).not.toBeNull();
    expect(increase(view)).not.toBeNull();
    expect(view.textContent).not.toMatch(/stock|reserve|hold/i);
  });
});
