// @vitest-environment jsdom
import { act, createElement } from 'react';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { AddToCartForm } from '../src/cart/AddToCartForm';
import { readCart, resetCartForTests } from '../src/cart/cartStore';
import { RegistrationForm } from '../src/auth/RegistrationForm';
import { profileFilter } from '../src/lib/adminProfiles';
import { TrackOrder } from '../src/orders/GuestTracking';
import { HeaderSearch } from '../src/storefront/HeaderSearch';
import { ProductList } from '../src/catalog/ProductList';
import { GuestOrderList } from '../src/staffOrders/GuestOrderList';
import { StaffOrderDetail } from '../src/staffOrders/StaffOrderDetail';
import { apiRoutes, restoredStaff, staffOrderBody } from './fakeApi';
import { createSessionSource, renderWithSession, requiredElement, settle, unmountAll } from './renderWithSession';

/*
 * Ticket 65 U-F13 (plan 4.4): typed numeric fields show and send Latin digits when Bengali digits are typed, an open IME
 * composition is never interrupted, and passwords, usernames, emails and search text are never altered.
 * The field list of plan 4.4 is a table (`normalising`) that every mountable field runs through: Bengali typing shows the Latin
 * value, an open composition is not interrupted, blur ends it in Latin, and a digit typed mid-field keeps the caret.
 * Not mounted here (the heavier forms; E2E-65-08 proves them in the browser): the checkout, address and profile mobiles, the
 * Product price, Discount value and refund amount.
 */

const router = vi.hoisted(() => ({ push: vi.fn(), replace: vi.fn() }));
const params = vi.hoisted(() => ({ orderId: '' }));
vi.mock('next/navigation', () => ({
  useRouter: () => router, usePathname: () => '/', useParams: () => params,
}));
vi.mock('next/link', () => ({ default: ({ href, children, ...props }: React.AnchorHTMLAttributes<HTMLAnchorElement> & { href: string }) =>
  createElement('a', { href, ...props }, children) }));
vi.mock(import('../src/lib/session'), async (importOriginal) => ({
  ...await importOriginal(), csrfToken: vi.fn().mockResolvedValue('csrf'),
}));
const search = vi.hoisted(() => ({ searchProducts: vi.fn() }));
vi.mock('../src/lib/productSearch', async (importOriginal) => ({
  ...await importOriginal<typeof import('../src/lib/productSearch')>(),
  searchProducts: search.searchProducts,
}));

