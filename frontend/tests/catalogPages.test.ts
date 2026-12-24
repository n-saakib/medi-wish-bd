// @vitest-environment jsdom

import { act, createElement } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ProductEditor } from '../src/catalog/ProductEditor';
import { ProductList } from '../src/catalog/ProductList';
import { CategoryManager } from '../src/catalog/CategoryManager';
import { ApiError } from '../src/lib/api';
import type { Category, Product, ProductDraft } from '../src/lib/catalog';
import type { SessionClient } from '../src/lib/session';
import { deferred, restoredStaff } from './fakeApi';
import { createSessionSource, renderWithSession, requiredElement, settle, setInputValue, submitForm,
  unmountAll } from './renderWithSession';

const router = vi.hoisted(() => ({ replace: vi.fn() }));
vi.mock('next/navigation', () => ({ useRouter: () => router, usePathname: () => '/staff/products/new' }));

const category = { id: '0b8e3f52-9c1a-4d67-a2e4-7f3b5c9d1e20', name: 'Pain relief',
  active: true, productCount: 1, version: 0 };
const product: Product = {
  id: '6c1d9a0e-2b7f-4e11-8d3a-5f0e9b2c7a14', kind: 'MEDICINE', name: 'Napa 500', brandName: 'Napa',
  genericName: 'Paracetamol', dosageForm: 'Tablet 500 mg', manufacturer: 'Beximco', categoryId: category.id,
  categoryName: category.name, saleUnit: 'Strip of 10 tablets', sellingPrice: '11.50', effectivePrice: '11.50', appliedDiscount: null, mrp: '12.00',
  active: true, requireValidation: false, status: 'ACTIVE', description: null, version: 2,
  updatedAt: '2026-09-27T11:00:00Z', updatedByUsername: 'owner.admin', history: [],
};

type Reply = (path: string, init: RequestInit) => Response | Promise<Response>;
function source(reply: Reply) {
  const requests: { path: string; init: RequestInit }[] = [];
  const authenticatedFetch: SessionClient['authenticatedFetch'] = async (path, init, read) => {
    requests.push({ path, init });
    return read(path.endsWith('/images') && init.method === 'GET' ? Response.json({ images: [], maxImages: 8 }) : await reply(path, init));
  };
  return { requests, session: createSessionSource({ restoreSession: async () => restoredStaff, authenticatedFetch }) };
}

function fixture(role: 'ADMIN' | 'MODERATOR' = 'ADMIN', item = product, options = [category]): Reply {
  return (path) => {
    if (path.startsWith('/api/staff/categories?')) return Response.json({ items: options, page: 0, size: 50,
      totalItems: options.length });
    if (path === '/api/staff/me') return Response.json({ username: 'owner.admin', roles: [role], superAdmin: false });
    if (path === `/api/staff/products/${item.id}`) return Response.json(item);
    if (path.startsWith('/api/staff/products?')) return Response.json({ items: [item], page: 0, size: 20, totalItems: 1 });
    throw Error(`Unexpected request: ${path}`);
  };
}

beforeEach(() => router.replace.mockClear());
afterEach(unmountAll);

