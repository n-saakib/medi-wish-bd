// @vitest-environment jsdom

import { act, createElement } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { addToCart, clearCart, resetCartForTests } from '../src/cart/cartStore';
import { SiteHeader } from '../src/shell/SiteHeader';
import { deferred, restoredCustomer } from './fakeApi';
import { createSessionSource, renderWithSession, requiredElement, unmountAll } from './renderWithSession';

vi.mock('next/navigation', () => ({ usePathname: () => '/', useRouter: () => ({ push: vi.fn() }) }));

const shown = { name: 'Cetrizol 10', saleUnit: 'Strip of 10 tablets', price: '27.00' };
const idFor = (index: number) => `00000000-0000-4000-8000-${String(index).padStart(12, '0')}`;
const navLinks = (header: HTMLElement) => Array.from(header.querySelectorAll('nav a'), (link) => link.getAttribute('href'));

beforeEach(() => {
  sessionStorage.clear();
  resetCartForTests();
});
afterEach(unmountAll);

describe('SiteHeader', () => {
  it('links signed-out visitors to sign-in', async () => {
    const header = await renderWithSession(createElement(SiteHeader));
    const link = header.querySelector('nav a[href="/sign-in"]');

    expect(link?.getAttribute('href')).toBe('/sign-in');
    expect(link?.textContent).toBe('Sign in');
    expect(header.querySelector('a.logo')?.getAttribute('href')).toBe('/');
    expect(navLinks(header)).toEqual(['/track', '/sign-in', '/cart']);
    expect(requiredElement(header, 'nav').getAttribute('aria-label')).toBe('Account and cart');
    const track = requiredElement(header, 'nav a[href="/track"]');
    expect(track.textContent).toBe('Track order');
    expect(track.querySelector('svg[aria-hidden="true"]')).not.toBeNull();
    // Keyboard order: the logo, the search form, then the navigation.
    expect(Array.from(header.querySelector('.bar')?.children ?? [], (child) => child.tagName)).toEqual(['A', 'FORM', 'NAV']);
    expect(header.querySelector('form[role="search"] input[role="combobox"]')).not.toBeNull();
  });

  it('shows the signed-in username linking to the account page', async () => {
    const header = await renderWithSession(createElement(SiteHeader), createSessionSource({
      restoreSession: vi.fn().mockResolvedValue(restoredCustomer),
    }));
    const link = header.querySelector('nav a[href="/account"]');

    expect(link?.getAttribute('href')).toBe('/account');
    expect(link?.textContent).toBe('sana');
    expect(navLinks(header)).toEqual(['/track', '/account', '/cart']);
  });

  it('shows no account link until the restore finishes, so it never flashes the wrong one; Track order and cart show', async () => {
    const restore = deferred<null>();
    const header = await renderWithSession(createElement(SiteHeader), createSessionSource({
      restoreSession: vi.fn(() => restore.promise),
    }));

    // Tickets 23 and 30: Track order and the cart link do not depend on the session, so they show while it restores.
    expect(navLinks(header)).toEqual(['/track', '/cart']);
  });

  it('counts cart lines, not Sale Units, on the cart link, with no dot at 0, and follows the store', async () => {
    const header = await renderWithSession(createElement(SiteHeader));
    const link = requiredElement<HTMLAnchorElement>(header, 'a.cart-link');
    expect(link.getAttribute('href')).toBe('/cart');
    expect(link.querySelector('svg')?.getAttribute('aria-hidden')).toBe('true');
    expect(Array.from(link.querySelectorAll('span')).some((span) => span.textContent === 'Cart' && !span.classList.contains('label-text')))
      .toBe(true);
    expect(link.querySelector('.count-dot')).toBeNull();
    expect(link.getAttribute('aria-label')).toBe('Cart, 0 Products');

    await act(async () => { addToCart(idFor(1), 5, shown); });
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
});
