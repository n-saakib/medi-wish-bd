// @vitest-environment jsdom
import { act, createElement } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AddToCartForm } from '../src/cart/AddToCartForm';
import { addToCart, readCart, resetCartForTests } from '../src/cart/cartStore';
import { renderWithSession, requiredElement, setInputValue, unmountAll } from './renderWithSession';

vi.mock('next/link', () => ({ default: ({ href, children, ...props }: React.AnchorHTMLAttributes<HTMLAnchorElement> & { href: string }) =>
  createElement('a', { href, ...props }, children) }));

const product = {
  productId: '7d1c3a90-2b8e-4c7f-9e11-0a4b5c6d7e01', name: 'Glucosense', saleUnit: 'Box of 50 strips', price: '1150.00',
};
const shown = { name: product.name, saleUnit: product.saleUnit, price: product.price };
const idFor = (index: number) => `00000000-0000-4000-8000-${String(index).padStart(12, '0')}`;
const copy = {
  invalid: 'Enter a quantity from 1 to 99.',
  added: 'Added to cart.',
  capped: 'You can add up to 99 of Box of 50 strips.',
  full: 'Your cart can have up to 50 different Products.',
};

beforeEach(() => {
  sessionStorage.clear();
  resetCartForTests();
});
afterEach(unmountAll);

const render = () => renderWithSession(createElement(AddToCartForm, product));
const input = (view: HTMLElement) => requiredElement<HTMLInputElement>(view, 'input');
const addButton = (view: HTMLElement) => Array.from(view.querySelectorAll('button')).find((item) => item.textContent === 'Add to cart')!;
const stepButton = (view: HTMLElement, label: string) => requiredElement<HTMLButtonElement>(view, `button[aria-label="${label}"]`);
const add = async (view: HTMLElement, quantity: string) => {
  setInputValue(view, 'input', quantity);
  await act(async () => addButton(view).click());
};
const hasText = (view: HTMLElement, text: string) =>
  Array.from(view.querySelectorAll('*')).some((element) => element.textContent === text);