describe('Product editor', () => {
  it('shows image management only for an existing product', async () => {
    const { session } = source(fixture());
    const edit = await renderWithSession(createElement(ProductEditor, { productId: product.id }), session);
    expect([...edit.querySelectorAll('h2')].some((heading) => heading.textContent === 'Images')).toBe(true);
    const back = requiredElement<HTMLAnchorElement>(edit, 'nav[aria-label="Breadcrumb"] a');
    expect([back.getAttribute('href'), back.textContent]).toEqual(['/staff/products', 'Products']);
    await unmountAll();
    // Before the first save there are only catalog and review fields: no status, price or history.
    const create = await renderWithSession(createElement(ProductEditor), session);
    expect([...create.querySelectorAll('h2')].some((heading) => heading.textContent === 'Images')).toBe(false);
    expect(requiredElement(create, 'h1').textContent).toBe('New product');
    expect(create.querySelector('input#catalog-active')).toBeNull();
    expect(create.querySelector('[aria-label="Pricing"]')).toBeNull();
    expect(create.querySelector('[aria-label="Change history"]')).toBeNull();
    expect(requiredElement<HTMLSelectElement>(create, '#catalog-categoryId').options.length).toBe(2);
  });
  it('uses the design status tone in the NEEDS_PRICE product editor', async () => {
    const item: Product = { ...product, status: 'NEEDS_PRICE', active: false, effectivePrice: null, sellingPrice: null };
    const { session } = source(fixture('ADMIN', item));
    const page = await renderWithSession(createElement(ProductEditor, { productId: item.id }), session);
    const chip = requiredElement(page, '.catalog-heading .chip');
    expect(chip.textContent).toBe('Needs price');
    expect(chip.className).toBe('chip chip-warn');
  });

  it('names details edits and both review-flag directions in history', async () => {
    const event = { occurredAt: '2026-09-27T11:00:00Z', actorUsername: 'owner.admin', oldSellingPrice: null,
      newSellingPrice: null, oldMrp: null, newMrp: null, oldRequireValidation: null, newRequireValidation: null, discount: null };
    const category10 = { targetType: 'CATEGORY', kind: 'PERCENTAGE', value: '10' } as const;
    const withHistory: Product = { ...product, history: [
      { ...event, changeType: 'CREATED' },
      { ...event, changeType: 'CATALOG_UPDATED', oldRequireValidation: false, newRequireValidation: false },
      { ...event, changeType: 'REQUIRE_VALIDATION_CHANGED', oldRequireValidation: false, newRequireValidation: true },
      { ...event, changeType: 'REQUIRE_VALIDATION_CHANGED', oldRequireValidation: true, newRequireValidation: false },
      { ...event, changeType: 'PRICE_CHANGED', oldSellingPrice: '11.50', newSellingPrice: '12.50', oldMrp: '12.00' },
      // A discount that started or ran out by itself has no actor.
      { ...event, actorUsername: null, changeType: 'DISCOUNT_STARTED', discount: category10 },
      { ...event, actorUsername: null, changeType: 'DISCOUNT_ENDED', discount: { targetType: 'PRODUCT', kind: 'FLAT', value: '20.00' } },
      { ...event, changeType: 'DISCOUNT_ENDED', discount: category10 },
    ] };
    const { session } = source(fixture('ADMIN', withHistory));
    const page = await renderWithSession(createElement(ProductEditor, { productId: product.id }), session);
    expect([...page.querySelectorAll('ol[aria-label="Change history"] strong')].map((line) => line.textContent)).toEqual([
      'Created by owner.admin',
      'Details edited by owner.admin',
      'Review flag turned on by owner.admin',
      'Review flag turned off by owner.admin',
      'Price set to ৳12.50 (MRP removed) by owner.admin',
      'Category discount −10% started',
      'Product discount −৳20.00 ended',
      'Category discount −10% ended by owner.admin',
    ]);
    const time = requiredElement<HTMLTimeElement>(page, 'ol[aria-label="Change history"] time');
    expect(time.dateTime).toBe('2026-09-27T11:00:00Z');
    expect(time.textContent).toBe('27 Sep 2026, 5:00 pm');
    expect(page.textContent).not.toContain('Active discount:');
  });

  it('links the malformed product page back to Products', async () => {
    const { requests, session } = source(fixture());
    const page = await renderWithSession(createElement(ProductEditor, { productId: 'not-a-product-id' }), session);
    const back = requiredElement<HTMLAnchorElement>(page, 'nav[aria-label="Breadcrumb"] a');
    expect(back.getAttribute('href')).toBe('/staff/products');
    expect(back.textContent).toBe('Products');
    expect(requiredElement(page, 'h1').textContent).toBe('Product not found.');
    // A malformed id is never sent to the server.
    expect(requests.filter(({ path }) => path.startsWith('/api/staff/products'))).toEqual([]);
  });

  it('says the Product was not found when the server answers 404', async () => {
    const { session } = source((path, init) => path === `/api/staff/products/${product.id}`
      ? Response.json({ code: 'NOT_FOUND' }, { status: 404 }) : fixture()(path, init));
    const page = await renderWithSession(createElement(ProductEditor, { productId: product.id }), session);
    expect(requiredElement(page, 'h1').textContent).toBe('Product not found.');
    expect(page.querySelector('form')).toBeNull();
    expect(requiredElement(page, 'nav[aria-label="Breadcrumb"] a').getAttribute('href')).toBe('/staff/products');
  });

  it('shows retry instead of an incomplete new form when categories cannot load', async () => {
    const { session } = source(() => { throw new ApiError('REQUEST_FAILED', 0); });
    const page = await renderWithSession(createElement(ProductEditor), session);
    expect(page.querySelector('form')).toBeNull();
    expect(page.textContent).toContain('The request could not be completed.');
    expect(page.textContent).toContain('Try again');
  });

  it('keeps the current inactive category and makes Moderator pricing read-only', async () => {
    const inactive = { ...category, active: false };
    const { session } = source(fixture('MODERATOR', product, []));
    const page = await renderWithSession(createElement(ProductEditor, { productId: product.id }), session);
    const select = requiredElement<HTMLSelectElement>(page, '#catalog-categoryId');
    expect(select.value).toBe(inactive.id);
    expect(select.options[1].textContent).toBe('Pain relief (inactive)');
    expect(requiredElement<HTMLInputElement>(page, '#catalog-mrp').disabled).toBe(true);
    expect(requiredElement<HTMLInputElement>(page, '#catalog-sellingPrice').disabled).toBe(true);
    expect(page.textContent).toContain('Moderators can’t change prices or discounts. Ask an Admin.');
    expect(page.textContent).not.toContain('Save pricing');
    for (const id of ['#catalog-mrp', '#catalog-sellingPrice']) {
      expect(requiredElement(page, id).getAttribute('aria-describedby')).toBe('catalog-pricing-note');
    }
    expect(requiredElement(page, '#catalog-pricing-note').textContent).toBe('Moderators can’t change prices or discounts. Ask an Admin.');
  });

  it('tells a Moderator that an Admin must price a Product before it can be active', async () => {
    const unpriced: Product = { ...product, active: false, status: 'NEEDS_PRICE', sellingPrice: null, effectivePrice: null, mrp: null };
    const { requests, session } = source(fixture('MODERATOR', unpriced));
    const page = await renderWithSession(createElement(ProductEditor, { productId: product.id }), session);
    await act(async () => requiredElement<HTMLInputElement>(page, '#catalog-active').click());
    await submitForm(page);
    expect(requiredElement(page, '#catalog-active-error').textContent)
      .toBe('An Admin must add a price before this product can be active.');
    expect(document.activeElement).toBe(requiredElement(page, '#catalog-active'));
    expect(requests.filter(({ init }) => init.method === 'PUT')).toEqual([]);
  });

  it('does not send a no-op catalog update', async () => {
    const { requests, session } = source(fixture());
    const page = await renderWithSession(createElement(ProductEditor, { productId: product.id }), session);
    await submitForm(page);
    expect(requests.filter(({ init }) => init.method === 'PUT')).toEqual([]);
    expect(document.activeElement).toBe(requiredElement(page, '[role="status"]'));
    expect(document.activeElement?.textContent).toBe('Product saved.');
    await submitForm(requiredElement(page, '[aria-label="Pricing"]'));
    expect(requests.filter(({ path }) => path.endsWith('/pricing'))).toEqual([]);
    expect(document.activeElement).toBe(requiredElement(page, '[role="status"]'));
    expect(document.activeElement?.textContent).toBe('Pricing saved.');
  });

  it('validates required Medicine fields without sending a create request', async () => {
    const { requests, session } = source(fixture());
    const page = await renderWithSession(createElement(ProductEditor), session);
    await submitForm(page);
    const messages = { name: 'Enter a name.', genericName: 'Enter the generic or salt name.',
      dosageForm: 'Enter the dosage form and strength.', saleUnit: 'Enter the sale unit.',
      categoryId: 'Choose a category.' };
    for (const [id, message] of Object.entries(messages)) {
      expect(requiredElement(page, `#catalog-${id}`).getAttribute('aria-describedby')).toBe(`catalog-${id}-error`);
      expect(requiredElement(page, `#catalog-${id}-error`).textContent).toBe(message);
    }
    expect(document.activeElement).toBe(requiredElement(page, '#catalog-name'));
    expect(requests.filter(({ init }) => init.method === 'POST')).toEqual([]);
  });

  it('creates Equipment without Medicine-only, money or active fields', async () => {
    let body: Record<string, unknown> | null = null;
    const reply: Reply = (path, init) => {
      if (path === '/api/staff/products' && init.method === 'POST') {
        body = JSON.parse(String(init.body));
        return Response.json({ ...product, kind: 'EQUIPMENT', genericName: null, dosageForm: null,
          sellingPrice: null, effectivePrice: null, mrp: null, active: false, status: 'NEEDS_PRICE', version: 0 });
      }
      return fixture()(path, init);
    };
    const { session } = source(reply);
    const page = await renderWithSession(createElement(ProductEditor), session);
    await act(async () => requiredElement<HTMLInputElement>(page, '#catalog-kind-equipment').click());
    setInputValue(page, '#catalog-name', 'Nebulizer');
    setInputValue(page, '#catalog-saleUnit', 'One device');
    await act(async () => {
      const select = requiredElement<HTMLSelectElement>(page, '#catalog-categoryId');
      select.value = category.id;
      select.dispatchEvent(new Event('change', { bubbles: true }));
    });
    await submitForm(page);
    expect(body).toMatchObject({ kind: 'EQUIPMENT', name: 'Nebulizer', categoryId: category.id,
      saleUnit: 'One device', genericName: null, dosageForm: null });
    expect(body && Object.keys(body)).not.toContain('active');
    expect(body && Object.keys(body)).not.toContain('sellingPrice');
    expect(body && Object.keys(body)).not.toContain('mrp');
    expect(router.replace).toHaveBeenCalledWith(`/staff/products/${product.id}`);
  });

  it.each(['identical', 'edited'] as const)('recovers a %s product create retry after its committed response is lost without duplication', async (retry) => {
    const records = new Map<string, { draft: ProductDraft; item: Product }>();
    const reply: Reply = (path, init) => {
      if (path === '/api/staff/products' && init.method === 'POST') {
        const body: ProductDraft = JSON.parse(String(init.body));
        const stored = records.get(body.id);
        if (stored) return JSON.stringify(stored.draft) === JSON.stringify(body)
          ? Response.json(stored.item)
          : Response.json({ code: 'ID_CONFLICT' }, { status: 409 });
        records.set(body.id, { draft: body, item: { ...product, ...body, sellingPrice: null, effectivePrice: null, mrp: null,
          active: false, status: 'NEEDS_PRICE', version: 0 } });
        throw new TypeError('Synthetic lost response after commit');
      }
      return fixture()(path, init);
    };
    const { requests, session } = source(reply);
    const page = await renderWithSession(createElement(ProductEditor), session);
    await act(async () => requiredElement<HTMLInputElement>(page, '#catalog-kind-equipment').click());
    setInputValue(page, '#catalog-name', 'Nebulizer');
    setInputValue(page, '#catalog-saleUnit', 'One device');
    await act(async () => {
      const select = requiredElement<HTMLSelectElement>(page, '#catalog-categoryId');
      select.value = category.id;
      select.dispatchEvent(new Event('change', { bubbles: true }));
    });
    await submitForm(page);
    await settle();
    expect(page.textContent).toContain('The request could not be completed.');
    const firstId = [...records.keys()][0];
    expect(router.replace).not.toHaveBeenCalled();
    if (retry === 'edited') setInputValue(page, '#catalog-name', 'Edited nebulizer');
    await submitForm(page);
    await settle();
    expect(records.size).toBe(1);
    expect([...records.values()][0].item.name).toBe('Nebulizer');
    expect(requests.filter(({ init }) => init.method === 'POST').map(({ init }) => JSON.parse(String(init.body)).id))
      .toEqual([firstId, firstId]);
    if (retry === 'edited') {
      expect(page.textContent).toContain('The request could not be completed.');
      expect(requiredElement<HTMLInputElement>(page, '#catalog-name').value).toBe('Edited nebulizer');
      expect(router.replace).not.toHaveBeenCalled();
      const reload = [...page.querySelectorAll('button')].find((button) => button.textContent === 'Reload');
      expect(reload).toBeDefined();
      await act(async () => reload!.click());
    } else expect(page.textContent).toContain('Product saved.');
    expect(router.replace).toHaveBeenCalledWith(`/staff/products/${firstId}`);
  });
  it('uses the pricing response version for the following catalog save', async () => {
    let current = product;
    const bodies: { path: string; body: Record<string, unknown> }[] = [];
    const reply: Reply = (path, init) => {
      if (init.method === 'PUT') {
        const body = JSON.parse(String(init.body));
        bodies.push({ path, body });
        current = { ...current, name: typeof body.name === 'string' ? body.name : current.name, version: current.version + 1 };
        return Response.json(current);
      }
      return fixture('ADMIN', current)(path, init);
    };
    const { session } = source(reply);
    const page = await renderWithSession(createElement(ProductEditor, { productId: product.id }), session);
    setInputValue(page, '#catalog-sellingPrice', '10.00');
    await act(async () => requiredElement<HTMLFormElement>(page, '[aria-label="Pricing"] form')
      .dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })));
    await settle();
    setInputValue(page, '#catalog-name', 'Napa updated');
    await submitForm(page);
    expect(bodies).toHaveLength(2);
    expect(bodies[0]).toMatchObject({ path: `/api/staff/products/${product.id}/pricing`, body: { version: 2 } });
    expect(bodies[1]).toMatchObject({ path: `/api/staff/products/${product.id}`, body: { version: 3, name: 'Napa updated' } });
    expect(bodies[1].body).not.toHaveProperty('sellingPrice');
    expect(bodies[1].body).not.toHaveProperty('kind');
  });

  it('shows stale state with reload after a rejected update', async () => {
    const reply: Reply = (path, init) => init.method === 'PUT'
      ? Response.json({ code: 'STALE_UPDATE' }, { status: 409 }) : fixture()(path, init);
    const { session } = source(reply);
    const page = await renderWithSession(createElement(ProductEditor, { productId: product.id }), session);
    setInputValue(page, '#catalog-name', 'Changed name');
    await submitForm(page);
    await settle();
    expect(page.textContent).toContain('Someone saved this product while you were editing.');
    expect(document.activeElement).toBe(requiredElement(page, '[role="alert"]'));
    expect([...page.querySelectorAll('button')].some((button) => button.textContent === 'Reload')).toBe(true);
    await act(async () => [...page.querySelectorAll('button')].find((button) => button.textContent === 'Reload')!.click());
    await settle();
    expect(page.textContent).not.toContain('Someone saved this product while you were editing.');
    expect(document.activeElement).toBe(requiredElement(page, 'h1'));
  });

  it('shows the stale warning and keeps the price draft after a rejected pricing save', async () => {
    const reply: Reply = (path, init) => init.method === 'PUT'
      ? Response.json({ code: 'STALE_UPDATE' }, { status: 409 }) : fixture()(path, init);
    const { session } = source(reply);
    const page = await renderWithSession(createElement(ProductEditor, { productId: product.id }), session);
    setInputValue(page, '#catalog-sellingPrice', '10.00');
    await submitForm(requiredElement(page, '[aria-label="Pricing"]'));
    await settle();
    expect(requiredElement(page, '[role="alert"]').textContent).toContain('Someone saved this product while you were editing.');
    expect(document.activeElement).toBe(requiredElement(page, '[role="alert"]'));
    expect(requiredElement<HTMLInputElement>(page, '#catalog-sellingPrice').value).toBe('10.00');
    expect(page.textContent).not.toContain('Pricing saved.');
  });

  it('focuses the activation field once a server price refusal re-enables the form', async () => {
    const inactive: Product = { ...product, active: false, status: 'INACTIVE' };
    const reply: Reply = (path, init) => init.method === 'PUT'
      ? Response.json({ code: 'PRICE_REQUIRED' }, { status: 409 }) : fixture('ADMIN', inactive)(path, init);
    const { session } = source(reply);
    const page = await renderWithSession(createElement(ProductEditor, { productId: product.id }), session);
    await act(async () => requiredElement<HTMLInputElement>(page, '#catalog-active').click());
    await submitForm(page);
    await settle();
    expect(requiredElement(page, '#catalog-active-error').textContent).toBe('Add a price before activating this product.');
    expect(document.activeElement).toBe(requiredElement(page, '#catalog-active'));
  });

  it('confirms a created Product once on its own page and focuses the confirmation', async () => {
    const reply: Reply = (path, init) => path === '/api/staff/products' && init.method === 'POST'
      ? Response.json({ ...product, kind: 'EQUIPMENT', genericName: null, dosageForm: null }) : fixture()(path, init);
    const { session } = source(reply);
    const created = await renderWithSession(createElement(ProductEditor), session);
    await act(async () => requiredElement<HTMLInputElement>(created, '#catalog-kind-equipment').click());
    setInputValue(created, '#catalog-name', 'Nebulizer');
    setInputValue(created, '#catalog-saleUnit', 'One device');
    await act(async () => {
      const select = requiredElement<HTMLSelectElement>(created, '#catalog-categoryId');
      select.value = category.id;
      select.dispatchEvent(new Event('change', { bubbles: true }));
    });
    await submitForm(created);
    expect(router.replace).toHaveBeenCalledWith(`/staff/products/${product.id}`);
    await unmountAll();
    const opened = await renderWithSession(createElement(ProductEditor, { productId: product.id }), source(fixture()).session);
    expect(requiredElement(opened, '[role="status"]').textContent).toBe('Product saved.');
    expect(document.activeElement).toBe(requiredElement(opened, '[role="status"]'));
    await unmountAll();
    const reopened = await renderWithSession(createElement(ProductEditor, { productId: product.id }), source(fixture()).session);
    expect(reopened.textContent).not.toContain('Product saved.');
  });

  it.each([
    ['catalog', true], ['pricing', true], ['pricing', false],
  ] as const)('locks both forms during a pending %s save and restores drafts after success=%s', async (operation, succeeds) => {
    const held = deferred<Response>();
    const reply: Reply = (path, init) => init.method === 'PUT' ? held.promise : fixture()(path, init);
    const { requests, session } = source(reply);
    const page = await renderWithSession(createElement(ProductEditor, { productId: product.id }), session);
    setInputValue(page, '#catalog-name', 'Catalog draft');
    setInputValue(page, '#catalog-sellingPrice', '10.00');
    const form = operation === 'pricing' ? requiredElement(page, '[aria-label="Pricing"]') : page;
    await submitForm(form);
    // A second submit of the held form sends nothing.
    await submitForm(form);
    expect(requests.filter(({ init }) => init.method === 'PUT')).toHaveLength(1);
    const controls = [...page.querySelectorAll<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement | HTMLButtonElement>(
      'form input, form select, form textarea, form button')];
    expect(controls.length).toBeGreaterThan(0);
    for (const control of controls) expect(control.disabled, control.id || control.textContent).toBe(true);
    const updated = { ...product, name: operation === 'catalog' ? 'Catalog draft' : product.name,
      effectivePrice: operation === 'pricing' ? '10.00' : product.sellingPrice, sellingPrice: operation === 'pricing' ? '10.00' : product.sellingPrice, version: 3 };
    await act(async () => held.resolve(succeeds ? Response.json(updated)
      : Response.json({ code: 'REQUEST_FAILED' }, { status: 500 })));
    await settle();
    for (const control of controls) expect(control.disabled, control.id || control.textContent).toBe(false);
    expect(requiredElement<HTMLInputElement>(page, '#catalog-name').value).toBe('Catalog draft');
    expect(requiredElement<HTMLInputElement>(page, '#catalog-sellingPrice').value).toBe('10.00');
    if (succeeds) {
      // The form was disabled, so the confirmation takes focus.
      expect(document.activeElement).toBe(requiredElement(page, '[role="status"]'));
      expect(document.activeElement?.textContent).toBe(operation === 'pricing' ? 'Pricing saved.' : 'Product saved.');
    } else expect(page.textContent).toContain('The request could not be completed.');
  });

  it('holds new-product kind and draft controls during a failed create then allows correction', async () => {
    const held = deferred<Response>();
    const reply: Reply = (path, init) => path === '/api/staff/products' && init.method === 'POST'
      ? held.promise : fixture()(path, init);
    const { session } = source(reply);
    const page = await renderWithSession(createElement(ProductEditor), session);
    await act(async () => requiredElement<HTMLInputElement>(page, '#catalog-kind-equipment').click());
    setInputValue(page, '#catalog-name', 'Nebulizer');
    setInputValue(page, '#catalog-saleUnit', 'One device');
    await act(async () => {
      const select = requiredElement<HTMLSelectElement>(page, '#catalog-categoryId');
      select.value = category.id;
      select.dispatchEvent(new Event('change', { bubbles: true }));
    });
    await submitForm(page);
    const controls = [...page.querySelectorAll<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement | HTMLButtonElement>(
      'form input, form select, form textarea, form button')];
    for (const control of controls) expect(control.disabled, control.id || control.textContent).toBe(true);
    await act(async () => held.resolve(Response.json({ code: 'REQUEST_FAILED' }, { status: 500 })));
    await settle();
    for (const control of controls) expect(control.disabled, control.id || control.textContent).toBe(false);
    expect(requiredElement<HTMLInputElement>(page, '#catalog-name').value).toBe('Nebulizer');
    expect(requiredElement<HTMLInputElement>(page, '#catalog-saleUnit').value).toBe('One device');
    expect(requiredElement<HTMLInputElement>(page, '#catalog-kind-equipment').checked).toBe(true);
    expect(page.textContent).toContain('The request could not be completed.');
  });

  it('sends one pricing request even with repeated submit while the first is pending', async () => {
    const held = deferred<Response>();
    const reply: Reply = (path, init) => path.endsWith('/pricing') && init.method === 'PUT'
      ? held.promise : fixture()(path, init);
    const { requests, session } = source(reply);
    const page = await renderWithSession(createElement(ProductEditor, { productId: product.id }), session);
    setInputValue(page, '#catalog-sellingPrice', '10.00');
    const pricingForm = requiredElement<HTMLFormElement>(page, '[aria-label="Pricing"] form');
    await act(async () => { pricingForm.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })); });
    await act(async () => { pricingForm.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })); });
    expect(requests.filter(({ path }) => path.endsWith('/pricing'))).toHaveLength(1);
    await act(async () => held.resolve(Response.json({ ...product, effectivePrice: '10.00', sellingPrice: '10.00', version: 3 })));
    await settle();
  });

  it('clears the selling-price error after correcting only MRP and saving pricing', async () => {
    const reply: Reply = (path, init) => path.endsWith('/pricing') && init.method === 'PUT'
      ? Response.json({ ...product, effectivePrice: '1.50', sellingPrice: '1.50', mrp: '2.00', version: 3 }) : fixture()(path, init);
    const { requests, session } = source(reply);
    const page = await renderWithSession(createElement(ProductEditor, { productId: product.id }), session);
    const pricing = requiredElement(page, '[aria-label="Pricing"]');
    // Bangla digits become Latin in both fields; the amounts are compared as money, not as text.
    setInputValue(page, '#catalog-sellingPrice', '১.৫');
    setInputValue(page, '#catalog-mrp', '১.00');
    expect(['#catalog-sellingPrice', '#catalog-mrp'].map((id) => requiredElement<HTMLInputElement>(page, id).value))
      .toEqual(['1.5', '1.00']);
    await submitForm(pricing);
    expect(requiredElement(page, '#catalog-sellingPrice-error').textContent).toBe('The selling price can’t be more than the MRP.');
    expect(requests.filter(({ init }) => init.method === 'PUT')).toEqual([]);
    setInputValue(page, '#catalog-mrp', '২');
    expect(requiredElement<HTMLInputElement>(page, '#catalog-mrp').value).toBe('2');
    await submitForm(pricing);
    await settle();
    expect(requests.filter(({ init }) => init.method === 'PUT').map(({ init }) => JSON.parse(String(init.body))))
      .toEqual([{ sellingPrice: '1.5', mrp: '2', version: 2 }]);
    expect(page.textContent).toContain('Pricing saved.');
    expect(page.querySelector('#catalog-sellingPrice-error')).toBeNull();
    expect(requiredElement(page, '#catalog-sellingPrice').getAttribute('aria-invalid')).toBe('false');
  });
  it('clears the activation price error after saving pricing while retaining the catalog draft', async () => {
    const unpriced: Product = { ...product, active: false, status: 'NEEDS_PRICE', sellingPrice: null, effectivePrice: null, mrp: null };
    const priced: Product = { ...unpriced, effectivePrice: '10.00', sellingPrice: '10.00', status: 'INACTIVE', version: 3 };
    const reply: Reply = (path, init) => {
      if (path.endsWith('/pricing') && init.method === 'PUT') return Response.json(priced);
      if (path === '/api/staff/products/' + product.id && init.method === 'PUT')
        return Response.json({ ...priced, name: 'Catalog draft', active: true, status: 'ACTIVE', version: 4 });
      return fixture('ADMIN', unpriced)(path, init);
    };
    const { requests, session } = source(reply);
    const page = await renderWithSession(createElement(ProductEditor, { productId: product.id }), session);
    setInputValue(page, '#catalog-name', 'Catalog draft');
    await act(async () => requiredElement<HTMLInputElement>(page, '#catalog-active').click());
    await submitForm(page);
    expect(page.querySelector('#catalog-active-error')).not.toBeNull();
    expect(requests.filter(({ init }) => init.method === 'PUT')).toEqual([]);
    setInputValue(page, '#catalog-sellingPrice', '10.00');
    await submitForm(requiredElement(page, '[aria-label="Pricing"]'));
    await settle();
    expect(page.textContent).toContain('Pricing saved.');
    expect(page.querySelector('#catalog-active-error')).toBeNull();
    expect(requiredElement<HTMLInputElement>(page, '#catalog-name').value).toBe('Catalog draft');
    expect(requiredElement<HTMLInputElement>(page, '#catalog-active').checked).toBe(true);
    await submitForm(page);
    await settle();
    expect(page.textContent).toContain('Product saved.');
    expect(requests.filter(({ init }) => init.method === 'PUT')).toHaveLength(2);
  });
  it.each([
    ['0.00', '0', 'Enter an amount from 0.01 to 9,999,999.99.', 'Enter an amount from 0.01 to 9,999,999.99.'],
    ['', '0', 'Enter a selling price.', 'Enter an amount from 0.01 to 9,999,999.99.'],
    ['10000000', '1.234', 'Enter an amount from 0.01 to 9,999,999.99.', 'Enter an amount like 125.50.'],
    ['00000001', '12,00', 'Enter an amount like 125.50.', 'Enter an amount like 125.50.'],
  ])('refuses selling price %s and MRP %s before sending pricing', async (selling, mrp, sellingError, mrpError) => {
    const { requests, session } = source(fixture());
    const page = await renderWithSession(createElement(ProductEditor, { productId: product.id }), session);
    setInputValue(page, '#catalog-sellingPrice', selling);
    setInputValue(page, '#catalog-mrp', mrp);
    await act(async () => requiredElement<HTMLFormElement>(page, '[aria-label="Pricing"] form')
      .dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })));
    expect(requiredElement(page, '#catalog-sellingPrice-error').textContent).toBe(sellingError);
    expect(requiredElement(page, '#catalog-mrp-error').textContent).toBe(mrpError);
    expect(requests.filter(({ path }) => path.endsWith('/pricing'))).toEqual([]);
  });

  it('trims spaces around amounts before checking and sending pricing', async () => {
    const prices: unknown[] = [];
    const reply: Reply = (path, init) => {
      if (!path.endsWith('/pricing')) return fixture()(path, init);
      prices.push(JSON.parse(String(init.body)));
      return Response.json({ ...product, effectivePrice: '9999999.99', sellingPrice: '9999999.99', mrp: null, version: 3 });
    };
    const { session } = source(reply);
    const page = await renderWithSession(createElement(ProductEditor, { productId: product.id }), session);
    setInputValue(page, '#catalog-sellingPrice', ' 9999999.99 ');
    setInputValue(page, '#catalog-mrp', '  ');
    await submitForm(requiredElement(page, '[aria-label="Pricing"]'));
    await settle();
    expect(prices).toEqual([{ sellingPrice: '9999999.99', mrp: null, version: 2 }]);
    expect(page.textContent).toContain('Pricing saved.');
  });
});

