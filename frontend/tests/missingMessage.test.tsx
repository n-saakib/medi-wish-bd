// @vitest-environment jsdom
import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { IntlErrorCode, NextIntlClientProvider, useTranslations, type IntlError } from 'next-intl';
import { afterEach, describe, expect, it } from 'vitest';
import english from '../messages/en.json';

/*
 * Ticket 65 U-F5: a Bangla catalog that lacks a key a component uses never shows the English value. next-intl reports
 * `MISSING_MESSAGE` through `onError` and renders the key path; the parity test (U-F3) is what keeps this from happening
 * in production. The component and the catalogs here are in-test stand-ins, so this case does not need `bn.json`.
 */

Object.defineProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT', { value: true, configurable: true });

function Header() {
  const t = useTranslations('header');
  return createElement('p', null, `${t('brand')} | ${t('signIn')}`);
}

const mounted: HTMLElement[] = [];
afterEach(() => {
  for (const node of mounted.splice(0)) node.remove();
});

async function mount(messages: Record<string, unknown>, errors: IntlError[]): Promise<string> {
  const container = document.createElement('div');
  document.body.append(container);
  mounted.push(container);
  await act(async () => {
    // React 19's createElement typing requires the provider's children as a prop.
    /* eslint-disable react/no-children-prop */
    createRoot(container).render(createElement(NextIntlClientProvider, {
      locale: 'bn', messages, onError: (error: IntlError) => { errors.push(error); }, children: createElement(Header),
    }));
    /* eslint-enable react/no-children-prop */
  });
  return container.textContent ?? '';
}

describe('U-F5 missing key at runtime', () => {
  it('shows no English and reports MISSING_MESSAGE when the Bangla catalog lacks a key', async () => {
    const errors: IntlError[] = [];
    // The Bangla stand-in has `brand` but not `signIn`; the English value of `signIn` must not appear.
    const text = await mount({ header: { brand: 'বাংলা-ব্র্যান্ড' } }, errors);
    expect(english.header.signIn).toBe('Sign in');
    expect(text).toContain('বাংলা-ব্র্যান্ড');
    expect(text).not.toContain(english.header.signIn);
    expect(errors.map((error) => error.code)).toContain(IntlErrorCode.MISSING_MESSAGE);
    expect(errors.every((error) => error.code === IntlErrorCode.MISSING_MESSAGE)).toBe(true);
  });

  it('reports nothing when the key exists', async () => {
    const errors: IntlError[] = [];
    const text = await mount({ header: { brand: 'ক', signIn: 'খ' } }, errors);
    expect(text).toBe('ক | খ');
    expect(errors).toEqual([]);
  });
});