describe('AddToCartForm', () => {
  it('has one labelled quantity input starting at 1, the stepper and Add to cart, and no price or View cart yet', async () => {
    const view = await render();
    expect(view.querySelectorAll('input')).toHaveLength(1);
    expect(input(view).value).toBe('1');
    expect(input(view).labels?.[0]?.textContent).toBe('Quantity');
    expect(stepButton(view, 'Decrease quantity of Glucosense').disabled).toBe(true);
    expect(addButton(view).getAttribute('aria-label')).toBeNull();
    expect(view.querySelector('a')).toBeNull();
    expect(view.querySelector('.price, .mrp-label')).toBeNull();
    expect(view.textContent).not.toMatch(/stock|availab|reserve|hold/i);
  });

  it.each(['0', '100', '', '2.5', 'abc'])('U-F30 refuses the quantity "%s" with quantityInvalid and stores nothing', async (value) => {
    const view = await render();
    await add(view, value);
    expect(hasText(view, copy.invalid)).toBe(true);
    expect(input(view).getAttribute('aria-invalid')).toBe('true');
    const described = input(view).getAttribute('aria-describedby');
    expect(described && document.getElementById(described)?.textContent, 'the error describes the field').toBe(copy.invalid);
    expect(readCart()).toEqual([]);
    expect(view.querySelector('a')).toBeNull();
  });

  it('is a form: Add to cart submits it, so Enter in the quantity field adds', async () => {
    const view = await render();
    const form = input(view).form;
    expect(form).not.toBeNull();
    expect(addButton(view).type).toBe('submit');
    expect(addButton(view).form).toBe(form);
    expect(Array.from(form!.querySelectorAll('button[type="submit"]'))).toEqual([addButton(view)]);
    setInputValue(view, 'input', '4');
    // Enter in a text field submits its form through the first submit button (implicit submission).
    await act(async () => form!.requestSubmit());
    expect(readCart()).toEqual([expect.objectContaining({ productId: product.productId, quantity: 4 })]);
    expect(hasText(view, copy.added)).toBe(true);
    expect(input(view).getAttribute('aria-describedby')).toBeNull();
  });

  it('U-F31 adds the chosen quantity with the name, Sale Unit and shown price, then offers View cart', async () => {
    const view = await render();
    await add(view, '3');
    expect(readCart()).toEqual([{ productId: product.productId, quantity: 3, seenPrice: '1150.00', name: 'Glucosense', saleUnit: 'Box of 50 strips' }]);
    expect(hasText(view, copy.added)).toBe(true);
    expect(input(view).getAttribute('aria-invalid')).toBeNull();
    expect(requiredElement<HTMLAnchorElement>(view, 'a').getAttribute('href')).toBe('/cart');
    expect(requiredElement<HTMLAnchorElement>(view, 'a').textContent).toBe('View cart');
  });

  it('U-F31 the stepper changes the input within 1–99', async () => {
    const view = await render();
    await act(async () => stepButton(view, 'Increase quantity of Glucosense').click());
    expect(input(view).value).toBe('2');
    await act(async () => stepButton(view, 'Decrease quantity of Glucosense').click());
    expect(input(view).value).toBe('1');
    setInputValue(view, 'input', '99');
    expect(stepButton(view, 'Increase quantity of Glucosense').disabled).toBe(true);
    expect(stepButton(view, 'Decrease quantity of Glucosense').disabled).toBe(false);
  });

  it.each([
    ['', '1', '1'], ['0', '1', '1'], ['abc', '1', '1'], ['100', '99', '99'], ['150', '99', '99'], ['50', '51', '49'],
  ])('the stepper moves "%s" into 1–99: + gives %s, − gives %s', async (typed, plus, minus) => {
    const view = await render();
    const increase = stepButton(view, 'Increase quantity of Glucosense');
    const decrease = stepButton(view, 'Decrease quantity of Glucosense');
    setInputValue(view, 'input', typed);
    expect(increase.disabled, '+ is disabled only at or above 99').toBe(Number(typed) >= 99);
    if (!increase.disabled) {
      await act(async () => increase.click());
      expect(input(view).value).toBe(plus);
    }
    setInputValue(view, 'input', typed);
    expect(decrease.disabled, '− is disabled only at or below 1').toBe(!(Number(typed) > 1));
    if (!decrease.disabled) {
      await act(async () => decrease.click());
      expect(input(view).value).toBe(minus);
    }
  });

  it('a stepper button that disables itself while focused hands focus to the other one', async () => {
    const view = await render();
    const increase = stepButton(view, 'Increase quantity of Glucosense');
    const decrease = stepButton(view, 'Decrease quantity of Glucosense');
    setInputValue(view, 'input', '98');
    increase.focus();
    await act(async () => increase.click());
    expect(input(view).value).toBe('99');
    expect(increase.disabled).toBe(true);
    expect(document.activeElement).toBe(decrease);
    setInputValue(view, 'input', '2');
    decrease.focus();
    await act(async () => decrease.click());
    expect(input(view).value).toBe('1');
    expect(decrease.disabled).toBe(true);
    expect(document.activeElement).toBe(increase);
  });

  it('U-F32 adding 98 to an existing line of 2 caps it at 99 and says so', async () => {
    addToCart(product.productId, 2, shown);
    const view = await render();
    await add(view, '98');
    expect(readCart()[0].quantity).toBe(99);
    expect(hasText(view, copy.capped)).toBe(true);
    expect(hasText(view, copy.added)).toBe(false);
  });

  it('U-F33 a full cart refuses a new Product with the full message', async () => {
    for (let index = 0; index < 50; index += 1) addToCart(idFor(index), 1, shown);
    const view = await render();
    await add(view, '1');
    expect(hasText(view, copy.full)).toBe(true);
    expect(readCart()).toHaveLength(50);
    expect(readCart().some((line) => line.productId === product.productId)).toBe(false);
  });

  it('announces its messages in a polite live region without a status role', async () => {
    const view = await render();
    await add(view, '0');
    const region = requiredElement(view, '[aria-live="polite"]');
    expect(region.textContent).toBe(copy.invalid);
    expect(view.querySelector('[role="status"], [role="alert"]')).toBeNull();
  });

  it('a second Add to cart with the same outcome puts a new message node in the live region, so it is announced again', async () => {
    const view = await render();
    await add(view, '2');
    const region = requiredElement(view, '[aria-live="polite"]');
    const first = region.firstElementChild;
    expect(region.textContent).toBe(copy.added);
    await add(view, '2');
    expect(region.textContent).toBe(copy.added);
    expect(region.firstElementChild).not.toBe(first);
    expect(readCart()[0].quantity).toBe(4);
  });
});