describe('catalog lists', () => {
  it('uses readable design tones for categories with active=false', async () => {
    const { session } = source(fixture('ADMIN', product, [{ ...category, active: false }]));
    const page = await renderWithSession(createElement(CategoryManager), session);
    const chip = requiredElement(page, 'tbody tr .chip');
    expect(chip.textContent).toBe('Inactive');
    expect(chip.className).toBe('chip');
  });

  it('explains both unset amounts as Not set', async () => {
    const unpriced: Product = { ...product, sellingPrice: null, effectivePrice: null, mrp: null, active: false, status: 'NEEDS_PRICE',
      requireValidation: true };
    const { session } = source(fixture('ADMIN', unpriced));
    const page = await renderWithSession(createElement(ProductList), session);
    expect([...requiredElement(page, 'tbody tr').querySelectorAll('.chip')].map((chip) => [chip.textContent, chip.className]))
      .toEqual(expect.arrayContaining([['Needs price', 'chip chip-warn'], ['Review', 'chip chip-info']]));
    expect([...requiredElement(page, 'tbody tr').querySelectorAll('td')]
      .filter((cell) => cell.textContent === 'Not set')).toHaveLength(2);
    expect([...requiredElement<HTMLSelectElement>(page, '#product-status').options]
      .map((option) => option.textContent)).toEqual([
      'Any status', 'Active', 'Inactive', 'Needs price (not purchasable)',
    ]);
  });

  it.each(['products', 'categories'] as const)('keeps Previous available on an empty %s page after the total shrinks', async (kind) => {
    const { session } = source((path, init) => {
      if (path.startsWith(`/api/staff/${kind}?`)) {
        const page = Number(new URL(path, 'http://test').searchParams.get('page'));
        return Response.json({ items: page === 2 ? [] : [kind === 'products' ? product : category],
          page, size: 20, totalItems: page === 2 ? 40 : 41 });
      }
      return fixture()(path, init);
    });
    const page = await renderWithSession(createElement(kind === 'products' ? ProductList : CategoryManager), session);
    const button = (label: string) => [...page.querySelectorAll<HTMLButtonElement>('button')].find((item) => item.textContent === label)!;
    for (let count = 0; count < 2; count++) { await act(async () => button('Next').click()); await settle(); }
    expect(page.textContent).toContain(kind === 'products' ? 'No products on this page.' : 'No categories on this page.');
    expect(page.textContent).not.toContain('Showing');
    expect(button('Previous').disabled).toBe(false);
    expect(button('Next').disabled).toBe(true);
    await act(async () => button('Previous').click()); await settle();
    expect(page.textContent).toContain('Showing 21–21 of 41');
  });

  it('renders the paged product table and price strings', async () => {
    const { session } = source(fixture());
    const page = await renderWithSession(createElement(ProductList), session);
    expect(requiredElement(page, 'tbody tr').textContent).toContain('৳11.50');
    expect(page.textContent).toContain('Showing 1–1 of 1');
    const edit = requiredElement<HTMLAnchorElement>(page, `a[href="/staff/products/${product.id}"]`);
    expect(edit.textContent).toBe('Edit');
    expect(edit.getAttribute('aria-label')).toBe('Edit Napa 500');
    const links = [...requiredElement(page, 'main .catalog-heading').querySelectorAll('a')];
    expect(links.map((link) => [link.textContent, link.getAttribute('href'), link.className])).toEqual([
      ['Import', '/staff/products/import', 'btn btn-secondary'],
      ['New product', '/staff/products/new', 'btn btn-primary'],
    ]);
    expect(requiredElement(page, 'table').getAttribute('aria-label')).toBe('Products');
    expect([...page.querySelectorAll('thead th.num')].map((item) => item.textContent)).toEqual(['MRP', 'Price']);
    expect([...page.querySelectorAll('tbody td.num')].map((item) => item.textContent)).toEqual(['৳12.00', '৳11.50']);
    const column = Array.from(page.querySelectorAll('thead th')).findIndex((heading) => heading.textContent === 'Discount');
    expect(requiredElement(page, 'tbody tr').children[column].textContent).toBe('—');
  });

  it('applies filters then pages without putting search data in the URL', async () => {
    const paths: string[] = [];
    const reply: Reply = (path, init) => {
      if (path.startsWith('/api/staff/products?')) {
        paths.push(path);
        const page = Number(new URL(path, 'http://test').searchParams.get('page'));
        return Response.json({ items: [product], page, size: 20, totalItems: 21 });
      }
      return fixture()(path, init);
    };
    const { session } = source(reply);
    const page = await renderWithSession(createElement(ProductList), session);
    setInputValue(page, '#product-search', 'Napa');
    await act(async () => {
      const select = requiredElement<HTMLSelectElement>(page, '#product-category');
      select.value = category.id;
      select.dispatchEvent(new Event('change', { bubbles: true }));
      const status = requiredElement<HTMLSelectElement>(page, '#product-status');
      status.value = 'ACTIVE'; status.dispatchEvent(new Event('change', { bubbles: true }));
      requiredElement<HTMLInputElement>(page, 'input[type="checkbox"]').click();
    });
    await submitForm(page);
    expect(paths.at(-1)).toContain('q=Napa&categoryId=' + category.id + '&status=ACTIVE&reviewRequired=true&page=0');
    await act(async () => [...page.querySelectorAll('button')].find((button) => button.textContent === 'Next')!.click());
    await settle();
    expect(paths.at(-1)).toContain('page=1');
    expect(page.textContent).toContain('Showing 21–21 of 21');
    expect(router.replace).not.toHaveBeenCalled();
  });

  it('distinguishes an empty catalog from no filter matches and retries a failed read', async () => {
    let fail: { code: string; status: number } | null = null;
    const reply: Reply = (path, init) => {
      if (path.startsWith('/api/staff/products?')) return fail
        ? Response.json({ code: fail.code }, { status: fail.status })
        : Response.json({ items: [], page: 0, size: 20, totalItems: 0 });
      return fixture()(path, init);
    };
    const { session } = source(reply);
    const page = await renderWithSession(createElement(ProductList), session);
    expect(page.textContent).toContain('No products yet.');
    setInputValue(page, '#product-search', 'missing');
    await submitForm(page);
    expect(page.textContent).toContain('No products match these filters.');
    fail = { code: 'REQUEST_FAILED', status: 500 };
    await submitForm(page);
    await settle();
    expect(page.textContent).toContain('The request could not be completed.');
    fail = { code: 'ACCESS_DENIED', status: 403 };
    await submitForm(page);
    await settle();
    expect(page.textContent).toContain('You don’t have permission to do that.');
    fail = null;
    await act(async () => [...page.querySelectorAll('button')].find((button) => button.textContent === 'Try again')!.click());
    await settle();
    expect(page.textContent).toContain('No products match these filters.');
  });

  describe('Products export', () => {
    const csvHeaders = { 'Content-Type': 'text/csv;charset=UTF-8',
      'Content-Disposition': 'attachment; filename="medi-wish-catalog-20200115.csv"' };
    const xlsxHeaders = { 'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      'Content-Disposition': 'attachment; filename="medi-wish-catalog-20200115.xlsx"' };
    const exportFile = (path: string) => new Response('id\r\n',
      { headers: new URL(path, 'http://test').searchParams.get('format') === 'xlsx' ? xlsxHeaders : csvHeaders });
    let saved: string[] = [];

    beforeEach(() => {
      Object.defineProperty(HTMLDialogElement.prototype, 'showModal', { configurable: true, value() { this.setAttribute('open', ''); } });
      Object.defineProperty(HTMLDialogElement.prototype, 'close', { configurable: true, value() { this.removeAttribute('open'); } });
      Object.defineProperty(URL, 'createObjectURL', { configurable: true, value: () => 'blob:export' });
      Object.defineProperty(URL, 'revokeObjectURL', { configurable: true, value: () => undefined });
      saved = [];
      vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) { saved.push(this.download); });
    });
    afterEach(() => { vi.restoreAllMocks(); });

    /** A Products page listing `total` Products whose export requests are answered by `answer` and recorded. */
    function exporting(answer: (path: string) => Response | Promise<Response> = exportFile, total = 3,
      role: 'ADMIN' | 'MODERATOR' = 'ADMIN') {
      const exports: string[] = [];
      const { session } = source((path, init) => {
        if (path.startsWith('/api/staff/products/export?')) { exports.push(path); return answer(path); }
        if (path.startsWith('/api/staff/products?')) return Response.json({ items: total ? [product] : [], page: 0, size: 20, totalItems: total });
        return fixture(role)(path, init);
      });
      return { exports, session };
    }
    const button = (root: ParentNode, label: string) =>
      [...root.querySelectorAll<HTMLButtonElement>('button')].find((item) => item.textContent === label);
    const exportButton = (page: HTMLElement) => button(page, 'Export')!;
    const dialogOf = (page: HTMLElement) => requiredElement<HTMLDialogElement>(page, 'dialog');
    const downloadButton = (page: HTMLElement) => dialogOf(page).querySelector<HTMLButtonElement>('.btn-primary')!;
    const radio = (page: HTMLElement, value: string) => requiredElement<HTMLInputElement>(dialogOf(page), `input[value="${value}"]`);
    async function openExport(page: HTMLElement) {
      await act(async () => exportButton(page).click());
    }
    async function download(page: HTMLElement) {
      await act(async () => downloadButton(page).click());
      await settle();
    }
    const pageStatus = (page: HTMLElement) => [...page.querySelectorAll('[role="status"]')]
      .filter((item) => !dialogOf(page).contains(item)).map((item) => item.textContent).join('|');

    it('F-8 enables Export only once a list with Products is shown', async () => {
      const list = deferred<Response>();
      const { session } = source((path, init) => path.startsWith('/api/staff/products?') ? list.promise : fixture()(path, init));
      const page = await renderWithSession(createElement(ProductList), session);
      expect(exportButton(page).disabled).toBe(true);
      await act(async () => list.resolve(Response.json({ items: [product], page: 0, size: 20, totalItems: 1 })));
      await settle();
      expect(exportButton(page).disabled).toBe(false);

      const empty = await renderWithSession(createElement(ProductList), exporting(exportFile, 0).session);
      expect(empty.textContent).toContain('No products yet.');
      expect(exportButton(empty).disabled).toBe(true);
    });

    it('F-9 opens a dialog for 3 matching Products with CSV chosen', async () => {
      const page = await renderWithSession(createElement(ProductList), exporting().session);
      expect(dialogOf(page).open).toBe(false);
      await openExport(page);
      const dialog = dialogOf(page);
      expect(dialog.open).toBe(true);
      expect(dialog.className).toBe('profile-dialog');
      expect(document.getElementById(dialog.getAttribute('aria-labelledby')!)?.textContent).toBe('Export products');
      expect(document.getElementById(dialog.getAttribute('aria-describedby')!)?.textContent)
        .toBe('3 products match the applied filters.');
      expect(requiredElement(dialog, 'fieldset legend').textContent).toBe('Format');
      expect([...dialog.querySelectorAll('label.choice')].map((label) => [label.textContent, label.className,
        label.querySelector('input')!.checked])).toEqual([['CSV', 'choice is-selected', true], ['Excel (.xlsx)', 'choice', false]]);
      expect(requiredElement(dialog, '.hint').textContent).toBe("Exports catalog fields and today's derived prices; no customer or order data.");
      expect(downloadButton(page).textContent).toBe('Download export');
      expect(requiredElement(dialog, '[role="status"]').textContent).toBe('');
    });

    it('F-10 exports the applied filters in the chosen format with one request', async () => {
      const { exports, session } = exporting();
      const page = await renderWithSession(createElement(ProductList), session);
      setInputValue(page, '#product-search', 'Napa');
      await act(async () => {
        const status = requiredElement<HTMLSelectElement>(page, '#product-status');
        status.value = 'NEEDS_PRICE'; status.dispatchEvent(new Event('change', { bubbles: true }));
      });
      await submitForm(page);
      await settle();
      setInputValue(page, '#product-search', 'Unapplied');
      await openExport(page);
      await act(async () => radio(page, 'xlsx').click());
      expect(radio(page, 'xlsx').closest('label')!.className).toBe('choice is-selected');
      await download(page);
      expect(exports).toEqual(['/api/staff/products/export?format=xlsx&q=Napa&status=NEEDS_PRICE']);
      expect(saved).toEqual(['medi-wish-catalog-20200115.xlsx']);
      expect(router.replace).not.toHaveBeenCalled();
    });

    it('F-10 also exports for a Moderator', async () => {
      const { exports, session } = exporting(exportFile, 3, 'MODERATOR');
      const page = await renderWithSession(createElement(ProductList), session);
      await openExport(page);
      await download(page);
      expect(exports).toEqual(['/api/staff/products/export?format=csv']);
      expect(saved).toEqual(['medi-wish-catalog-20200115.csv']);
    });

    it('F-11 shows the busy state while pending and sends nothing more', async () => {
      const answer = deferred<Response>();
      const { exports, session } = exporting(() => answer.promise);
      const page = await renderWithSession(createElement(ProductList), session);
      await openExport(page);
      await act(async () => {
        const target = downloadButton(page);
        target.click();
        // Both clicks land before the busy state renders.
        expect(target.disabled).toBe(false);
        target.click();
      });
      await settle();
      const dialog = dialogOf(page);
      expect(downloadButton(page).textContent).toBe('Preparing export…');
      expect(downloadButton(page).disabled).toBe(true);
      expect(requiredElement(dialog, '[role="status"]').textContent).toBe('Preparing export…');
      expect(downloadButton(page).querySelector('[role="status"]')).toBeNull();
      expect(button(dialog, 'Cancel')!.disabled).toBe(true);
      expect([...dialog.querySelectorAll<HTMLInputElement>('input[type="radio"]')].every((item) => item.disabled)).toBe(true);
      await download(page);
      await act(async () => button(dialog, 'Cancel')!.click());
      const escape = new Event('cancel', { cancelable: true });
      await act(async () => { dialog.dispatchEvent(escape); });
      expect(escape.defaultPrevented).toBe(true);
      expect(dialog.open).toBe(true);
      expect(exports).toHaveLength(1);

      await act(async () => answer.resolve(exportFile('?format=csv')));
      await settle();
      expect(exports).toHaveLength(1);
      expect(saved).toEqual(['medi-wish-catalog-20200115.csv']);
    });

    it('F-12 saves the file once, closes and announces the download on the page', async () => {
      const page = await renderWithSession(createElement(ProductList), exporting().session);
      expect(pageStatus(page)).not.toContain('Export downloaded.');
      await openExport(page);
      await download(page);
      expect(saved).toEqual(['medi-wish-catalog-20200115.csv']);
      expect(dialogOf(page).open).toBe(false);
      expect(document.activeElement).toBe(exportButton(page));
      expect(pageStatus(page)).toContain('Export downloaded.');
    });

    it('F-13 keeps the dialog open with the refusal and lets the user retry', async () => {
      let refusal: { code: string; status: number } | null = { code: 'ACCESS_DENIED', status: 403 };
      const { exports, session } = exporting((path) => refusal
        ? Response.json({ code: refusal.code, message: 'x', requestId: 'r' }, { status: refusal.status }) : exportFile(path));
      const page = await renderWithSession(createElement(ProductList), session);
      await openExport(page);
      await download(page);
      const dialog = dialogOf(page);
      expect(dialog.open).toBe(true);
      expect(requiredElement(dialog, '[role="alert"]').textContent).toBe('You don’t have permission to do that.');
      expect(document.activeElement).toBe(requiredElement(dialog, '[role="alert"]'));
      expect(downloadButton(page).disabled).toBe(false);
      expect(downloadButton(page).textContent).toBe('Download export');
      expect(saved).toEqual([]);

      refusal = { code: 'INTERNAL_ERROR', status: 500 };
      await download(page);
      expect(dialog.open).toBe(true);
      expect(requiredElement(dialog, '[role="alert"]').textContent).toBe('The request could not be completed.');
      expect(downloadButton(page).disabled).toBe(false);
      expect(saved).toEqual([]);

      refusal = null;
      await download(page);
      expect(exports).toHaveLength(3);
      expect(saved).toEqual(['medi-wish-catalog-20200115.csv']);
      expect(dialog.open).toBe(false);
    });

    it('starts a reopened dialog without the earlier refusal', async () => {
      const page = await renderWithSession(createElement(ProductList), exporting(() =>
        Response.json({ code: 'ACCESS_DENIED', message: 'x', requestId: 'r' }, { status: 403 })).session);
      await openExport(page);
      await act(async () => radio(page, 'xlsx').click());
      expect(radio(page, 'xlsx').checked).toBe(true);
      await download(page);
      expect(dialogOf(page).querySelector('[role="alert"]')).not.toBeNull();
      await act(async () => button(dialogOf(page), 'Cancel')!.click());
      await openExport(page);
      // The earlier choice and refusal are both gone.
      expect(radio(page, 'csv').checked).toBe(true);
      expect(radio(page, 'csv').closest('label')!.className).toBe('choice is-selected');
      expect(dialogOf(page).querySelector('[role="alert"]')).toBeNull();
      expect(downloadButton(page).disabled).toBe(false);
      expect(downloadButton(page).textContent).toBe('Download export');
    });

    it('keeps the page in step when the browser closes the dialog itself', async () => {
      const answer = deferred<Response>();
      const { exports, session } = exporting(() => answer.promise);
      const page = await renderWithSession(createElement(ProductList), session);
      const closeNatively = async () => act(async () => {
        dialogOf(page).removeAttribute('open');
        dialogOf(page).dispatchEvent(new Event('close'));
      });
      await openExport(page);
      await download(page);
      await closeNatively();
      expect(dialogOf(page).open).toBe(true);
      expect(downloadButton(page).textContent).toBe('Preparing export…');
      await act(async () => answer.resolve(exportFile('?format=csv')));
      await settle();
      expect(saved).toHaveLength(1);
      expect(dialogOf(page).open).toBe(false);

      await openExport(page);
      await closeNatively();
      expect(document.activeElement).toBe(exportButton(page));
      await openExport(page);
      expect(dialogOf(page).open).toBe(true);
      expect(exports).toHaveLength(1);
    });

    it('saves nothing when the page was left before the export arrived', async () => {
      const answer = deferred<Response>();
      const { exports, session } = exporting(() => answer.promise);
      const page = await renderWithSession(createElement(ProductList), session);
      await openExport(page);
      await download(page);
      expect(exports).toHaveLength(1);
      await unmountAll();
      await act(async () => answer.resolve(exportFile('?format=csv')));
      await settle();
      expect(saved).toEqual([]);
    });

    it('F-14 closes on Cancel and on Esc without a request', async () => {
      const { exports, session } = exporting();
      const page = await renderWithSession(createElement(ProductList), session);
      await openExport(page);
      await act(async () => button(dialogOf(page), 'Cancel')!.click());
      expect(dialogOf(page).open).toBe(false);
      expect(document.activeElement).toBe(exportButton(page));

      await openExport(page);
      expect(dialogOf(page).open).toBe(true);
      await act(async () => { dialogOf(page).dispatchEvent(new Event('cancel', { cancelable: true })); });
      expect(dialogOf(page).open).toBe(false);
      expect(document.activeElement).toBe(exportButton(page));
      expect(exports).toEqual([]);
      expect(saved).toEqual([]);
    });
  });

  it('focuses the name field after Edit and returns focus to it on Cancel', async () => {
    const { session } = source((path) => {
      if (path.startsWith('/api/staff/categories?')) return Response.json({ items: [category], page: 0, size: 20, totalItems: 1 });
      throw Error(path);
    });
    const page = await renderWithSession(createElement(CategoryManager), session);
    const opener = () => [...page.querySelectorAll('button')].find((button) => button.textContent === 'Edit')!;
    opener().focus();
    await act(async () => opener().click());
    expect(document.activeElement).toBe(requiredElement(page, '#category-name'));
    // The editor sits above the table, never inside a row that scrolls sideways on narrow screens.
    expect(page.querySelector('table #category-name')).toBeNull();
    await act(async () => [...page.querySelectorAll('button')].find((button) => button.textContent === 'Cancel')!.click());
    expect(page.querySelector('#category-name')).toBeNull();
    expect(document.activeElement).toBe(opener());
  });

  it('keeps a category name collision inline for correction', async () => {
    const reply: Reply = (path, init) => {
      if (path.startsWith('/api/staff/categories?')) return Response.json({ items: [category], page: 0, size: 20, totalItems: 1 });
      if (path === '/api/staff/categories' && init.method === 'POST')
        throw new ApiError('CATEGORY_NAME_TAKEN', 409);
      throw Error(path);
    };
    const { session } = source(reply);
    const page = await renderWithSession(createElement(CategoryManager), session);
    await act(async () => { [...page.querySelectorAll('button')].find((button) => button.textContent === 'Add category')!.click(); });
    setInputValue(page, '#category-name', 'Pain relief');
    await submitForm(page);
    await settle();
    expect(page.textContent).toContain('A category with this name already exists.');
    expect(requiredElement(page, '#category-name').getAttribute('aria-describedby')).toBe('category-name-error');
    expect(document.activeElement).toBe(requiredElement(page, '#category-name'));
  });

  it.each(['identical', 'edited'] as const)('recovers a %s category create retry after its committed response is lost without duplication', async (retry) => {
    const records = new Map<string, Category>();
    let reads = 0;
    const reply: Reply = (path, init) => {
      if (path.startsWith('/api/staff/categories?')) {
        reads += 1;
        return Response.json({ items: [...records.values()], page: 0, size: 20, totalItems: records.size });
      }
      if (path === '/api/staff/categories' && init.method === 'POST') {
        const body: { id: string; name: string } = JSON.parse(String(init.body));
        const stored = records.get(body.id);
        if (stored) return stored.name === body.name ? Response.json(stored)
          : Response.json({ code: 'ID_CONFLICT' }, { status: 409 });
        records.set(body.id, { ...body, active: true, productCount: 0, version: 0 });
        throw new TypeError('Synthetic lost response after commit');
      }
      throw Error(path);
    };
    const { requests, session } = source(reply);
    const page = await renderWithSession(createElement(CategoryManager), session);
    await act(async () => [...page.querySelectorAll('button')].find((button) => button.textContent === 'Add category')!.click());
    setInputValue(page, '#category-name', 'Pain relief');
    await submitForm(page);
    await settle();
    expect(page.textContent).toContain('The request could not be completed.');
    const firstId = [...records.keys()][0];
    if (retry === 'edited') setInputValue(page, '#category-name', 'Pain and fever');
    await submitForm(page);
    await settle();
    expect(records.size).toBe(1);
    expect([...records.values()][0].name).toBe('Pain relief');
    expect(requests.filter(({ init }) => init.method === 'POST').map(({ init }) => JSON.parse(String(init.body)).id))
      .toEqual([firstId, firstId]);
    if (retry === 'edited') {
      expect(page.textContent).toContain('The request could not be completed.');
      expect(requiredElement<HTMLInputElement>(page, '#category-name').value).toBe('Pain and fever');
      expect(reads).toBe(1);
      const reload = [...page.querySelectorAll('button')].find((button) => button.textContent === 'Reload');
      expect(reload).toBeDefined();
      await act(async () => reload!.click());
      await settle();
    } else expect(page.textContent).toContain('Category saved.');
    expect(reads).toBe(2);
    expect(page.querySelector('#category-name')).toBeNull();
    expect(requiredElement(page, 'tbody').textContent).toContain('Pain relief');
  });
  it('shows loading instead of an outdated category table while a successful save reloads', async () => {
    const refreshed = deferred<Response>();
    let lists = 0;
    const reply: Reply = (path, init) => {
      if (path.startsWith('/api/staff/categories?')) {
        lists += 1;
        return lists === 1 ? Response.json({ items: [category], page: 0, size: 20, totalItems: 1 }) : refreshed.promise;
      }
      if (init.method === 'PUT') return Response.json({ ...category, name: 'Renamed', version: 1 });
      return fixture()(path, init);
    };
    const { session } = source(reply);
    const page = await renderWithSession(createElement(CategoryManager), session);
    await act(async () => { [...page.querySelectorAll('button')].find(button => button.textContent === 'Edit')!.click(); });
    setInputValue(page, '#category-name', 'Renamed');
    await submitForm(page);
    await settle();
    expect(page.textContent).toContain('Category saved.');
    expect(document.activeElement?.getAttribute('role')).toBe('status');
    expect(document.activeElement?.textContent).toBe('Category saved.');
    expect(page.querySelector('table')).toBeNull();
    await act(async () => refreshed.resolve(Response.json({ items: [{ ...category, name: 'Renamed', version: 1 }],
      page: 0, size: 20, totalItems: 1 })));
    await settle();
    expect(page.querySelector('table')?.textContent).toContain('Renamed');
  });

  it('keeps a stale category edit until Reload fetches the current page', async () => {
    let reads = 0;
    const reply: Reply = (path, init) => {
      if (path.startsWith('/api/staff/categories?')) { reads += 1;
        return Response.json({ items: [category], page: 0, size: 20, totalItems: 1 }); }
      if (init.method === 'PUT') return Response.json({ code: 'STALE_UPDATE' }, { status: 409 });
      throw Error(path);
    };
    const { session } = source(reply);
    const page = await renderWithSession(createElement(CategoryManager), session);
    await act(async () => [...page.querySelectorAll('button')].find((button) => button.textContent === 'Edit')!.click());
    setInputValue(page, '#category-name', 'Renamed');
    await submitForm(page);
    expect(page.textContent).toContain('Someone saved this category while you were editing.');
    expect(document.activeElement).toBe(requiredElement(page, '[role="alert"]'));
    expect(requiredElement<HTMLInputElement>(page, '#category-name').value).toBe('Renamed');
    await act(async () => [...page.querySelectorAll('button')].find((button) => button.textContent === 'Reload')!.click());
    await settle();
    expect(reads).toBe(2);
    expect(page.querySelector('#category-name')).toBeNull();
    expect(document.activeElement).toBe(requiredElement(page, 'h1'));
    expect([...page.querySelectorAll('button')].find((button) => button.textContent === 'Edit')!.getAttribute('aria-label'))
      .toBe('Edit Pain relief');
  });

  it.each(['products', 'categories'] as const)('keeps the %s page and keyboard focus in the pager while Next loads the last page', async (kind) => {
    const next = deferred<Response>();
    const { session } = source((path, init) => {
      if (path.startsWith(`/api/staff/${kind}?`)) {
        const page = Number(new URL(path, 'http://test').searchParams.get('page'));
        const items = [kind === 'products' ? product : category];
        return page === 0 ? Response.json({ items, page, size: 20, totalItems: 21 }) : next.promise.then(() =>
          Response.json({ items, page, size: 20, totalItems: 21 }));
      }
      return fixture()(path, init);
    });
    const page = await renderWithSession(createElement(kind === 'products' ? ProductList : CategoryManager), session);
    const button = (label: string) => [...page.querySelectorAll<HTMLButtonElement>('button')].find((item) => item.textContent === label)!;
    button('Next').focus();
    await act(async () => button('Next').click());
    expect(page.querySelector('tbody tr')).not.toBeNull();
    expect(page.textContent).toContain('Showing 1–1 of 21');
    await act(async () => next.resolve(new Response()));
    await settle();
    const range = [...page.querySelectorAll('span')].find((item) => item.textContent === 'Showing 21–21 of 21')!;
    expect(range.getAttribute('aria-live')).toBe('polite');
    expect(button('Next').disabled).toBe(true);
    expect(document.activeElement).toBe(button('Previous'));
  });

  it('pages categories and refreshes the current page after a save', async () => {
    const reads: number[] = [];
    let body: Record<string, unknown> | null = null;
    const reply: Reply = (path, init) => {
      if (path.startsWith('/api/staff/categories?')) {
        const page = Number(new URL(path, 'http://test').searchParams.get('page'));
        reads.push(page);
        return Response.json({ items: [category], page, size: 20, totalItems: 41 });
      }
      if (init.method === 'PUT') {
        body = JSON.parse(String(init.body));
        return Response.json({ ...category, name: 'Renamed', active: false, version: 1 });
      }
      throw Error(path);
    };
    const { session } = source(reply);
    const page = await renderWithSession(createElement(CategoryManager), session);
    await act(async () => [...page.querySelectorAll('button')].find((button) => button.textContent === 'Next')!.click());
    await settle();
    expect(page.textContent).toContain('Showing 21–21 of 41');
    expect(requiredElement(page, 'table').getAttribute('aria-label')).toBe('Categories');
    await act(async () => [...page.querySelectorAll('button')].find((button) => button.textContent === 'Edit')!.click());
    setInputValue(page, '#category-name', 'Renamed');
    await act(async () => requiredElement<HTMLInputElement>(page, 'input[type="checkbox"]').click());
    await submitForm(page);
    // Name and status are sent with the loaded version.
    expect(body).toEqual({ name: 'Renamed', active: false, version: 0 });
    expect(reads).toEqual([0, 1, 1]);
  });

  it('holds the category editor and page during a pending save so completion cannot close a newer draft', async () => {
    const held = deferred<Response>();
    const second = { ...category, id: '6c1d9a0e-2b7f-4e11-8d3a-5f0e9b2c7a14', name: 'Equipment' };
    const reply: Reply = (path, init) => {
      if (path.startsWith('/api/staff/categories?')) return Response.json({ items: [category, second],
        page: 0, size: 20, totalItems: 41 });
      if (init.method === 'PUT') return held.promise;
      throw Error(path);
    };
    const { requests, session } = source(reply);
    const page = await renderWithSession(createElement(CategoryManager), session);
    const button = (label: string) => [...page.querySelectorAll<HTMLButtonElement>('button')].find((item) => item.textContent === label)!;
    await act(async () => button('Edit').click());
    setInputValue(page, '#category-name', 'Pain and fever');
    await submitForm(page);
    await submitForm(page);
    expect(requests.filter(({ init }) => init.method === 'PUT')).toHaveLength(1);
    expect(requiredElement<HTMLInputElement>(page, '#category-name').disabled).toBe(true);
    for (const label of ['Add category', 'Cancel', 'Next']) {
      expect(button(label).disabled).toBe(true);
      await act(async () => button(label).click());
    }
    expect([...page.querySelectorAll('button')].filter((item) => item.textContent === 'Edit').every((item) => item.disabled)).toBe(true);
    expect(requiredElement<HTMLInputElement>(page, '#category-name').value).toBe('Pain and fever');
    await act(async () => held.resolve(Response.json({ ...category, name: 'Pain and fever', version: 1 })));
    await settle();
    expect(page.querySelector('#category-name')).toBeNull();
    expect(page.textContent).toContain('Category saved.');
  });
});

