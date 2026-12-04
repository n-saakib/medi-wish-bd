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
    const link = header.querySelector('nav a');

    expect(link?.getAttribute('href')).toBe('/sign-in');
    expect(link?.textContent).toBe('Sign in');
    expect(header.querySelector('a.logo')?.getAttribute('href')).toBe('/');
  });

  it('shows the signed-in username linking to the account page', async () => {
    const header = await renderWithSession(createElement(SiteHeader), createSessionSource({
      restoreSession: vi.fn().mockResolvedValue(restoredCustomer),
    }));
    const link = header.querySelector('nav a');

    expect(link?.getAttribute('href')).toBe('/account');
    expect(link?.textContent).toBe('sana');
  });

  it('shows no account link until the restore finishes, so it never flashes the wrong one; the cart link shows', async () => {
    const restore = deferred<null>();
    const header = await renderWithSession(createElement(SiteHeader), createSessionSource({
      restoreSession: vi.fn(() => restore.promise),
    }));

    // Ticket 23: the cart link does not depend on the session, so it is the only link while the session restores.
    expect(Array.from(header.querySelectorAll('nav a'), (link) => link.getAttribute('href'))).toEqual(['/cart']);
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
