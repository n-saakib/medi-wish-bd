// @vitest-environment jsdom

import { createElement, type ReactElement } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { LanguageSwitch } from '../src/shell/LanguageSwitch';
import { AuthHeader } from '../src/shell/AuthHeader';
import { DeliveryHeader } from '../src/shell/DeliveryHeader';
import { SiteHeader } from '../src/shell/SiteHeader';
import { StaffHeader } from '../src/shell/StaffHeader';
import { restoredCustomer, restoredStaff } from './fakeApi';
import { createSessionSource, renderWithSession, unmountAll } from './renderWithSession';

const refresh = vi.hoisted(() => vi.fn());
vi.mock('next/navigation', () => ({
  usePathname: () => '/',
  useRouter: () => ({ push: vi.fn(), refresh }),
}));

const englishName = 'English';
const banglaName = 'বাংলা';

const headers: Array<[string, () => ReactElement, boolean]> = [
  ['SiteHeader', () => createElement(SiteHeader), false],
  ['StaffHeader', () => createElement(StaffHeader), true],
  ['DeliveryHeader', () => createElement(DeliveryHeader), true],
  ['AuthHeader', () => createElement(AuthHeader), false],
];

function signedIn(staff: boolean) {
  return createSessionSource({ restoreSession: vi.fn().mockResolvedValue(staff ? restoredStaff : restoredCustomer) });
}

/** Every button that holds a language-tagged span: the language switch. */
function switchButtons(container: ParentNode): HTMLButtonElement[] {
  return Array.from(container.querySelectorAll('button')).filter((button) => button.querySelector('span[lang]'));
}

let cookieWrites: string[];
beforeEach(() => {
  cookieWrites = [];
  vi.spyOn(document, 'cookie', 'set').mockImplementation((value) => { cookieWrites.push(value); });
  refresh.mockClear();
});
afterEach(async () => {
  await unmountAll();
  vi.restoreAllMocks();
});

describe.each(headers)('U-F8 the language switch in %s (Ticket 65)', (_name, header, staff) => {
  it(`in en it is one button showing the other language, ${banglaName}, in its own script`, async () => {
    const container = await renderWithSession(header(), signedIn(staff), { locale: 'en' });
    const buttons = switchButtons(container);

    expect(buttons).toHaveLength(1);
    const [button] = buttons;
    expect(button.textContent).toBe(banglaName);
    expect(button.querySelector('span[lang]')?.getAttribute('lang')).toBe('bn');
    expect(button.getAttribute('type')).toBe('button');
    // The visible text is the accessible name: no aria-label, no pressed or current state.
    expect(button.hasAttribute('aria-label')).toBe(false);
    expect(button.hasAttribute('aria-pressed')).toBe(false);
    expect(button.hasAttribute('aria-current')).toBe(false);
    expect(button.hasAttribute('disabled')).toBe(false);
    expect(button.tabIndex).toBeGreaterThanOrEqual(0);
  });
});

describe('U-F8 the switch component and the sign-in header (Ticket 65)', () => {
  it('is a native button, so Enter and Space activate it and the focus order reaches it', async () => {
    const container = await renderWithSession(createElement(LanguageSwitch));
    const [button] = switchButtons(container);

    expect(button.tagName).toBe('BUTTON');
    expect(button.getAttribute('type'), 'a plain button, not a submit').toBe('button');
    button.focus();
    expect(document.activeElement).toBe(button);

    // jsdom does not turn a key press into a click as a browser does, so the case checks the two halves it can: no handler
    // cancels Enter (keydown) or Space (keyup), which would stop the native activation, and the click a browser then
    // dispatches switches the language. The key presses themselves are pressed in the browser (E2E-65-03).
    for (const [type, key] of [['keydown', 'Enter'], ['keyup', ' ']] as const) {
      const press = new KeyboardEvent(type, { key, bubbles: true, cancelable: true });
      button.dispatchEvent(press);
      expect(press.defaultPrevented, `${key} is left to the browser's own activation`).toBe(false);
    }
    expect(cookieWrites).toEqual([]);
    button.click();
    expect(cookieWrites).toHaveLength(1);
  });

  it('writes only NEXT_LOCALE with the contract attributes, refreshes, and keeps the URL and storage alone', async () => {
    const setItem = vi.spyOn(Storage.prototype, 'setItem');
    const container = await renderWithSession(createElement(LanguageSwitch), undefined, { locale: 'en' });
    const url = window.location.href;

    switchButtons(container)[0].click();

    expect(cookieWrites).toHaveLength(1);
    const [name, ...attributes] = cookieWrites[0].split(';').map((part) => part.trim());
    expect(name).toBe('NEXT_LOCALE=bn');
    expect(attributes).toEqual(expect.arrayContaining(['Path=/', 'Max-Age=31536000', 'SameSite=Lax']));
    expect(attributes.some((attribute) => /^httponly$/i.test(attribute))).toBe(false);
    // jsdom serves http://localhost, so the cookie is not Secure.
    expect(attributes.some((attribute) => /^secure$/i.test(attribute))).toBe(false);
    expect(refresh).toHaveBeenCalledTimes(1);
    expect(window.location.href).toBe(url);
    expect(setItem).not.toHaveBeenCalled();
  });

  it('writes en from a Bangla page, where it is one button showing English in its own script', async () => {
    const container = await renderWithSession(createElement(LanguageSwitch), undefined, { locale: 'bn' });
    const buttons = switchButtons(container);

    expect(buttons).toHaveLength(1);
    const [button] = buttons;
    expect(button.textContent).toBe(englishName);
    expect(button.querySelector('span[lang]')?.getAttribute('lang')).toBe('en');
    expect(button.getAttribute('type')).toBe('button');
    // The visible text is the accessible name: no aria-label, no pressed or current state.
    expect(button.hasAttribute('aria-label')).toBe(false);
    expect(button.hasAttribute('aria-pressed')).toBe(false);
    expect(button.hasAttribute('aria-current')).toBe(false);
    expect(button.hasAttribute('disabled')).toBe(false);
    expect(button.tabIndex).toBeGreaterThanOrEqual(0);
    button.click();

    expect(cookieWrites[0].split(';')[0]).toBe('NEXT_LOCALE=en');
    expect(refresh).toHaveBeenCalledTimes(1);
  });

  it('puts the switch and the back link in one group in the sign-in header', async () => {
    const container = await renderWithSession(createElement(AuthHeader));
    const [button] = switchButtons(container);
    const group = button.parentElement;

    expect(group?.querySelector('a[href="/"]:not(.logo)')).not.toBeNull();
    expect(group?.contains(container.querySelector('a.logo'))).toBe(false);
  });
});
