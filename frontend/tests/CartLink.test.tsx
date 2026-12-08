// @vitest-environment jsdom
import { act, createElement } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CartLink } from '../src/cart/CartLink';
import { addToCart, clearCart, resetCartForTests } from '../src/cart/cartStore';
import { SiteHeader } from '../src/shell/SiteHeader';
import { deferred } from './fakeApi';
import { createSessionSource, renderWithSession, requiredElement, unmountAll } from './renderWithSession';

vi.mock('next/navigation', () => ({ usePathname: () => '/', useRouter: () => ({ push: vi.fn() }) }));
vi.mock('next/link', () => ({ default: ({ href, children, ...props }: React.AnchorHTMLAttributes<HTMLAnchorElement> & { href: string }) =>
  createElement('a', { href, ...props }, children) }));

const shown = { name: 'Cetrizol 10', saleUnit: 'Strip of 10 tablets', price: '27.00' };
const idFor = (index: number) => `00000000-0000-4000-8000-${String(index).padStart(12, '0')}`;

beforeEach(() => {
  sessionStorage.clear();
  resetCartForTests();
});
afterEach(unmountAll);

describe('CartLink (U-F47)', () => {
  it('links to /cart with the cart icon and a visible Cart text, and hides the count dot at 0', async () => {
    const view = await renderWithSession(createElement(CartLink));
    const link = requiredElement<HTMLAnchorElement>(view, 'a');
    expect(link.getAttribute('href')).toBe('/cart');
    expect(link.querySelector('svg')?.getAttribute('aria-hidden')).toBe('true');
    expect(Array.from(link.querySelectorAll('span')).some((span) => span.textContent === 'Cart' && !span.classList.contains('label-text')))
      .toBe(true);
    expect(link.querySelector('.count-dot')).toBeNull();
    expect(link.getAttribute('aria-label')).toBe('Cart, 0 Products');
  });

  it('counts lines, not Sale Units, with a plural label, and follows the store', async () => {
    addToCart(idFor(1), 5, shown);
    const view = await renderWithSession(createElement(CartLink));
    const link = requiredElement<HTMLAnchorElement>(view, 'a');
    expect(link.querySelector('.count-dot')?.textContent).toBe('1');
    // The dot is anchored to the icon (globals.css), so it never covers the "Cart" text.
    expect(link.querySelector('.count-dot')?.parentElement?.className).toBe('cart-icon');
    expect(link.querySelector('.cart-icon > svg')).not.toBeNull();
    expect(link.getAttribute('aria-label')).toBe('Cart, 1 Product');
    await act(async () => { addToCart(idFor(2), 1, shown); addToCart(idFor(3), 1, shown); });
    expect(link.querySelector('.count-dot')?.textContent).toBe('3');
    expect(link.getAttribute('aria-label')).toBe('Cart, 3 Products');
    await act(async () => clearCart());
    expect(link.querySelector('.count-dot')).toBeNull();
  });

  it('is in the header while the session restores, after the account link once it is known', async () => {
    const restore = deferred<null>();
    const header = await renderWithSession(createElement(SiteHeader), createSessionSource({
      restoreSession: vi.fn(() => restore.promise),
    }));
    expect(Array.from(header.querySelectorAll('nav a'), (link) => link.getAttribute('href'))).toEqual(['/track', '/cart']);
    await act(async () => restore.resolve(null));
    expect(Array.from(header.querySelectorAll('nav a'), (link) => link.getAttribute('href'))).toEqual(['/track', '/sign-in', '/cart']);
    expect(requiredElement(header, 'nav').getAttribute('aria-label')).toBe('Account and cart');
  });
});
