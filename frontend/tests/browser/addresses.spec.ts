import { readFileSync } from 'node:fs';
import { expect, test, type Locator, type Page, type Request, type Response, type Route } from '@playwright/test';
import {
  AddressApi, addressEdit, addressesPath, assertAwayFromDhakaPeriodStart, expectAddressBook,
  openAddresses, storedAddressChanges, storedAddresses, syntheticAddress,
  type AddressBook, type AddressCreate, type SavedAddress,
} from './addressSupport';
import { encodedForms, registerByApi, setAccountState, urlScanText } from './profileSupport';
import { register, syntheticCustomer } from './support';
import { apiLogPath, apiUrl } from './testApi';

/** Real browser/API journeys on the Customer's own address book. */
const t5 = ['@t12', '@t12-T5'];
const t6 = ['@t12', '@t12-T6', '@regression'];
const t7 = { tag: ['@t12', '@t12-T7'] };
const text = {
  full: "You've saved 3 of 3 addresses; remove one to add another.",
  limit: "You've reached the address change limit for this week or month. You can still remove an address.",
  stale: 'This record changed after you opened it. Reload and try again.',
  closing: 'Your account is closing.',
  generic: 'The request could not be completed.',
};

function ui(page: Page) {
  const main = page.getByRole('main');
  const dialog = page.getByRole('dialog');
  return {
    main, dialog,
    heading: main.getByRole('heading', { level: 1, name: 'Addresses', exact: true }),
    cards: main.locator('.address-card'),
    add: main.getByRole('button', { name: 'Add address', exact: true }),
    label: dialog.getByLabel('Label', { exact: true }),
    name: dialog.getByLabel('Name', { exact: true }),
    mobile: dialog.getByLabel('Mobile', { exact: true }),
    address: dialog.getByLabel('Address', { exact: true }),
    city: dialog.getByLabel('City', { exact: true }),
    makeDefault: dialog.getByRole('checkbox', { name: 'Default address', exact: true }),
    save: dialog.getByRole('button', { name: 'Save', exact: true }),
    cancel: dialog.getByRole('button', { name: 'Cancel', exact: true }),
    remove: dialog.getByRole('button', { name: 'Remove', exact: true }),
    keep: dialog.getByRole('button', { name: 'Keep', exact: true }),
  };
}

function card(page: Page, label: string): Locator {
  const escapedLabel = label.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return ui(page).cards.filter({ has: page.locator('strong').filter({ hasText: new RegExp(`^${escapedLabel}$`) }) });
}

function addressResponse(page: Page, method: string): Promise<Response> {
  return page.waitForResponse((response) => response.url().startsWith(apiUrl)
    && new URL(response.url()).pathname.startsWith(addressesPath)
    && response.request().method() === method && response.status() !== 401);
}

async function fill(page: Page, value: AddressCreate | SavedAddress): Promise<void> {
  const view = ui(page);
  await view.label.fill(value.label ?? '');
  await view.name.fill(value.recipientName);
  await view.mobile.fill(value.mobile);
  await view.address.fill(value.addressLine);
  await view.city.fill(value.city);
  if (await view.makeDefault.isEnabled()) await view.makeDefault.setChecked(value.isDefault);
}

async function save(page: Page, method: 'POST' | 'PUT' = 'POST', status = method === 'POST' ? 201 : 200): Promise<Response> {
  const response = addressResponse(page, method);
  await ui(page).save.click();
  const result = await response;
  expect(result.status()).toBe(status);
  await expect(ui(page).dialog).toBeHidden();
  return result;
}

async function add(page: Page, value = syntheticAddress()): Promise<AddressCreate> {
  await ui(page).add.click();
  await fill(page, value);
  await save(page);
  await expect(card(page, value.label ?? value.city)).toBeVisible();
  return value;
}

async function edit(page: Page, label: string): Promise<void> {
  await card(page, label).getByRole('button', { name: 'Edit', exact: true }).click();
  await expect(ui(page).dialog).toBeVisible();
}

async function remove(page: Page, label: string, status = 200): Promise<void> {
  await edit(page, label);
  await ui(page).remove.click();
  await expect(ui(page).dialog.getByText('Remove this address?', { exact: true })).toBeVisible();
  const response = addressResponse(page, 'DELETE');
  await ui(page).remove.click();
  expect((await response).status()).toBe(status);
  await expect(ui(page).dialog).toBeHidden();
  await expect(card(page, label)).toHaveCount(0);
}

async function seeded(request: Parameters<typeof AddressApi.register>[0], labels: string[]) {
  const api = await AddressApi.register(request);
  for (const label of labels) await expectAddressBook(await api.create(syntheticAddress({ label })), 201);
  return api;
}

function notice(book: AddressBook): string {
  const { perWeek, perMonth, remainingThisWeek, remainingThisMonth } = book.changeAllowance;
  return `Adding or editing uses one change: ${perWeek} per week (Mon–Sun) and ${perMonth} per calendar month, `
    + `Dhaka time. Removing is free. Left: ${remainingThisWeek} this week, ${remainingThisMonth} this month.`;
}