describe('Current discount display', () => {
  it('shows server supplied percentage and flat prices to ADMIN without recalculating', async () => {
    const percentage: Product = { ...product, sellingPrice: '150.00', effectivePrice: '135.00', mrp: null,
      appliedDiscount: { id: category.id, targetType: 'CATEGORY', targetName: 'Antibiotics', kind: 'PERCENTAGE', value: '10', saving: '15.00' } };
    const api = source(fixture('ADMIN', percentage));
    const page = await renderWithSession(createElement(ProductEditor, { productId: product.id }), api.session);
    expect(page.textContent).toContain('Active discount: Antibiotics category −10% → ৳135.00');
    await unmountAll();
    const flat: Product = { ...percentage, effectivePrice: '130.00', appliedDiscount: { id: product.id, targetType: 'PRODUCT',
      targetName: 'Demo Amoxicillin 500', kind: 'FLAT', value: '20.00', saving: '20.00' } };
    const flatPage = await renderWithSession(createElement(ProductEditor, { productId: product.id }), source(fixture('ADMIN', flat)).session);
    expect(flatPage.textContent).toContain('Active discount: Demo Amoxicillin 500 product −৳20.00 → ৳130.00');
  });
  it.each([
    [{ id: category.id, targetType: 'CATEGORY', targetName: category.name, kind: 'PERCENTAGE', value: '10', saving: '1.15' }, 'Category −10%'],
    [{ id: product.id, targetType: 'PRODUCT', targetName: product.name, kind: 'FLAT', value: '2.00', saving: '2.00' }, 'Product −৳2.00'],
  ] as const)('shows the applied discount column %j', async (appliedDiscount, shown) => {
    const item: Product = { ...product, appliedDiscount };
    const page = await renderWithSession(createElement(ProductList), source(fixture('ADMIN', item)).session);
    const column = Array.from(page.querySelectorAll('thead th')).findIndex((heading) => heading.textContent === 'Discount');
    expect(requiredElement(page, 'tbody tr').children[column].textContent).toBe(shown);
  });
});