beforeAll(() => {
  // jsdom has no modal dialogs; these keep `open` in step as the browser does.
  Object.defineProperty(HTMLDialogElement.prototype, 'showModal', { configurable: true, value(this: HTMLDialogElement) { this.setAttribute('open', ''); } });
  Object.defineProperty(HTMLDialogElement.prototype, 'close', { configurable: true, value(this: HTMLDialogElement) {
    if (!this.open) return;
    this.removeAttribute('open');
    this.dispatchEvent(new Event('close'));
  } });
});
beforeEach(() => {
  sessionStorage.clear();
  resetCartForTests();
  search.searchProducts.mockResolvedValue({ items: [], page: 0, size: 24, totalItems: 0 });
});
afterEach(async () => {
  await unmountAll();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

const bengaliMobile = '০১৭১২৩৪৫৬৭৮';
const latinMobile = '01712345678';

function valueSetter(target: HTMLInputElement | HTMLTextAreaElement) {
  const prototype = target instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
  return Object.getOwnPropertyDescriptor(prototype, 'value')!.set!;
}

/** Types `value` in one change, outside any composition. */
async function type(target: HTMLInputElement | HTMLTextAreaElement, value: string) {
  await act(async () => {
    valueSetter(target).call(target, value);
    target.dispatchEvent(new Event('input', { bubbles: true }));
  });
}

/** An IME composition: start, input events flagged `isComposing` for each step, then end with `final` in the field. */
async function compose(target: HTMLInputElement, steps: string[], final: string = steps[steps.length - 1]) {
  await act(async () => { target.dispatchEvent(new CompositionEvent('compositionstart', { bubbles: true })); });
  for (const step of steps) {
    await act(async () => {
      valueSetter(target).call(target, step);
      target.dispatchEvent(new InputEvent('input', { bubbles: true, isComposing: true }));
    });
    // Nothing is replaced mid-composition: the field holds what the IME produced.
    expect(target.value).toBe(step);
  }
  await act(async () => {
    valueSetter(target).call(target, final);
    target.dispatchEvent(new CompositionEvent('compositionend', { bubbles: true, data: final }));
  });
}

const blur = (target: HTMLElement) => act(async () => {
  target.dispatchEvent(new FocusEvent('focusout', { bubbles: true }));
  target.dispatchEvent(new FocusEvent('blur'));
});

function labelled(view: HTMLElement, label: string): HTMLInputElement & HTMLTextAreaElement {
  const named = [...view.querySelectorAll('label')].find((item) => item.textContent === label);
  return requiredElement(view, `#${named?.htmlFor}`);
}

const base = { ...staffOrderBody(9), guestAccess: null };
const delivered = {
  ...base, version: 6, status: 'DELIVERED',
  history: [...base.history,
    { status: 'OUT_FOR_DELIVERY', at: '2026-12-09T05:30:00Z', actor: 'rider.one', note: null, byCustomer: false },
    { status: 'DELIVERED', at: '2026-12-09T09:12:40.123456Z', actor: 'rider.one', note: null, byCustomer: false }],
  deliveryPerson: { username: 'rider.one', eligible: true },
  assignments: [{ deliveryPerson: 'rider.one', at: '2026-12-09T05:00:00Z', actor: 'mod.one' }],
};

/** The cash collection dialog, opened on a delivered Order. */
async function openRecord() {
  params.orderId = base.id;
  const source = createSessionSource({
    restoreSession: vi.fn().mockResolvedValue(restoredStaff),
    authenticatedFetch: async (path, _init, read) => read(path.endsWith('/customer-messages')
      ? Response.json({ items: [], totalItems: 0 }) : Response.json(delivered)),
  });
  const view = await renderWithSession(createElement(StaffOrderDetail), source);
  await settle();
  const open = [...view.querySelectorAll('button')].find((item) => item.textContent === 'Record cash collected')!;
  await act(async () => { open.click(); });
  await settle();
  return requiredElement<HTMLDialogElement>(view, 'dialog[open]');
}

const bengaliOf = (text: string) => text.replace(/[0-9]/g, (digit) => String.fromCharCode(0x09e6 + Number(digit)));

/** An input typed with the caret at `caret`, as a Bangla keyboard types a digit into the middle of a field. */
async function typeAt(target: HTMLInputElement, value: string, caret: number) {
  await act(async () => {
    valueSetter(target).call(target, value);
    target.setSelectionRange(caret, caret);
    target.dispatchEvent(new Event('input', { bubbles: true }));
  });
}

async function openGuestOrderField(label: string): Promise<HTMLInputElement> {
  const source = createSessionSource({
    restoreSession: vi.fn().mockResolvedValue(restoredStaff),
    authenticatedFetch: async (_path, _init, read) => read(Response.json({ items: [], page: 0, size: 20, totalItems: 0 })),
  });
  const view = await renderWithSession(createElement(GuestOrderList), source);
  await settle();
  return labelled(view, label);
}

async function openReviseQuantity(): Promise<HTMLInputElement> {
  params.orderId = base.id;
  const source = createSessionSource({
    restoreSession: vi.fn().mockResolvedValue(restoredStaff),
    authenticatedFetch: async (path, _init, read) => read(path.endsWith('/customer-messages')
      ? Response.json({ items: [], totalItems: 0 }) : Response.json(base)),
  });
  const view = await renderWithSession(createElement(StaffOrderDetail), source);
  await settle();
  const open = [...requiredElement(view, '.page-head').querySelectorAll('button')].find((item) => item.textContent === 'Reduce or remove')!;
  await act(async () => { open.click(); });
  await settle();
  return requiredElement<HTMLInputElement>(requiredElement(view, 'dialog[open]'), 'input[aria-label="New quantity for Napa Extra 500"]');
}

/**
 * Every client field of plan 4.4 that can be mounted cheaply: `open` mounts the screen and returns the field, `latin` is
 * what it must hold after the Bengali-digit form is typed. The same four behaviours are asserted for each row.
 */
const normalising: { name: string; open: () => Promise<HTMLInputElement>; latin: string }[] = [
  { name: 'registration mobile', latin: latinMobile,
    open: async () => requiredElement(await renderWithSession(createElement(RegistrationForm)), '#register-mobile') },
  { name: 'add-to-cart quantity', latin: '12',
    open: async () => requiredElement(await renderWithSession(createElement(AddToCartForm, { productId: '7d1c3a90-2b8e-4c7f-9e11-0a4b5c6d7e01',
      name: 'Glucosense', saleUnit: 'Box of 50 strips', price: '1150.00' })), 'input') },
  { name: 'guest Tracking Number', latin: 'MW-7K3Q-92XD',
    open: async () => labelled(await renderWithSession(createElement(TrackOrder)), 'Tracking Number') },
  { name: 'staff guest-order checkout mobile', latin: latinMobile, open: () => openGuestOrderField('Checkout mobile') },
  { name: 'staff guest-order Tracking Number', latin: 'MW-TEST-0001', open: () => openGuestOrderField('Tracking Number') },
  { name: 'Order revision quantity', latin: '1', open: openReviseQuantity },
  { name: 'cash collection amount', latin: '1040.50', open: async () => labelled(await openRecord(), 'Cash received (৳)') },
];

describe.each(normalising)('U-F13 table: $name', ({ open, latin }) => {
  const bengali = bengaliOf(latin);

  it('shows the Latin value after the Bengali-digit typing, the same as the Latin typing', async () => {
    const field = await open();
    await type(field, latin);
    const typedLatin = field.value;
    await type(field, '');
    await type(field, bengali);
    expect(field.value).toBe(typedLatin);
    expect(field.value).toBe(latin);
  });

  it('does not touch the text during a composition and ends Latin on compositionend', async () => {
    const field = await open();
    await compose(field, [bengali.slice(0, 1), bengali], bengali);
    expect(field.value).toBe(latin);
  });

  it('ends Latin on blur when the browser never sends compositionend', async () => {
    const field = await open();
    await act(async () => {
      field.dispatchEvent(new CompositionEvent('compositionstart', { bubbles: true }));
      valueSetter(field).call(field, bengali);
      field.dispatchEvent(new InputEvent('input', { bubbles: true, isComposing: true }));
    });
    expect(field.value).toBe(bengali);
    await blur(field);
    expect(field.value).toBe(latin);
  });

  it('keeps the caret where it was when a Bengali digit is typed in the middle of a filled field', async () => {
    const field = await open();
    const digits = [...latin].flatMap((char, index) => (/[0-9]/.test(char) ? [index] : []));
    const at = digits.at(-2) ?? digits[0];
    const mixed = latin.slice(0, at) + bengaliOf(latin[at]) + latin.slice(at + 1);
    await typeAt(field, mixed, at + 1);
    expect(field.value).toBe(latin);
    expect([field.selectionStart, field.selectionEnd]).toEqual([at + 1, at + 1]);
  });

  it('keeps the caret and the composed text when a composition is open in the middle of a filled field', async () => {
    const field = await open();
    const digits = [...latin].flatMap((char, index) => (/[0-9]/.test(char) ? [index] : []));
    const at = digits.at(-2) ?? digits[0];
    const mixed = latin.slice(0, at) + bengaliOf(latin[at]) + latin.slice(at + 1);
    await act(async () => {
      field.dispatchEvent(new CompositionEvent('compositionstart', { bubbles: true }));
      valueSetter(field).call(field, mixed);
      field.setSelectionRange(at + 1, at + 1);
      field.dispatchEvent(new InputEvent('input', { bubbles: true, isComposing: true }));
    });
    expect(field.value, 'the IME text is left alone while the composition is open').toBe(mixed);
    expect(field.selectionStart).toBe(at + 1);
    await act(async () => { field.dispatchEvent(new CompositionEvent('compositionend', { bubbles: true, data: bengaliOf(latin[at]) })); });
    expect(field.value).toBe(latin);
    expect(field.selectionStart, 'the caret survives the end of the composition').toBe(at + 1);
  });
});

describe('U-F13 the staff guest-order filters send the Latin values', () => {
  it('submits the same body for the Bengali-digit mobile and Tracking Number as for the Latin ones', async () => {
    const bodies: { mobile?: string; trackingNumber?: string }[] = [];
    const source = createSessionSource({
      restoreSession: vi.fn().mockResolvedValue(restoredStaff),
      authenticatedFetch: async (_path, init, read) => {
        bodies.push(JSON.parse(String(init.body)) as (typeof bodies)[number]);
        return read(Response.json({ items: [], page: 0, size: 20, totalItems: 0 }));
      },
    });
    const view = await renderWithSession(createElement(GuestOrderList), source);
    await settle();
    const submit = async () => {
      await act(async () => requiredElement<HTMLButtonElement>(view, 'button[type="submit"]').click());
      await settle();
    };
    await type(labelled(view, 'Checkout mobile'), latinMobile);
    await type(labelled(view, 'Tracking Number'), 'MW-TEST-0001');
    await submit();
    const control = bodies.at(-1);
    await type(labelled(view, 'Checkout mobile'), bengaliMobile);
    await type(labelled(view, 'Tracking Number'), 'MW-TEST-০০০১');
    await submit();

    expect(control).toMatchObject({ mobile: expect.any(String), trackingNumber: 'MW-TEST-0001' });
    expect(bodies.at(-1)).toEqual(control);
    expect(view.querySelector('.field-error')).toBeNull();
  });
});

describe('U-F13 mobile in the registration form', () => {
  function stubRegistration() {
    const fetch = vi.fn<typeof globalThis.fetch>(async () => new Response(null, { status: 201 }));
    vi.stubGlobal('fetch', fetch);
    return fetch;
  }

  it('shows the Latin mobile after a Bengali-digit typing, with no field error, and sends it Latin', async () => {
    const fetch = stubRegistration();
    const form = await renderWithSession(createElement(RegistrationForm));
    await type(requiredElement(form, '#register-username'), 'sana');
    await type(requiredElement(form, '#register-mobile'), bengaliMobile);
    await type(requiredElement(form, '#register-password'), 'synthetic-password');

    expect(requiredElement<HTMLInputElement>(form, '#register-mobile').value).toBe(latinMobile);
    await act(async () => { requiredElement<HTMLFormElement>(form, 'form').dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })); });
    await settle();

    expect(form.querySelector('.field-error')).toBeNull();
    expect(JSON.parse(String(fetch.mock.calls[0]?.[1]?.body))).toMatchObject({ username: 'sana', mobile: latinMobile });
  });

  it('behaves exactly like the Latin typing: the same state for the same digits', async () => {
    const form = await renderWithSession(createElement(RegistrationForm));
    const mobile = requiredElement<HTMLInputElement>(form, '#register-mobile');
    await type(mobile, latinMobile);
    const latin = mobile.value;
    await type(mobile, '');
    await type(mobile, bengaliMobile);
    expect(mobile.value).toBe(latin);
  });

  it('keeps a 10-digit Bengali mobile Latin and refuses it as short, like its Latin counterpart', async () => {
    const form = await renderWithSession(createElement(RegistrationForm));
    await type(requiredElement(form, '#register-username'), 'sana');
    await type(requiredElement(form, '#register-mobile'), '০১৭১২৩৪৫৬৭');
    await type(requiredElement(form, '#register-password'), 'synthetic-password');
    expect(requiredElement<HTMLInputElement>(form, '#register-mobile').value).toBe('0171234567');
    await act(async () => { requiredElement<HTMLFormElement>(form, 'form').dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })); });
    expect(requiredElement(form, '#register-mobile-error').textContent).toBeTruthy();
  });

  it('does not interrupt a composition and ends Latin on compositionend', async () => {
    const form = await renderWithSession(createElement(RegistrationForm));
    const mobile = requiredElement<HTMLInputElement>(form, '#register-mobile');
    await compose(mobile, ['০', '০১', '০১৭'], '০১৭');
    expect(mobile.value).toBe('017');
  });

  it('ends Latin on blur when a browser skips compositionend', async () => {
    const form = await renderWithSession(createElement(RegistrationForm));
    const mobile = requiredElement<HTMLInputElement>(form, '#register-mobile');
    await act(async () => {
      mobile.dispatchEvent(new CompositionEvent('compositionstart', { bubbles: true }));
      valueSetter(mobile).call(mobile, '০১৭');
      mobile.dispatchEvent(new InputEvent('input', { bubbles: true, isComposing: true }));
    });
    expect(mobile.value).toBe('০১৭');
    await blur(mobile);
    expect(mobile.value).toBe('017');
  });

  it('keeps a field error on blur and compositionend while the value is unchanged, and clears it when the value changes', async () => {
    const form = await renderWithSession(createElement(RegistrationForm));
    const mobile = requiredElement<HTMLInputElement>(form, '#register-mobile');
    await type(requiredElement(form, '#register-username'), 'sana');
    await type(mobile, '0171234567');
    await type(requiredElement(form, '#register-password'), 'synthetic-password');
    await act(async () => { requiredElement<HTMLFormElement>(form, 'form').dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })); });
    expect(requiredElement(form, '#register-mobile-error').textContent).toBeTruthy();
    expect(mobile.getAttribute('aria-invalid')).toBe('true');

    await blur(mobile);
    await act(async () => { mobile.dispatchEvent(new CompositionEvent('compositionend', { bubbles: true, data: '' })); });
    expect(form.querySelector('#register-mobile-error'), 'blur and compositionend with the same value keep the error').not.toBeNull();
    expect(mobile.getAttribute('aria-invalid')).toBe('true');

    await type(mobile, '01712345678');
    expect(form.querySelector('#register-mobile-error'), 'an edit clears it').toBeNull();
  });

  it('still maps and clears the error when a Bengali value ends on blur', async () => {
    const form = await renderWithSession(createElement(RegistrationForm));
    const mobile = requiredElement<HTMLInputElement>(form, '#register-mobile');
    await type(requiredElement(form, '#register-username'), 'sana');
    await type(mobile, '0171234567');
    await type(requiredElement(form, '#register-password'), 'synthetic-password');
    await act(async () => { requiredElement<HTMLFormElement>(form, 'form').dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })); });
    expect(form.querySelector('#register-mobile-error')).not.toBeNull();
    await act(async () => {
      mobile.dispatchEvent(new CompositionEvent('compositionstart', { bubbles: true }));
      valueSetter(mobile).call(mobile, '০১৭১২৩৪৫৬৭৮');
      mobile.dispatchEvent(new InputEvent('input', { bubbles: true, isComposing: true }));
    });
    await blur(mobile);
    expect(mobile.value).toBe(latinMobile);
    expect(form.querySelector('#register-mobile-error')).toBeNull();
  });

  it('never alters the password, the username or the email, and sends the password as typed', async () => {
    const fetch = stubRegistration();
    const form = await renderWithSession(createElement(RegistrationForm));
    const password = requiredElement<HTMLInputElement>(form, '#register-password');
    await type(requiredElement(form, '#register-username'), 'সানা১২');
    await type(requiredElement(form, '#register-email'), 'sana১২@example.test');
    await type(password, '১২৩৪৫৬');
    await compose(password, ['১২', '১২৩৪৫৬']);
    await blur(password);

    expect(password.value).toBe('১২৩৪৫৬');
    expect(requiredElement<HTMLInputElement>(form, '#register-username').value).toBe('সানা১২');
    expect(requiredElement<HTMLInputElement>(form, '#register-email').value).toBe('sana১২@example.test');

    await type(requiredElement(form, '#register-username'), 'sana');
    await type(requiredElement(form, '#register-email'), '');
    await type(requiredElement(form, '#register-mobile'), bengaliMobile);
    await act(async () => { requiredElement<HTMLFormElement>(form, 'form').dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })); });
    await settle();
    expect(JSON.parse(String(fetch.mock.calls[0]?.[1]?.body))).toMatchObject({ mobile: latinMobile, password: '১২৩৪৫৬' });
  });
});