async function expectNotice(page: Page, book: AddressBook): Promise<void> {
  const message = notice(book);
  await expect(ui(page).dialog.getByText(message, { exact: true })).toBeVisible();
  await expect(ui(page).dialog).toHaveAccessibleDescription(new RegExp(message.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')));
  // The allowance is a plain announcement inside the dialog, not another page alert.
  await expect(ui(page).dialog.getByRole('alert').filter({ hasText: message })).toHaveCount(0);
}

/** Count dispatches as well as replies; a duplicate that is still pending cannot hide from this check. */
function watchCommands(page: Page) {
  const requests: { method: string; body: string | null; path: string }[] = [];
  page.on('request', (request) => {
    const path = new URL(request.url()).pathname;
    if (request.url().startsWith(apiUrl) && path.startsWith(addressesPath)
      && ['POST', 'PUT', 'DELETE'].includes(request.method())) {
      requests.push({ method: request.method(), body: request.postData(), path });
    }
  });
  return requests;
}

/** Snapshot pending dispatches too; exclude only a proven 401 and validate its one identical retry. */
function watchCommandIntents(page: Page) {
  const requests: Request[] = [];
  const statuses = new Map<Request, number>();
  page.on('request', (request) => {
    if (request.url().startsWith(apiUrl) && new URL(request.url()).pathname.startsWith(addressesPath)
      && ['POST', 'PUT', 'DELETE'].includes(request.method())) requests.push(request);
  });
  // Callbacks record facts only. All assertions run at explicit test checkpoints, never in event handlers.
  page.on('response', (response) => { statuses.set(response.request(), response.status()); });
  return () => {
    const observed = [...requests];
    for (const [index, request] of observed.entries()) {
      if (statuses.get(request) !== 401) continue;
      const retry = observed[index + 1];
      // While refresh is pending, retain the original 401 as a counted dispatch until a retry actually arrives.
      if (!retry) continue;
      expect({ method: retry.method(), url: retry.url(), body: retry.postData() })
        .toEqual({ method: request.method(), url: request.url(), body: request.postData() });
      expect(statuses.get(retry), 'an authenticated command is retried only once').not.toBe(401);
    }
    // Unpaired 401s and all pending/network attempts remain visible; only an observed, validated retry collapses.
    return observed.filter((request, index) => statuses.get(request) !== 401 || !observed[index + 1])
      .map((request) => ({ method: request.method(), path: new URL(request.url()).pathname, body: request.postData() }));
  };
}

async function expectReadOnly(page: Page): Promise<void> {
  await expect(ui(page).main.getByRole('status').filter({ hasText: text.closing })).toBeVisible();
  for (const name of ['Add address', 'Edit', 'Remove']) {
    await expect(ui(page).main.getByRole('button', { name, exact: true })).toHaveCount(0);
  }
  await expect(ui(page).dialog).toBeHidden();
}

/** Keyboard navigation with a bound; never focus the requested control programmatically. */
async function tabTo(page: Page, target: Locator): Promise<void> {
  for (let step = 0; step < 30; step++) {
    if (await target.evaluate((element) => element === document.activeElement)) return;
    await page.keyboard.press('Tab');
  }
  await expect(target, 'control must be reachable by keyboard within 30 Tab presses').toBeFocused();
}

/** Capture the unchanged backend body before reconciliation can retire Chrome's browser response. */
async function captureAddressJson<T>(page: Page, method: 'POST' | 'PUT' | 'DELETE', path: string, status: number) {
  const bodies: T[] = [];
  const matches = (url: URL) => url.href === `${apiUrl}${path}`;
  const capture = async (route: Route) => {
    if (route.request().method() !== method) return route.fallback();
    const response = await route.fetch();
    if (response.status() === 401) return route.fulfill({ response });
    if (response.status() === status) bodies.push(await response.json() as T);
    await route.fulfill({ response });
  };
  await page.route(matches, capture);
  /** Removes the hook and returns the one captured body. */
  return async () => {
    await page.unroute(matches, capture);
    expect(bodies).toHaveLength(1);
    return bodies[0];
  };
}

/** Commits the first command of one method and drops its response; `stop` removes the hook. */
async function loseFirstResponse(page: Page, method: 'POST' | 'PUT' | 'DELETE') {
  const attempts: { body: string | null; status: number; url: string }[] = [];
  let lost = false;
  const pattern = `${apiUrl}${addressesPath}**`;
  const lose = async (route: Route) => {
    if (route.request().method() !== method) return route.fallback();
    const response = await route.fetch();
    if (response.status() === 401) return route.fulfill({ response });
    attempts.push({ body: route.request().postData(), status: response.status(), url: route.request().url() });
    if (!lost) { lost = true; await route.abort('failed'); }
    else await route.fulfill({ response });
  };
  await page.route(pattern, lose);
  return { attempts, stop: () => page.unroute(pattern, lose) };
}

test('E2E-12-01 E2E-12-05 E2E-12-50 a Customer is refused an invalid mobile, then adds, edits, moves the default and removes addresses, and the book survives reloads', {
  tag: [...t5, '@t12-smoke', '@smoke'],
}, async ({ page, request }) => {
  const customer = syntheticCustomer();
  // Five counted changes in all (the weekly limit): three adds, one edit and one default move; removals are free.
  const first = syntheticAddress({ label: '   ', recipientName: 'রহিম উদ্দিন', addressLine: 'বাড়ি ১২, সড়ক ৫', city: 'ঢাকা' });
  // The label also shows that headings are matched and rendered as plain text.
  const shared = 'Shared Home [east] (A)+?';
  const second = syntheticAddress({ label: shared,
    recipientName: '<img src=x id=t12-address-image onerror="window.alert(1)">',
    addressLine: '<script id="t12-address-script">document.documentElement.setAttribute("data-t12-injected","yes")</script>' });
  const third = syntheticAddress({ label: shared, addressLine: 'Synthetic Third House, Road 93', isDefault: true });
  // The two equal headings are told apart by mobile and address line.
  const thirdCard = () => ui(page).cards.filter({ hasText: third.mobile }).filter({ hasText: third.addressLine });
  const dialogs: string[] = [];
  // Dismiss safely if a regression executes the injected event handler, then fail on the recorded invocation.
  page.on('dialog', async (dialog) => { dialogs.push(dialog.type()); await dialog.dismiss(); });
  let firstId = '';

  await test.step('E2E-12-01 the account links to the empty book, whose first address is fixed as default', async () => {
    await register(page, customer);
    await page.getByRole('link', { name: 'Addresses', exact: true }).click();
    await expect(page).toHaveURL('/account/addresses');
    await expect(ui(page).heading).toBeVisible();
    await expect(ui(page).main.getByText('No saved addresses yet.', { exact: true })).toBeVisible();
    await expect(ui(page).main.getByText('0 of 3', { exact: true })).toBeVisible();
    await ui(page).add.click();
    await expect(ui(page).makeDefault).toBeChecked();
    await expect(ui(page).makeDefault).toBeDisabled();
    await expect(ui(page).dialog.getByText('Your first address is the default.', { exact: true })).toBeVisible();
  });

  await test.step('E2E-12-05 an invalid mobile is refused with a linked error; the corrected draft is saved', async () => {
    await fill(page, first);
    const field = ui(page).mobile;
    await field.fill('0171234567');
    await expect(field).toHaveValue('0171234567');
    const inputs = [ui(page).label, ui(page).name, ui(page).mobile, ui(page).address, ui(page).city];
    const draft = await Promise.all(inputs.map((input) => input.inputValue()));
    const hints = (await field.getAttribute('aria-describedby') ?? '').split(/\s+/).filter(Boolean);
    const intents = watchCommandIntents(page);
    await ui(page).save.click();
    await expect(ui(page).dialog).toBeVisible();
    await expect(field).toHaveAttribute('aria-invalid', 'true');
    const description = await field.getAttribute('aria-describedby');
    expect(description).toBeTruthy();
    const errors: string[] = [];
    for (const id of description!.split(/\s+/).filter((value) => value && !hints.includes(value))) {
      const error = page.locator(`[id="${id}"]`);
      if (!await error.isVisible()) continue;
      const message = (await error.innerText()).trim();
      if (message) errors.push(message);
    }
    expect(errors, 'validation must link a new visible error, beyond any existing hint').not.toEqual([]);
    for (const message of errors) {
      await expect(field).toHaveAccessibleDescription(new RegExp(message.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')));
    }
    expect(await Promise.all(inputs.map((input) => input.inputValue()))).toEqual(draft);
    await expect(ui(page).makeDefault).toBeChecked();
    expect(intents()).toEqual([]);
    expect(storedAddresses(customer.username)).toEqual([]);
    expect(storedAddressChanges(customer.username)).toEqual([]);
    await fill(page, first);
    await save(page);
    const commands = intents();
    expect(commands).toHaveLength(1);
    expect(commands[0]).toMatchObject({ method: 'POST', path: addressesPath });
    const body = JSON.parse(commands[0].body!) as AddressCreate;
    expect(body.id).toMatch(/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/);
    // Every submitted field comes from the independent fixture; only the generated id is captured.
    expect(body).toEqual({ ...first, label: null, id: body.id, isDefault: true });
    firstId = body.id;
    expect(storedAddresses(customer.username)).toEqual([{ ...first, label: null, id: firstId, isDefault: true, version: 0 }]);
    expect(storedAddressChanges(customer.username)).toHaveLength(1);
  });

  await test.step('E2E-12-50 a blank label heads the card with the city, and Bengali text survives a reload', async () => {
    await expect(card(page, 'ঢাকা').getByText('Default', { exact: true })).toBeVisible();
    await expect(card(page, 'ঢাকা')).toContainText(first.recipientName);
    const stored = storedAddresses(customer.username);
    await page.reload();
    await expect(card(page, 'ঢাকা')).toContainText(first.recipientName);
    await expect(card(page, 'ঢাকা')).toContainText(first.addressLine);
    await expect(ui(page).main.getByText('1 of 3', { exact: true })).toBeVisible();
    expect(storedAddresses(customer.username)).toEqual(stored);
  });

  await test.step('E2E-12-71 HTML-looking address text renders literally and creates no element', async () => {
    await add(page, second);
    for (const reloaded of [false, true]) {
      if (reloaded) await page.reload();
      const saved = card(page, shared);
      await expect(saved).toContainText(second.recipientName);
      await expect(saved).toContainText(second.addressLine);
      await expect(saved.locator('#t12-address-image, #t12-address-script')).toHaveCount(0);
      await expect(page.locator('html')).not.toHaveAttribute('data-t12-injected', 'yes');
      expect(dialogs, 'address text must never execute an alert handler').toEqual([]);
    }
    expect(storedAddresses(customer.username)[1]).toMatchObject({ recipientName: second.recipientName,
      addressLine: second.addressLine });
  });

  await test.step('E2E-12-77 E2E-12-02 a third address added as default demotes the old one and fills the book', async () => {
    const before = storedAddresses(customer.username);
    const intents = watchCommandIntents(page);
    await ui(page).add.click();
    await expect(ui(page).makeDefault).toBeEnabled();
    await expect(ui(page).makeDefault).not.toBeChecked();
    await fill(page, third);
    await save(page);
    const commands = intents();
    expect(commands).toHaveLength(1);
    expect(commands[0]).toMatchObject({ method: 'POST', path: addressesPath });
    const body = JSON.parse(commands[0].body!) as AddressCreate;
    expect(body.id).toMatch(/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/);
    expect(before.map(({ id }) => id)).not.toContain(body.id);
    expect(body).toEqual({ ...third, id: body.id });
    third.id = body.id;
    const expected = [{ ...before[0], isDefault: false, version: before[0].version + 1 }, before[1],
      { ...third, version: 0 }];
    expect(storedAddresses(customer.username)).toEqual(expected);
    expect(storedAddressChanges(customer.username)).toHaveLength(3);
    for (const reload of [false, true]) {
      if (reload) await page.reload();
      await expect(ui(page).cards).toHaveCount(3);
      await expect(card(page, shared)).toHaveCount(2);
      await expect(ui(page).main.getByText('3 of 3', { exact: true })).toBeVisible();
      await expect(ui(page).main.getByText(text.full, { exact: true })).toBeVisible();
      await expect(ui(page).add).toHaveCount(0);
      await expect(ui(page).cards.getByText('Default', { exact: true })).toHaveCount(1);
      await expect(thirdCard().getByText('Default', { exact: true })).toBeVisible();
      for (const field of [third.recipientName, third.mobile, third.addressLine, third.city]) {
        await expect(thirdCard()).toContainText(field);
      }
      expect(storedAddresses(customer.username)).toEqual(expected);
    }
  });

  await test.step('E2E-12-03 editing every field keeps identity and neighbours and normalizes spaces', async () => {
    const before = storedAddresses(customer.username);
    const initial = before[0];
    await edit(page, 'ঢাকা');
    await expect(ui(page).label).toHaveValue('');
    await expect(ui(page).name).toHaveValue(initial.recipientName);
    await expect(ui(page).mobile).toHaveValue(initial.mobile);
    await expect(ui(page).address).toHaveValue(initial.addressLine);
    await expect(ui(page).city).toHaveValue(initial.city);
    await expect(ui(page).makeDefault).not.toBeChecked();
    await expect(ui(page).makeDefault).toBeEnabled();
    const replacement = syntheticAddress({ label: '  New   Office  ', recipientName: '  New   Recipient  ',
      addressLine: '  Synthetic   House 77, Road 12  ', city: '  New   City  ' });
    await fill(page, replacement);
    await save(page, 'PUT');
    const stored = storedAddresses(customer.username);
    expect(stored).toEqual([{ id: firstId, label: 'New Office', recipientName: 'New Recipient',
      mobile: replacement.mobile, addressLine: 'Synthetic House 77, Road 12', city: 'New City', isDefault: false,
      version: initial.version + 1 }, before[1], before[2]]);
    expect(storedAddressChanges(customer.username)).toHaveLength(4);
    await page.reload();
    await expect(card(page, 'New Office')).toContainText('New City');
    await expect(card(page, 'New Office')).toContainText(replacement.mobile);
    expect(storedAddresses(customer.username)).toEqual(stored);
  });

  await test.step('E2E-12-04 the default cannot be cleared, only moved; both versions rise', async () => {
    // E2E-12-93: the second of the two equal headings opens with its own values and saves to its own id.
    const intents = watchCommandIntents(page);
    await thirdCard().getByRole('button', { name: 'Edit', exact: true }).click();
    await expect(ui(page).mobile).toHaveValue(third.mobile);
    await expect(ui(page).address).toHaveValue(third.addressLine);
    await expect(ui(page).makeDefault).toBeChecked();
    await expect(ui(page).makeDefault).toBeDisabled();
    await expect(ui(page).dialog.getByText('To change the default, edit another address and tick Default.',
      { exact: true })).toBeVisible();
    // Nothing changed, so the save is no change to the book; only its target matters here.
    await save(page, 'PUT');
    expect(intents()).toEqual([{ method: 'PUT', path: `${addressesPath}/${third.id}`, body: expect.any(String) }]);
    await edit(page, 'New Office');
    await expect(ui(page).makeDefault).not.toBeChecked();
    await expect(ui(page).makeDefault).toBeEnabled();
    await ui(page).makeDefault.check();
    await save(page, 'PUT');
    await expect(card(page, 'New Office').getByText('Default', { exact: true })).toBeVisible();
    await expect(thirdCard().getByText('Default', { exact: true })).toHaveCount(0);
    await expect(ui(page).cards.getByText('Default', { exact: true })).toHaveCount(1);
    expect(storedAddresses(customer.username).map(({ isDefault, version }) => ({ isDefault, version })))
      .toEqual([{ isDefault: true, version: 3 }, { isDefault: false, version: 0 }, { isDefault: false, version: 1 }]);
    expect(storedAddressChanges(customer.username)).toHaveLength(5);
    await page.reload();
    await expect(card(page, 'New Office').getByText('Default', { exact: true })).toBeVisible();
  });

  await test.step('E2E-12-07 removing the default names the oldest successor and restores Add address', async () => {
    await remove(page, 'New Office');
    await expect(ui(page).main.getByRole('status').filter({ hasText: `${shared} is now your default address.` })).toBeVisible();
    await expect(ui(page).cards.getByText('Default', { exact: true })).toHaveCount(1);
    await expect(ui(page).add).toBeVisible();
    await expect(ui(page).main.getByText(text.full, { exact: true })).toHaveCount(0);
    expect(storedAddresses(customer.username).map(({ recipientName, isDefault, version }) => ({ recipientName, isDefault, version })))
      .toEqual([{ recipientName: second.recipientName, isDefault: true, version: 1 },
        { recipientName: third.recipientName, isDefault: false, version: 1 }]);
  });

  await test.step('E2E-12-93 removing the second of two equal headings removes exactly that row', async () => {
    const [kept] = storedAddresses(customer.username);
    const intents = watchCommandIntents(page);
    await thirdCard().getByRole('button', { name: 'Edit', exact: true }).click();
    await expect(ui(page).mobile).toHaveValue(third.mobile);
    await ui(page).remove.click();
    const removed = addressResponse(page, 'DELETE');
    await ui(page).remove.click();
    const response = await removed;
    expect(response.status()).toBe(200);
    expect(response.request().url()).toBe(`${apiUrl}${addressesPath}/${third.id}?version=1`);
    expect(response.request().postData()).toBeNull();
    await expect(ui(page).dialog).toBeHidden();
    expect(intents()).toEqual([{ method: 'DELETE', path: `${addressesPath}/${third.id}`, body: null }]);
    await expect(thirdCard()).toHaveCount(0);
    await expect(ui(page).cards).toHaveCount(1);
    await expect(ui(page).cards).toContainText(second.mobile);
    expect(storedAddresses(customer.username)).toEqual([kept]);
  });

  await test.step('E2E-12-07 removing the final address restores the empty state; removals were not counted', async () => {
    await remove(page, shared);
    for (const reload of [false, true]) {
      if (reload) await page.reload();
      await expect(ui(page).main.getByText('No saved addresses yet.', { exact: true })).toBeVisible();
      await expect(ui(page).main.getByText('0 of 3', { exact: true })).toBeVisible();
    }
    expect(storedAddresses(customer.username)).toEqual([]);
    expect(storedAddressChanges(customer.username)).toHaveLength(5);
    expect(dialogs).toEqual([]);
  });

  await test.step('E2E-12-15 an anonymous book read is refused', async () => {
    expect((await request.get(`${apiUrl}${addressesPath}`)).status()).toBe(401);
  });
});

test('E2E-12-16 keyboard labels, modal trap, default promotion, removal confirmation and return focus', t7, async ({ page }) => {
  const customer = await registerByApi(page.request);
  await openAddresses(page, customer);
  await tabTo(page, ui(page).add);
  const focusAppearance = await ui(page).add.evaluate((element) => {
    const style = getComputedStyle(element);
    return { visible: element.matches(':focus-visible'), outline: style.outlineStyle,
      width: style.outlineWidth, colour: style.outlineColor };
  });
  expect(focusAppearance.visible).toBe(true);
  expect(focusAppearance.outline).not.toBe('none');
  expect(Number.parseFloat(focusAppearance.width)).toBeGreaterThanOrEqual(2);
  expect(focusAppearance.colour).toBe('rgb(227, 155, 46)');
  await page.keyboard.press('Enter');
  await expect(ui(page).dialog).toBeVisible();
  const addHeading = ui(page).dialog.getByRole('heading');
  await expect(addHeading).toHaveCount(1);
  await expect(addHeading).toBeVisible();
  const addTitle = (await addHeading.innerText()).trim();
  expect(addTitle).not.toBe('');
  await expect(ui(page).dialog).toHaveAccessibleName(addTitle);
  expect(await ui(page).dialog.evaluate((dialog) => dialog.contains(document.activeElement)), 'opening moves focus into the modal').toBe(true);
  const fields = [ui(page).label, ui(page).name, ui(page).mobile, ui(page).address, ui(page).city];
  const labels = ['Label', 'Name', 'Mobile', 'Address', 'City'];
  const value = syntheticAddress({ label: 'Keyboard Home' });
  const values = [value.label!, value.recipientName, value.mobile, value.addressLine, value.city];
  for (let index = 0; index < fields.length; index++) {
    const field = fields[index];
    await expect(field).toBeVisible();
    const expectedLabel = labels[index];
    expect(await field.evaluate((element, name) => Array.from((element as HTMLInputElement).labels ?? [])
      .some((label) => label.textContent?.trim() === name), expectedLabel), 'expected copy is associated with the input').toBe(true);
    await expect(ui(page).dialog.locator('label').filter({ hasText: new RegExp(`^\\s*${expectedLabel}\\s*$`) })).toBeVisible();
    await tabTo(page, field);
    await page.keyboard.type(values[index]);
  }
  for (const key of ['Tab', 'Shift+Tab']) {
    for (let step = 0; step < 12; step++) {
      await page.keyboard.press(key);
      expect(await ui(page).dialog.evaluate((dialog) => dialog.contains(document.activeElement)), `${key} focus stays in modal`).toBe(true);
    }
  }
  await tabTo(page, ui(page).save);
  const saved = addressResponse(page, 'POST');
  await page.keyboard.press('Enter');
  expect((await saved).status()).toBe(201);
  await expect(ui(page).add).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(ui(page).dialog).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(ui(page).dialog).toBeHidden();
  await expect(ui(page).add).toBeFocused();
  await tabTo(page, card(page, 'Keyboard Home').getByRole('button', { name: 'Edit', exact: true }));
  await page.keyboard.press('Enter');
  await expect(ui(page).dialog).toBeVisible();
  const editHeading = ui(page).dialog.getByRole('heading');
  await expect(editHeading).toHaveCount(1);
  await expect(editHeading).toBeVisible();
  const editTitle = (await editHeading.innerText()).trim();
  expect(editTitle).not.toBe('');
  await expect(ui(page).dialog).toHaveAccessibleName(editTitle);
  await page.keyboard.press('Escape');
  await expect(card(page, 'Keyboard Home').getByRole('button', { name: 'Edit', exact: true })).toBeFocused();

  await tabTo(page, ui(page).add);
  await page.keyboard.press('Enter');
  const second = syntheticAddress({ label: 'Keyboard Office' });
  const secondValues = [second.label!, second.recipientName, second.mobile, second.addressLine, second.city];
  for (let index = 0; index < fields.length; index++) {
    await tabTo(page, fields[index]);
    await page.keyboard.type(secondValues[index]);
  }
  await expect(ui(page).makeDefault).toBeEnabled();
  await expect(ui(page).makeDefault).not.toBeChecked();
  await tabTo(page, ui(page).save);
  const created = addressResponse(page, 'POST');
  await page.keyboard.press('Enter');
  expect((await created).status()).toBe(201);
  await expect(ui(page).dialog).toBeHidden();
  await expect(ui(page).add).toBeFocused();

  const officeEdit = card(page, 'Keyboard Office').getByRole('button', { name: 'Edit', exact: true });
  await tabTo(page, officeEdit);
  await page.keyboard.press('Enter');
  await tabTo(page, ui(page).makeDefault);
  await page.keyboard.press('Space');
  await expect(ui(page).makeDefault).toBeChecked();
  await tabTo(page, ui(page).save);
  const promoted = addressResponse(page, 'PUT');
  await page.keyboard.press('Enter');
  expect((await promoted).status()).toBe(200);
  await expect(ui(page).dialog).toBeHidden();
  await expect(officeEdit).toBeFocused();
  await expect(card(page, 'Keyboard Office').getByText('Default', { exact: true })).toBeVisible();
  await expect(card(page, 'Keyboard Home').getByText('Default', { exact: true })).toHaveCount(0);

  const intents = watchCommandIntents(page);
  let commands = intents();
  await page.keyboard.press('Enter');
  await tabTo(page, ui(page).remove);
  await page.keyboard.press('Enter');
  await expect(ui(page).dialog.getByText('Remove this address?', { exact: true })).toBeVisible();
  await tabTo(page, ui(page).keep);
  await page.keyboard.press('Enter');
  await expect(ui(page).dialog.getByText('Remove this address?', { exact: true })).toHaveCount(0);
  await expect(ui(page).dialog).toBeVisible();
  commands = intents();
  expect(commands).toEqual([]);
  await tabTo(page, ui(page).remove);
  await page.keyboard.press('Enter');
  await expect(ui(page).dialog.getByText('Remove this address?', { exact: true })).toBeVisible();
  await tabTo(page, ui(page).remove);
  const deleted = addressResponse(page, 'DELETE');
  await page.keyboard.press('Enter');
  expect((await deleted).status()).toBe(200);
  await expect(ui(page).dialog).toBeHidden();
  await expect(card(page, 'Keyboard Office')).toHaveCount(0);
  await expect(card(page, 'Keyboard Home').getByText('Default', { exact: true })).toBeVisible();
  await page.keyboard.press('Tab');
  await tabTo(page, ui(page).add);
  commands = intents();
  expect(commands.map(({ method }) => method)).toEqual(['DELETE']);
  expect(storedAddresses(customer.username)).toHaveLength(1);
  expect(storedAddressChanges(customer.username)).toHaveLength(3);
});

test('E2E-12-17 addresses and dialogs, also with maximum-length and Bengali text, fit 375px and 1280px with 44px targets', t7,
  async ({ page, request }) => {
    const api = await seeded(request, ['Home', 'Office']);
    await openAddresses(page, api.user);
    async function expectTarget(target: Locator): Promise<void> {
      await expect(target).toBeVisible();
      const box = await target.boundingBox();
      expect(box).not.toBeNull();
      expect(box!.width).toBeGreaterThanOrEqual(44);
      expect(box!.height).toBeGreaterThanOrEqual(44);
    }
    async function expectDialogTargets(): Promise<void> {
      const view = ui(page);
      for (const field of [view.label, view.name, view.mobile, view.address, view.city]) await expectTarget(field);
      for (const button of await view.dialog.getByRole('button').all()) await expectTarget(button);
      // The associated clickable label supplies the checkbox hit area; its small glyph need not be 44px.
      const defaultLabel = view.dialog.locator('label').filter({ hasText: /^\s*Default address\s*$/ });
      expect(await view.makeDefault.evaluate((element) => Array.from((element as HTMLInputElement).labels ?? [])
        .some((label) => label.textContent?.trim() === 'Default address'))).toBe(true);
      await expectTarget(defaultLabel);
    }

    await test.step('layout and action targets with two addresses', async () => {
      for (const width of [375, 1280]) {
        await page.setViewportSize({ width, height: 900 });
        await page.reload();
        await expect(ui(page).cards).toHaveCount(2);
        await expectTarget(ui(page).add);
        expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
        const boxes = await ui(page).cards.evaluateAll((cards) => cards.map((element) => {
          const { x, y, width, height } = element.getBoundingClientRect();
          return { x, y, width, height };
        }));
        expect(boxes).toHaveLength(2);
        const addBox = (await ui(page).add.boundingBox())!;
        if (width === 375) {
          expect(boxes[0].x).toBe(boxes[1].x);
          expect(boxes[1].y).toBeGreaterThanOrEqual(boxes[0].y + boxes[0].height);
          expect(addBox.y).toBeGreaterThanOrEqual(boxes[1].y + boxes[1].height);
        } else {
          expect(boxes[0].y).toBe(boxes[1].y);
          expect(addBox.y).toBe(boxes[1].y);
        }
        for (const button of await ui(page).cards.getByRole('button', { name: 'Edit', exact: true }).all()) await expectTarget(button);
        await ui(page).add.click();
        await expectDialogTargets();
        await expect(ui(page).makeDefault).toBeEnabled();
        await ui(page).dialog.locator('label').filter({ hasText: /^\s*Default address\s*$/ }).click();
        await expect(ui(page).makeDefault).toBeChecked();
        await ui(page).cancel.click();
        await edit(page, 'Office');
        expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
        await expectDialogTargets();
        await ui(page).remove.click();
        await expect(ui(page).dialog.getByText('Remove this address?', { exact: true })).toBeVisible();
        await expectTarget(ui(page).keep);
        await expectTarget(ui(page).remove);
        await ui(page).keep.click();
        await ui(page).cancel.click();
      }
      expect(storedAddressChanges(api.user.username)).toHaveLength(2);
    });

    await test.step('E2E-12-72 maximum-length unbroken and Bengali text fits cards and edit dialogs', async () => {
      const value = syntheticAddress({ label: 'H'.repeat(40), recipientName: 'ক'.repeat(100),
        addressLine: `Road${'ব'.repeat(196)}`, city: 'C'.repeat(60) });
      await add(page, value);
      for (const width of [375, 1280]) {
        await page.setViewportSize({ width, height: 900 });
        await page.reload();
        const savedCard = card(page, value.label!);
        await expect(savedCard).toContainText(value.recipientName);
        await expect(savedCard).toContainText(value.addressLine);
        await expect(savedCard).toContainText(value.city);
        expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
        expect(await savedCard.evaluate((element) => element.scrollWidth <= element.clientWidth), 'long values must fit their card').toBe(true);
        await edit(page, value.label!);
        const view = ui(page);
        for (const [field, expectedValue] of [[view.label, value.label!], [view.name, value.recipientName],
          [view.address, value.addressLine], [view.city, value.city]] as const) await expect(field).toHaveValue(expectedValue);
        expect(await view.dialog.evaluate((element) => element.scrollWidth <= element.clientWidth), 'dialog content must fit its width').toBe(true);
        expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
        await view.cancel.click();
      }
      expect(storedAddresses(api.user.username)[2]).toMatchObject({ label: value.label, recipientName: value.recipientName,
        addressLine: value.addressLine, city: value.city });
      expect(storedAddressChanges(api.user.username)).toHaveLength(3);
    });
  });

test('E2E-12-06 E2E-12-55 an outdated tab gets STALE_UPDATE on save and on removal; Reload restores the current address', {
  tag: ['@chrome-only', ...t6, '@t12-T5'],
}, async ({ page, context, request }) => {
  const api = await seeded(request, ['Home']);
  await openAddresses(page, api.user);

  await test.step('E2E-12-06 a stale save is refused; Reload restores current fields and version', async () => {
    const other = await context.newPage();
    await other.goto('/account/addresses');
    await expect(card(other, 'Home')).toBeVisible();
    await edit(page, 'Home');
    await edit(other, 'Home');
    await ui(other).city.fill('Latest City');
    await save(other, 'PUT');
    await other.close();
    await ui(page).city.fill('Stale City');
    const refusal = await captureAddressJson<{ code: string }>(page, 'PUT',
      `${addressesPath}/${storedAddresses(api.user.username)[0].id}`, 409);
    const refused = addressResponse(page, 'PUT');
    await ui(page).save.click();
    expect((await refused).status()).toBe(409);
    expect((await refusal()).code).toBe('STALE_UPDATE');
    await expect(ui(page).dialog.getByRole('alert').filter({ hasText: text.stale })).toBeVisible();
    await expect(ui(page).city).toHaveValue('Stale City');
    await ui(page).dialog.getByRole('button', { name: 'Reload', exact: true }).click();
    await expect(ui(page).city).toHaveValue('Latest City');
    await expect(ui(page).dialog.getByText(text.stale, { exact: true })).toHaveCount(0);
    await ui(page).city.fill('After Reload');
    await save(page, 'PUT');
    expect(storedAddresses(api.user.username)[0]).toMatchObject({ city: 'After Reload', version: 2 });
  });

  await test.step('E2E-12-55 a stale removal never removes a newer edit', async () => {
    await edit(page, 'Home');
    const home = (await api.book()).items[0];
    await expectAddressBook(await api.update(home.id, addressEdit(home, { city: 'Newer City' })));
    await ui(page).remove.click();
    const refusal = await captureAddressJson<{ code: string }>(page, 'DELETE',
      `${addressesPath}/${home.id}?version=${home.version}`, 409);
    const response = addressResponse(page, 'DELETE');
    await ui(page).remove.click();
    expect((await response).status()).toBe(409);
    expect((await refusal()).code).toBe('STALE_UPDATE');
    await expect(ui(page).dialog.getByRole('alert').filter({ hasText: text.stale })).toBeVisible();
    expect(storedAddresses(api.user.username)[0]).toMatchObject({ city: 'Newer City', version: 3 });
    await ui(page).dialog.getByRole('button', { name: 'Reload', exact: true }).click();
    await expect(ui(page).city).toHaveValue('Newer City');
    await ui(page).remove.click();
    const removed = addressResponse(page, 'DELETE');
    await ui(page).remove.click();
    expect((await removed).status()).toBe(200);
    await expect(ui(page).dialog).toBeHidden();
    expect(storedAddresses(api.user.username)).toEqual([]);
  });
});

test('E2E-12-08 a closing account keeps a readable book, refuses an open Add and offers no changes', {
  tag: ['@chrome-only', ...t6, '@t12-T5', '@cross-11-12'],
}, async ({ page, request }) => {
  const api = await seeded(request, ['Home', 'Office']);
  const before = storedAddresses(api.user.username);
  const changes = storedAddressChanges(api.user.username);
  await openAddresses(page, api.user);

  await test.step('E2E-12-53 an Add refused after closure begins closes the dialog and focuses the warning', async () => {
    await ui(page).add.click();
    await fill(page, syntheticAddress({ label: 'New Home' }));
    setAccountState(api.user.username, 'CLOSURE_REQUESTED');
    const refusal = await captureAddressJson<{ code: string }>(page, 'POST', addressesPath, 409);
    const response = addressResponse(page, 'POST');
    await ui(page).save.click();
    expect((await response).status()).toBe(409);
    expect((await refusal()).code).toBe('ACCOUNT_CLOSING');
    await expectReadOnly(page);
    await expect(ui(page).main.getByRole('status').filter({ hasText: text.closing })).toBeFocused();
    expect(storedAddresses(api.user.username)).toEqual(before);
    expect(storedAddressChanges(api.user.username)).toEqual(changes);
  });

  await test.step('E2E-12-08 after a reload the book is readable and offers no changes', async () => {
    await page.reload();
    await expectReadOnly(page);
    await expect(ui(page).main.getByRole('status').filter({ hasText: text.closing })).not.toBeFocused();
    await expect(ui(page).cards).toHaveCount(2);
    await expect(card(page, 'Home')).toContainText(before[0].addressLine);
    expect((await api.book()).accountState).toBe('CLOSURE_REQUESTED');
    expect(storedAddresses(api.user.username)).toEqual(before);
  });
});

test('E2E-12-20 exhausted changes close the dialog with one warning, refresh the allowance and still allow removal', {
  tag: ['@chrome-only', ...t5],
}, async ({ page, request }) => {
  assertAwayFromDhakaPeriodStart();
  const api = await seeded(request, ['Home', 'Office']);
  for (const city of ['Change Three', 'Change Four']) {
    const home = (await api.book()).items[0];
    await expectAddressBook(await api.update(home.id, addressEdit(home, { city })));
  }
  await openAddresses(page, api.user);
  const warning = ui(page).main.getByRole('status').filter({ hasText: text.limit });

  await test.step('E2E-12-65 an allowance gone stale in another tab refuses an Add and is refreshed', async () => {
    await ui(page).add.click();
    await expectNotice(page, await api.book());
    await fill(page, syntheticAddress({ label: 'Refused Add' }));
    const home = (await api.book()).items[0];
    await expectAddressBook(await api.update(home.id, addressEdit(home, { city: 'Change Five' })));
    const refusal = await captureAddressJson<{ code: string }>(page, 'POST', addressesPath, 409);
    await save(page, 'POST', 409);
    expect((await refusal()).code).toBe('ADDRESS_CHANGE_LIMIT_REACHED');
    await expect(warning).toBeFocused();
    await expect(card(page, 'Home')).toContainText('Change Five');
    await expect(card(page, 'Refused Add')).toHaveCount(0);
    await ui(page).add.click();
    await expectNotice(page, await api.book());
    await expect(ui(page).save).toBeEnabled();
    await ui(page).cancel.click();
  });

  await test.step('E2E-12-20 a refused edit closes the dialog with one focused warning', async () => {
    const before = storedAddresses(api.user.username);
    await edit(page, 'Home');
    await expectNotice(page, await api.book());
    await expect(ui(page).save).toBeEnabled();
    await ui(page).city.fill('Refused City');
    const refusal = await captureAddressJson<{ code: string }>(page, 'PUT', `${addressesPath}/${before[0].id}`, 409);
    await save(page, 'PUT', 409);
    expect((await refusal()).code).toBe('ADDRESS_CHANGE_LIMIT_REACHED');
    await expect(warning).toHaveCount(1);
    await expect(warning).toBeFocused();
    expect(storedAddresses(api.user.username)).toEqual(before);
    await expect(card(page, 'Home')).toContainText('Change Five');
    await expect(ui(page).cards.getByRole('button', { name: 'Edit', exact: true })).toHaveCount(2);
  });

  await test.step('removal is still allowed', async () => {
    await remove(page, 'Office');
    await expect(warning).toHaveCount(0);
    await expect(ui(page).add).toBeVisible();
    await page.reload();
    await expect(ui(page).cards).toHaveCount(1);
    await remove(page, 'Home');
    await expect(ui(page).main.getByText('No saved addresses yet.', { exact: true })).toBeVisible();
    expect(storedAddressChanges(api.user.username)).toHaveLength(5);
  });
});

test('E2E-12-60 E2E-12-54 E2E-12-57 lost create, edit and delete responses are retried without a second row, change or missing default', {
  tag: ['@chrome-only', ...t6],
}, async ({ page, request }) => {
  const api = await AddressApi.register(request);
  await openAddresses(page, api.user);

  await test.step('E2E-12-57 a lost create retries the same id as 200; a later Add gets a fresh id', async () => {
    const { attempts, stop } = await loseFirstResponse(page, 'POST');
    await ui(page).add.click();
    await fill(page, syntheticAddress({ label: 'Lost Home' }));
    await ui(page).save.click();
    await expect(ui(page).dialog.getByRole('alert').filter({ hasText: text.generic })).toBeVisible();
    expect(storedAddresses(api.user.username)).toHaveLength(1);
    await save(page, 'POST', 200);
    expect(attempts.map(({ status }) => status)).toEqual([201, 200]);
    expect(JSON.parse(attempts[0].body!)).toEqual(JSON.parse(attempts[1].body!));
    expect(storedAddressChanges(api.user.username)).toHaveLength(1);
    await add(page, syntheticAddress({ label: 'Next Home' }));
    expect(JSON.parse(attempts[2].body!).id).not.toBe(JSON.parse(attempts[0].body!).id);
    expect(storedAddresses(api.user.username)).toHaveLength(2);
    expect(storedAddressChanges(api.user.username)).toHaveLength(2);
    await stop();
  });

  const [home, office] = storedAddresses(api.user.username);
  const edited = { ...office, city: 'Persisted City', version: office.version + 1 };
  const intents = watchCommandIntents(page);

  await test.step('E2E-12-60 a lost edit is retried without a second change', async () => {
    const expectedEdit = [home, edited];
    const { attempts: edits, stop } = await loseFirstResponse(page, 'PUT');
    await edit(page, 'Next Home');
    await ui(page).city.fill('Persisted City');
    await ui(page).save.click();
    await expect(ui(page).dialog.getByRole('alert').filter({ hasText: text.generic })).toBeVisible();
    expect(storedAddresses(api.user.username)).toEqual(expectedEdit);
    expect(storedAddressChanges(api.user.username)).toHaveLength(3);
    await save(page, 'PUT');
    expect(edits.map(({ status }) => status)).toEqual([200, 200]);
    for (const attempt of edits) {
      expect(attempt.url).toBe(`${apiUrl}${addressesPath}/${office.id}`);
      expect(JSON.parse(attempt.body!)).toEqual(addressEdit(office, { city: 'Persisted City' }));
    }
    expect(storedAddresses(api.user.username)).toEqual(expectedEdit);
    expect(storedAddressChanges(api.user.username)).toHaveLength(3);
    await stop();
  });

  await test.step('E2E-12-54 a lost delete is retried; its 404 is quiet and the default is kept', async () => {
    const { attempts: deletes, stop } = await loseFirstResponse(page, 'DELETE');
    await edit(page, 'Lost Home');
    await ui(page).remove.click();
    await ui(page).remove.click();
    await expect(ui(page).dialog.getByRole('alert').filter({ hasText: text.generic })).toBeVisible();
    const expectedDelete = [{ ...edited, isDefault: true, version: edited.version + 1 }];
    expect(storedAddresses(api.user.username)).toEqual(expectedDelete);
    expect(storedAddressChanges(api.user.username)).toHaveLength(3);
    // The confirmation may remain open or reset after a transport error; either way the User confirms explicitly.
    if (!await ui(page).keep.isVisible()) await ui(page).remove.click();
    const retried = addressResponse(page, 'DELETE');
    await ui(page).remove.click();
    expect((await retried).status()).toBe(404);
    await expect(ui(page).dialog).toBeHidden();
    expect(deletes.map(({ status }) => status)).toEqual([200, 404]);
    for (const attempt of deletes) {
      expect(attempt.url).toBe(`${apiUrl}${addressesPath}/${home.id}?version=${home.version}`);
      expect(attempt.body).toBeNull();
    }
    await stop();
    expect(intents().map(({ method, path }) => ({ method, path }))).toEqual([
      { method: 'PUT', path: `${addressesPath}/${office.id}` },
      { method: 'PUT', path: `${addressesPath}/${office.id}` },
      { method: 'DELETE', path: `${addressesPath}/${home.id}` },
      { method: 'DELETE', path: `${addressesPath}/${home.id}` },
    ]);
    for (const reload of [false, true]) {
      if (reload) await page.reload();
      await expect(ui(page).cards).toHaveCount(1);
      await expect(card(page, 'Lost Home')).toHaveCount(0);
      await expect(card(page, 'Next Home').getByText('Default', { exact: true })).toBeVisible();
      for (const field of [edited.recipientName, edited.mobile, edited.addressLine, edited.city]) {
        await expect(card(page, 'Next Home')).toContainText(field);
      }
      await expect(ui(page).main.getByRole('alert')).toHaveCount(0);
      expect(storedAddresses(api.user.username)).toEqual(expectedDelete);
      expect(storedAddressChanges(api.user.username)).toHaveLength(3);
    }
    expect(intents()).toHaveLength(4);
  });
});

test('E2E-12-75 E2E-12-68 a revoked session rejects Save, announces expiry and shows neither the draft nor the saved address of the old account to the next one', {
  tag: ['@chrome-only', ...t6],
}, async ({ page, request }) => {
  const previous = await seeded(request, ['Previous Home']);
  const next = await registerByApi(request);
  const before = storedAddresses(previous.user.username);
  const changes = storedAddressChanges(previous.user.username);
  const [saved] = before;
  const value = syntheticAddress({ label: 'Expired Private Draft', city: 'Expired Draft City' });
  await openAddresses(page, previous.user);
  await expect(card(page, 'Previous Home')).toContainText(saved.mobile);
  await ui(page).add.click();
  await fill(page, value);
  const commands = watchCommands(page);

  await test.step('E2E-12-75 the revoked session refuses Save and announces expiry', async () => {
    // Revoke the browser's actual refresh-cookie session through the ordinary logout API,
    // while its page still holds the old access token and unsaved form in memory.
    const { csrfToken } = await (await page.request.get(`${apiUrl}/api/auth/csrf`)).json() as { csrfToken: string };
    expect((await page.request.post(`${apiUrl}/api/auth/logout`, { headers: { 'X-XSRF-TOKEN': csrfToken } })).status()).toBe(204);
    const refreshRequests: Request[] = [];
    const refreshes: Response[] = [];
    page.on('request', (call) => {
      if (call.url() === `${apiUrl}/api/auth/refresh` && call.method() === 'POST') refreshRequests.push(call);
    });
    page.on('response', (response) => {
      if (response.url() === `${apiUrl}/api/auth/refresh` && response.request().method() === 'POST') refreshes.push(response);
    });
    const unauthorized = page.waitForResponse((response) => response.url() === `${apiUrl}${addressesPath}`
      && response.request().method() === 'POST');
    await ui(page).save.click();
    expect((await unauthorized).status()).toBe(401);
    await expect(page).toHaveURL('/sign-in');
    await expect(page.getByRole('status').filter({ hasText: 'Your session has expired. Please sign in again.' })).toBeFocused();
    expect(refreshRequests).toHaveLength(1);
    expect(refreshes.map((response) => response.status())).toEqual([204]);
    expect(commands).toHaveLength(1);
    expect(commands[0].method).toBe('POST');
    expect(storedAddresses(previous.user.username)).toEqual(before);
    expect(storedAddressChanges(previous.user.username)).toEqual(changes);
    await expect(ui(page).dialog).toBeHidden();
  });

  await test.step('E2E-12-68 the next account on the same document sees nothing of the old one', async () => {
    // Sign in and navigate in the same document, so a full reload cannot hide stale client state.
    await page.getByLabel('Mobile, email or username', { exact: true }).fill(next.username);
    await page.getByLabel('Password', { exact: true }).fill(next.password);
    await page.getByRole('button', { name: 'Sign in', exact: true }).click();
    await expect(page).toHaveURL('/account');
    await page.getByRole('link', { name: 'Addresses', exact: true }).click();
    await expect(ui(page).main.getByText('No saved addresses yet.', { exact: true })).toBeVisible();
    await expect(ui(page).cards).toHaveCount(0);
    await expect(card(page, 'Previous Home')).toHaveCount(0);
    for (const privateValue of [value.label!, value.recipientName, value.mobile, value.addressLine, value.city,
      saved.label!, saved.recipientName, saved.mobile, saved.addressLine]) {
      await expect(page.locator('body')).not.toContainText(privateValue);
    }
    await ui(page).add.click();
    for (const [field, oldValue] of [[ui(page).label, value.label!], [ui(page).name, value.recipientName],
      [ui(page).mobile, value.mobile], [ui(page).address, value.addressLine], [ui(page).city, value.city]] as const) {
      await expect(field).not.toHaveValue(oldValue);
    }
    await ui(page).cancel.click();
    expect(commands).toHaveLength(1);
    expect(storedAddresses(previous.user.username)).toEqual(before);
    expect(storedAddressChanges(previous.user.username)).toEqual(changes);
    expect(storedAddresses(next.username)).toEqual([]);
    expect(storedAddressChanges(next.username)).toEqual([]);
  });
});

test('E2E-12-67 address values never enter URLs, console, storage, history state or API logs', { tag: t6 }, async ({ page, request }) => {
  const api = await AddressApi.register(request);
  const value = syntheticAddress({ label: `Private Label ${api.user.username}`, city: `Private City ${api.user.username}` });
  const edited = syntheticAddress({ label: `Edited Label ${api.user.username}`, city: `Edited City ${api.user.username}` });
  const privateValues = [value, edited].flatMap((address) => [address.label!, address.recipientName,
    address.mobile, address.addressLine, address.city]);
  const urls: string[] = [];
  const consoleLines: string[] = [];
  const snapshots: string[] = [];
  const accessTokens = new Set<string>();
  page.on('request', (call) => {
    urls.push(urlScanText(call.url()));
    const token = call.headers().authorization?.replace(/^Bearer /, '');
    if (token) accessTokens.add(token);
  });
  page.on('framenavigated', (frame) => urls.push(urlScanText(frame.url())));
  page.on('console', (message) => consoleLines.push(message.text()));
  page.on('pageerror', (error) => consoleLines.push(error.message));
  const snapshot = async () => snapshots.push(...await page.evaluate(() => [JSON.stringify({ ...localStorage }),
    JSON.stringify({ ...sessionStorage }), JSON.stringify(history.state)]));
  await openAddresses(page, api.user);
  await ui(page).add.click();
  await fill(page, value);
  await snapshot(); // Capture unsaved Add data before a close/reload could clear leaked values.
  await save(page);
  await expect(card(page, value.label!)).toBeVisible();
  await snapshot();
  await edit(page, value.label!);
  await fill(page, edited);
  await snapshot(); // Scan every exact edited value while the draft is open.
  await save(page, 'PUT');
  await expect(card(page, edited.label!)).toBeVisible();
  await snapshot();
  await page.reload();
  await expect(card(page, edited.label!)).toBeVisible();
  await snapshot();
  expect(accessTokens.size, 'the page must have sent a token to scan for').toBeGreaterThanOrEqual(1);
  const log = readFileSync(apiLogPath, 'utf8');
  expect(log).toContain('"message":"HTTP response status=');
  const surfaces = { URLs: urls.join('\n'), console: consoleLines.join('\n'), storage: snapshots.join('\n'),
    'API log': log };
  // Credentials are scanned with the address values (E2E-12-13); a failure never prints a value.
  const secrets = [...privateValues, api.user.password, api.user.email, api.user.mobile, ...accessTokens].flatMap(encodedForms);
  for (const [surface, content] of Object.entries(surfaces)) {
    expect(secrets.filter((secret) => content.includes(secret)).length, `private values in ${surface}`).toBe(0);
  }
});
