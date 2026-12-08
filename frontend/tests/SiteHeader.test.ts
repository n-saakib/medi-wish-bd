// @vitest-environment jsdom

import { createElement } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { SiteHeader } from '../src/shell/SiteHeader';
import { deferred, restoredCustomer } from './fakeApi';
import { createSessionSource, renderWithSession, unmountAll } from './renderWithSession';

vi.mock('next/navigation', () => ({ usePathname: () => '/', useRouter: () => ({ push: vi.fn() }) }));

afterEach(unmountAll);

describe('SiteHeader', () => {
  it('links signed-out visitors to sign-in', async () => {
    const header = await renderWithSession(createElement(SiteHeader));
    const link = header.querySelector('nav a[href="/sign-in"]');

    expect(link?.getAttribute('href')).toBe('/sign-in');
    expect(link?.textContent).toBe('Sign in');
    expect(header.querySelector('a.logo')?.getAttribute('href')).toBe('/');
  });

  it('shows the signed-in username linking to the account page', async () => {
    const header = await renderWithSession(createElement(SiteHeader), createSessionSource({
      restoreSession: vi.fn().mockResolvedValue(restoredCustomer),
    }));
    const link = header.querySelector('nav a[href="/account"]');

    expect(link?.getAttribute('href')).toBe('/account');
    expect(link?.textContent).toBe('sana');
  });

  it('shows no account link until the restore finishes, so it never flashes the wrong one; Track order and cart show', async () => {
    const restore = deferred<null>();
    const header = await renderWithSession(createElement(SiteHeader), createSessionSource({
      restoreSession: vi.fn(() => restore.promise),
    }));

    // Tickets 23 and 30: Track order and the cart link do not depend on the session, so they show while it restores.
    expect(Array.from(header.querySelectorAll('nav a'), (link) => link.getAttribute('href'))).toEqual(['/track', '/cart']);
  });

  it('links every visitor to /track with Track order before the account link (Ticket 30 U-F4)', async () => {
    for (const restoreSession of [vi.fn().mockResolvedValue(null), vi.fn().mockResolvedValue(restoredCustomer)]) {
      const header = await renderWithSession(createElement(SiteHeader), createSessionSource({ restoreSession }));
      const links = Array.from(header.querySelectorAll('nav a'));
      expect(links.map((link) => link.getAttribute('href'))[0]).toBe('/track');
      expect(links[0].textContent).toBe('Track order');
      expect(links[0].querySelector('svg[aria-hidden="true"]')).not.toBeNull();
      await unmountAll();
    }
  });

  it('renders the search form between the logo and the account link', async () => {
    const header = await renderWithSession(createElement(SiteHeader));
    const bar = header.querySelector('.bar');
    const form = header.querySelector('form[role="search"]');

    expect(form).not.toBeNull();
    expect(Array.from(bar?.children ?? []).map((child) => child.tagName)).toEqual(['A', 'FORM', 'NAV']);
    expect(form?.querySelector('input[role="combobox"]')).not.toBeNull();
  });
});