describe('U-F13 quantity in the add-to-cart form', () => {
  const product = { productId: '7d1c3a90-2b8e-4c7f-9e11-0a4b5c6d7e01', name: 'Glucosense', saleUnit: 'Box of 50 strips', price: '1150.00' };

  it('shows a Latin quantity after a Bengali-digit typing and adds that quantity', async () => {
    const view = await renderWithSession(createElement(AddToCartForm, product));
    const quantity = requiredElement<HTMLInputElement>(view, 'input');
    await type(quantity, '২');
    expect(quantity.value).toBe('2');
    await act(async () => [...view.querySelectorAll('button')].find((item) => item.textContent === 'Add to cart')!.click());
    expect(readCart()).toEqual([expect.objectContaining({ productId: product.productId, quantity: 2 })]);
  });

  it('keeps the composition and ends Latin', async () => {
    const view = await renderWithSession(createElement(AddToCartForm, product));
    const quantity = requiredElement<HTMLInputElement>(view, 'input');
    await compose(quantity, ['১', '১২'], '১২');
    expect(quantity.value).toBe('12');
  });
});

describe('U-F13 the guest Tracking Number and password', () => {
  const trackingNumber = 'MW-7K3Q-92XD';
  const password = 'H4F7-PQ2M-X9QZ';

  it('maps Bengali digits in the Tracking Number, leaves the password alone, and sends the Latin Tracking Number', async () => {
    const api = apiRoutes({ '/api/guest-orders/lookup': () => new Response(null, { status: 204 }) });
    vi.stubGlobal('fetch', api.fetch);
    const view = await renderWithSession(createElement(TrackOrder));
    const tracking = labelled(view, 'Tracking Number');
    const guestPassword = labelled(view, 'Password');
    const bengaliPassword = 'H4F7-PQ2M-X৯QZ';

    await type(tracking, 'MW-7K3Q-৯২XD');
    await type(guestPassword, bengaliPassword);
    expect(tracking.value).toBe(trackingNumber);
    expect(guestPassword.value).toBe(bengaliPassword);
    await blur(guestPassword);
    expect(guestPassword.value).toBe(bengaliPassword);

    await type(guestPassword, password);
    await act(async () => requiredElement<HTMLButtonElement>(view, 'button[type="submit"]').click());
    await settle();
    const lookup = api.requests.find((request) => request.url.endsWith('/api/guest-orders/lookup'));
    expect(await lookup?.json()).toEqual({ trackingNumber, password });
  });

  it('still refuses another non-ASCII character in the Tracking Number (only U+09E6..U+09EF map)', async () => {
    const api = apiRoutes({});
    vi.stubGlobal('fetch', api.fetch);
    const view = await renderWithSession(createElement(TrackOrder));
    await type(labelled(view, 'Tracking Number'), 'MW-7K3Q-9ſXD');
    await type(labelled(view, 'Password'), password);
    await act(async () => requiredElement<HTMLButtonElement>(view, 'button[type="submit"]').click());
    expect(requiredElement(view, '#track-trackingNumber-error').textContent).toBeTruthy();
    expect(api.requests.some((request) => request.url.endsWith('/lookup'))).toBe(false);
  });

  it('ends a Tracking Number composition in Latin', async () => {
    const view = await renderWithSession(createElement(TrackOrder));
    const tracking = labelled(view, 'Tracking Number');
    await compose(tracking, ['MW-7K3Q-', 'MW-7K3Q-৯', 'MW-7K3Q-৯২XD']);
    expect(tracking.value).toBe(trackingNumber);
  });
});

describe('U-F13 the money amount of the cash collection dialog', () => {
  it('shows the amount Latin after a Bengali-digit typing', async () => {
    const dialog = await openRecord();
    const amount = labelled(dialog, 'Cash received (৳)');
    await type(amount, '১০৪০.৫০');
    expect(amount.value).toBe('1040.50');
  });

  it('keeps a composition and ends Latin', async () => {
    const dialog = await openRecord();
    const amount = labelled(dialog, 'Cash received (৳)') as HTMLInputElement;
    await compose(amount, ['১', '১০', '১০৪০.৫০']);
    expect(amount.value).toBe('1040.50');
  });
});

describe('U-F13 search text is never normalised (owner batch 2)', () => {
  it('keeps and sends Napa ৫০০ exactly as typed in the header search', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const view = await renderWithSession(createElement(HeaderSearch));
    const box = requiredElement<HTMLInputElement>(view, 'input');
    await act(async () => box.focus());
    await type(box, 'Napa ৫০০');
    await act(async () => { await vi.advanceTimersByTimeAsync(1_000); });
    await blur(box);

    expect(box.value).toBe('Napa ৫০০');
    expect(search.searchProducts).toHaveBeenCalled();
    expect(search.searchProducts.mock.calls.at(-1)?.[0]).toMatchObject({ q: 'Napa ৫০০' });
  });

  it('keeps and sends the staff Product list search exactly as typed', async () => {
    const paths: string[] = [];
    const source = createSessionSource({
      restoreSession: vi.fn().mockResolvedValue(restoredStaff),
      authenticatedFetch: async (path, _init, read) => {
        paths.push(path);
        return read(Response.json({ items: [], page: 0, size: path.includes('categories') ? 50 : 20, totalItems: 0 }));
      },
    });
    const view = await renderWithSession(createElement(ProductList), source);
    await settle();
    const box = requiredElement<HTMLInputElement>(view, '#product-search');
    await type(box, 'Napa ৫০০');
    await act(async () => requiredElement<HTMLButtonElement>(view, 'button[type="submit"]').click());
    await settle();

    expect(box.value).toBe('Napa ৫০০');
    const searched = paths.filter((path) => path.startsWith('/api/staff/products')).at(-1)!;
    expect(new URLSearchParams(searched.split('?')[1]).get('q')).toBe('Napa ৫০০');
  });

  it('sends the admin profile search text unchanged: profileFilter keeps a Bengali-digit mobile as a username', () => {
    expect(profileFilter(bengaliMobile)).toEqual({ username: bengaliMobile });
    expect(profileFilter('Napa ৫০০')).toEqual({ username: 'Napa ৫০০' });
  });
});
