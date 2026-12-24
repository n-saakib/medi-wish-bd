// @vitest-environment jsdom
import { createElement } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { AddressBook } from '../src/account/AddressBook';
import { restoredCustomer } from './fakeApi';
import { createSessionSource, renderWithSession, unmountAll } from './renderWithSession';
vi.mock('next/navigation', () => ({ useRouter: () => ({ replace: vi.fn() }), usePathname: () => '/account/addresses' }));
beforeEach(() => { Object.defineProperty(HTMLDialogElement.prototype, 'showModal', { configurable: true, value() { this.setAttribute('open', ''); } }); Object.defineProperty(HTMLDialogElement.prototype, 'close', { configurable: true, value() { this.removeAttribute('open'); } }); });
afterEach(unmountAll);
const saved = { id: '4c1f6f1e-6f3c-4a9e-9d62-0b8f7f3b2a11', label: 'Home', recipientName: 'Rahim Uddin', mobile: '01711000000', addressLine: 'House 12, Road 5', city: 'Dhaka', isDefault: true, version: 0 };
const emptyBook = { accountState: 'ACTIVE', limit: 3, changeAllowance: { perWeek: 7, perMonth: 12, remainingThisWeek: 2, remainingThisMonth: 6 }, items: [] as typeof saved[] };
async function mount(answer: (method: string, body: string) => Response | Promise<Response>) {
  const calls: { path: string; method: string; body: string }[] = [];
  const source = createSessionSource({ restoreSession: vi.fn().mockResolvedValue(restoredCustomer), authenticatedFetch: async (path, init, read) => { const call = { path, method: String(init.method), body: String(init.body ?? '') }; calls.push(call); return read(await answer(call.method, call.body)); } });
  return { view: await renderWithSession(createElement(AddressBook), source), calls };
}
async function click(view: HTMLElement, text: string) { const { act } = await import('react'); await act(async () => { const button = [...view.querySelectorAll('button')].find((element) => element.textContent === text); if (!button) throw new Error(`Missing ${text}`); button.click(); }); }
async function fill(view: HTMLElement) { const { setInputValue } = await import('./renderWithSession'); for (const [field, value] of Object.entries({ label: 'Home', recipientName: 'Rahim Uddin', mobile: '01711000000', addressLine: 'House 12, Road 5', city: 'Dhaka' })) setInputValue(view, `#address-${field}`, value); }
async function save(view: HTMLElement) { const { act } = await import('react'); await act(async () => view.querySelector('dialog form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }))); }
it('announces server allowance every opening; first default is fixed and invalid fields send nothing', async () => {
  const { view, calls } = await mount(() => Response.json(emptyBook));
  expect(view.textContent).toContain('No saved addresses yet.');
  expect(view.querySelector('button.empty-slot')?.textContent).toBe('Add address');
  await click(view, 'Add address');
  const input = (field: string) => view.querySelector<HTMLInputElement>(`#address-${field}`)!;
  expect(['label', 'recipientName', 'mobile', 'addressLine', 'city'].map((field) => input(field).maxLength)).toEqual([40, 100, 11, 200, 60]);
  expect([input('label').placeholder, input('addressLine').placeholder]).toEqual(['Home, Office…', 'House, road, area']);
  expect(input('mobile').getAttribute('inputmode')).toBe('numeric');
  expect(view.textContent).not.toContain('+880');
  expect(view.querySelector('dialog')?.getAttribute('aria-describedby')).toBe('address-change-notice');
  expect(view.querySelector('#address-change-notice')?.textContent).toContain('7 per week (Mon–Sun) and 12 per calendar month');
  expect(view.querySelector('#address-change-notice')?.textContent).toContain('Left: 2 this week, 6 this month.');
  const checkbox = view.querySelector<HTMLInputElement>('input[type=checkbox]')!; expect(checkbox.checked).toBe(true); expect(checkbox.disabled).toBe(true);
  await save(view); expect(view.querySelector('[aria-invalid=true]')).not.toBeNull(); expect(calls).toHaveLength(1);
  await click(view, 'Cancel'); await click(view, 'Add address'); expect(view.querySelector('#address-change-notice')?.textContent).toContain('Left: 2 this week, 6 this month.');
});
it('uses returned cap, list order and closing read-only state', async () => {
  const { view } = await mount(() => Response.json({ ...emptyBook, accountState: 'CLOSURE_REQUESTED', limit: 2, items: [saved, { ...saved, id: '4c1f6f1e-6f3c-4a9e-9d62-0b8f7f3b2a12', label: 'Office', isDefault: false }] }));
  expect(view.textContent).toContain('2 of 2'); expect([...view.querySelectorAll('article strong')].map((element) => element.textContent)).toEqual(['Home', 'Office']); expect(view.querySelector('button')).toBeNull(); expect(document.activeElement?.getAttribute('role')).not.toBe('status');
});
it('retries the same create id after a lost response and gets a new id on the next Add', async () => {
  let posts = 0;
  const { view, calls } = await mount((method) => { if (method === 'GET') return Response.json(emptyBook); posts++; if (posts === 1) return Promise.reject(new Error('network')); return Response.json({ ...emptyBook, items: [saved] }); });
  const { setInputValue } = await import('./renderWithSession');
  await click(view, 'Add address'); await fill(view);
  // Typed in Bengali digits: the field shows and the request sends the Latin ones.
  setInputValue(view, '#address-mobile', '০১৯১২৩৪৫৬৭৮'); expect(view.querySelector<HTMLInputElement>('#address-mobile')?.value).toBe('01912345678');
  await save(view); expect(view.querySelector('dialog')).not.toBeNull(); expect(JSON.parse(calls[1].body).mobile).toBe('01912345678'); await save(view); expect(view.querySelector('dialog')).toBeNull();
  const first = JSON.parse(calls[1].body).id; expect(JSON.parse(calls[2].body).id).toBe(first);
  await click(view, 'Add address'); await fill(view); await save(view); expect(JSON.parse(calls[3].body).id).not.toBe(first);
});
for (const code of ['ADDRESS_BOOK_FULL', 'ADDRESS_CHANGE_LIMIT_REACHED', 'ID_CONFLICT', 'NOT_FOUND', 'ACCOUNT_CLOSING']) {
  it(`closes and recovers the book after ${code}`, async () => {
    const full = [saved, { ...saved, id: '4c1f6f1e-6f3c-4a9e-9d62-0b8f7f3b2a12', label: 'Office', isDefault: false }, { ...saved, id: '4c1f6f1e-6f3c-4a9e-9d62-0b8f7f3b2a13', label: 'Shop', isDefault: false }];
    let reads = 0;
    const { view, calls } = await mount((method) => method === 'GET' ? Response.json({ ...emptyBook, items: ++reads > 1 && code === 'ADDRESS_BOOK_FULL' ? full : [saved] }) : Response.json({ code }, { status: code === 'NOT_FOUND' ? 404 : 409 }));
    await click(view, 'Edit'); await save(view);
    expect(view.querySelector('dialog')).toBeNull(); expect(view.textContent).toContain('Home');
    if (code === 'ADDRESS_BOOK_FULL') { expect(view.querySelector('[role=alert]')?.textContent).toBe('This address book is full. Remove an address to add another.'); expect(view.querySelector('button.empty-slot')).toBeNull(); }
    if (code === 'NOT_FOUND') expect(view.querySelector('[role=alert]')?.textContent).toBe('This could not be found.');
    if (code === 'ADDRESS_CHANGE_LIMIT_REACHED') { expect(view.querySelector('[role=status]')?.textContent).toBe("You've reached the address change limit for this week or month. You can still remove an address."); expect(view.querySelector('button.empty-slot')).not.toBeNull(); }
    if (code === 'ID_CONFLICT') expect(view.textContent).toContain('Your earlier save went through.');
    expect(calls.filter((call) => call.method === 'GET')).toHaveLength(code === 'ACCOUNT_CLOSING' ? 1 : 2);
  });
}
it.each([
  ['a network error', () => Promise.reject(new Error('network')), 'The request could not be completed.', 'Cancel'],
  ['a 500', () => Response.json({ code: 'INTERNAL_ERROR' }, { status: 500 }), 'The request could not be completed.', 'Cancel'],
  ['a malformed success answer', () => Response.json({ items: 'none' }, { status: 201 }), 'The service returned an invalid response.', 'Cancel'],
  ['a network error, closed with Escape', () => Promise.reject(new Error('network')), 'The request could not be completed.', 'Escape'],
])('unknown create outcome after %s keeps the draft, reloads on close and blocks another Add until the reload settles', async (_, answer, text, close) => {
  const { deferred } = await import('./fakeApi'); const held = deferred<Response>(); let reads = 0;
  const { view, calls } = await mount((method) => method === 'GET' ? (++reads === 1 ? Response.json(emptyBook) : held.promise) : answer());
  await click(view, 'Add address'); await fill(view); await save(view);
  expect(view.querySelector('dialog [role=alert]')?.textContent).toBe(text); expect(view.querySelector<HTMLInputElement>('#address-city')?.value).toBe('Dhaka');
  const { act } = await import('react');
  if (close === 'Escape') await act(async () => view.querySelector('dialog')!.dispatchEvent(new Event('cancel', { cancelable: true }))); else await click(view, close);
  expect(view.querySelector('dialog')).toBeNull(); expect(view.querySelector('button.empty-slot')).toBeNull(); expect(calls.filter((call) => call.method === 'GET')).toHaveLength(2);
  await act(async () => held.resolve(Response.json({ ...emptyBook, items: [saved] }))); expect(view.textContent).toContain('Home');
});
it('reports ID_CONFLICT on a retried create with an edited draft as the earlier save and rereads once', async () => {
  let posts = 0; let reads = 0;
  const { view, calls } = await mount((method) => {
    if (method === 'GET') return Response.json({ ...emptyBook, items: ++reads === 1 ? [] : [saved] });
    return ++posts === 1 ? Promise.reject(new Error('network')) : Response.json({ code: 'ID_CONFLICT' }, { status: 409 });
  });
  const { setInputValue } = await import('./renderWithSession');
  await click(view, 'Add address'); await fill(view); await save(view); setInputValue(view, '#address-city', 'Unstored Draft'); await save(view);
  expect(calls.map((call) => call.method)).toEqual(['GET', 'POST', 'POST', 'GET']);
  expect(JSON.parse(calls[2].body)).toMatchObject({ id: JSON.parse(calls[1].body).id, city: 'Unstored Draft' });
  expect(view.querySelector('dialog')).toBeNull(); expect(view.querySelector('[role=status]')?.textContent).toBe('Your earlier save went through. Check the address below.');
  expect(view.querySelector('article')?.textContent).toContain('Dhaka'); expect(view.textContent).not.toContain('Unstored Draft');
});
it.each([
  ['403', () => Response.json({ code: 'ACCESS_DENIED', message: 'private' }, { status: 403 }), 'You don’t have permission to do that.'],
  ['a network error', () => Promise.reject(new Error('network')), 'The request could not be completed.'],
  ['a non-JSON 500', () => new Response('private', { status: 500 }), 'The request could not be completed.'],
])('keeps an edit draft after %s and retries the same body on the same address', async (_, answer, text) => {
  let puts = 0;
  const { view, calls } = await mount((method) => method === 'PUT' && ++puts === 1 ? answer() : Response.json({ ...emptyBook, items: [saved] }));
  const { setInputValue } = await import('./renderWithSession');
  await click(view, 'Edit'); setInputValue(view, '#address-city', 'Khulna'); await save(view);
  expect(view.querySelector('dialog [role=alert]')?.textContent).toBe(text); expect(view.textContent).not.toContain('private');
  expect(view.querySelector<HTMLInputElement>('#address-city')?.value).toBe('Khulna');
  await save(view);
  expect(calls[1]).toMatchObject({ method: 'PUT', path: `/api/user/me/addresses/${saved.id}` }); expect(calls[2]).toEqual(calls[1]); expect(view.querySelector('dialog')).toBeNull();
});
it('stale update retains a draft and Reload refreshes its values and version', async () => {
  let reads = 0;
  const { view, calls } = await mount((method) => method === 'GET' ? Response.json({ ...emptyBook, items: [{ ...saved, city: ++reads === 1 ? 'Dhaka' : 'Current City', version: reads - 1 }] }) : Response.json({ code: 'STALE_UPDATE' }, { status: 409 }));
  await click(view, 'Edit'); await save(view); expect(view.querySelector('dialog')).not.toBeNull(); await click(view, 'Reload'); expect(view.querySelector<HTMLInputElement>('#address-city')?.value).toBe('Current City'); await save(view); expect(JSON.parse(calls.at(-1)!.body).version).toBe(1);
});
it('removing the default announces its successor and deleting missing rows is quiet', async () => {
  let missingReads = 0;
  const next = { ...saved, id: '4c1f6f1e-6f3c-4a9e-9d62-0b8f7f3b2a12', label: 'Office' }; let removed = false;
  const { view, calls } = await mount((method) => { if (method === 'DELETE') { removed = true; return Response.json({ ...emptyBook, items: [next] }); } return Response.json({ ...emptyBook, items: removed ? [next] : [saved] }); });
  const { setInputValue } = await import('./renderWithSession');
  await click(view, 'Edit'); setInputValue(view, '#address-city', 'Khulna'); await click(view, 'Remove'); await click(view, 'Keep');
  expect(calls.filter((call) => call.method !== 'GET')).toHaveLength(0);
  expect(view.querySelector('dialog')).not.toBeNull(); expect(view.querySelector<HTMLInputElement>('#address-city')?.value).toBe('Khulna');
  await click(view, 'Remove'); await click(view, 'Remove'); expect(view.textContent).toContain('Office is now your default address.');

  const missing = await mount((method) => method === 'DELETE' ? Response.json({ code: 'NOT_FOUND' }, { status: 404 }) : Response.json({ ...emptyBook, items: missingReads++ ? [] : [saved] }));
  await click(missing.view, 'Edit'); await click(missing.view, 'Remove'); await click(missing.view, 'Remove');
  expect(missing.calls.map((call) => call.method)).toEqual(['GET', 'DELETE', 'GET']);
  expect(missing.view.querySelector('dialog')).toBeNull(); expect(missing.view.querySelector('[role=alert], [role=status]')).toBeNull(); expect(missing.view.textContent).toContain('No saved addresses yet.');
});

it('shows load failures with Reload and bounded dialog failures without losing the draft', async () => {
  const failures = [
    ['403', () => Response.json({ code: 'ACCESS_DENIED' }, { status: 403 }), 'You don’t have permission to do that.'],
    ['500', () => Response.json({ code: 'INTERNAL_ERROR', message: 'private' }, { status: 500 }), 'The request could not be completed.'],
    ['a malformed book', () => Response.json({ ...emptyBook, items: [{ ...saved, isDefault: 'yes' }] }), 'The service returned an invalid response.'],
    ['a network error', () => Promise.reject(new Error('network')), 'The request could not be completed.'],
    ['a non-JSON 500', () => new Response('private', { status: 500 }), 'The request could not be completed.'],
  ] as const;
  let read = 0;
  const { view } = await mount((method) => method === 'GET' ? failures[read++]?.[1]() ?? Response.json(emptyBook) : Response.json({ code: 'INTERNAL_ERROR', message: 'private' }, { status: 500 }));
  for (const [name, , text] of failures) {
    const alert = view.querySelector('[role=alert]');
    expect(alert?.textContent, name).toBe(text); expect(document.activeElement, name).toBe(alert);
    expect(view.querySelector('article'), name).toBeNull(); expect(view.querySelector('button.empty-slot'), name).toBeNull();
    await click(view, 'Reload');
  }
  await click(view, 'Add address'); await fill(view); await save(view);
  expect(view.querySelector<HTMLInputElement>('#address-city')?.value).toBe('Dhaka'); expect(view.textContent).toContain('The request could not be completed.'); expect(view.textContent).not.toContain('private');
});
it('successful replies replace allowance without a reread and zero allowance still permits Save', async () => {
  const { view, calls } = await mount((method) => Response.json(method === 'GET' ? emptyBook : { ...emptyBook, changeAllowance: { perWeek: 7, perMonth: 12, remainingThisWeek: 0, remainingThisMonth: 0 }, items: [saved] }));
  await click(view, 'Add address'); await fill(view); await save(view); await click(view, 'Add address');
  expect(view.querySelector('#address-change-notice')?.textContent).toContain('Left: 0 this week, 0 this month.'); expect([...view.querySelectorAll('button')].find((button) => button.textContent === 'Save')?.disabled).toBe(false); expect(calls.filter((call) => call.method === 'GET')).toHaveLength(1);
});
it.each(['POST', 'PUT', 'DELETE'])('holds one %s command and prevents Escape, Cancel and repeated presses until completion', async (method) => {
  const { deferred } = await import('./fakeApi'); const held = deferred<Response>();
  const { view, calls } = await mount((sent) => sent === 'GET' ? Response.json(method === 'POST' ? emptyBook : { ...emptyBook, items: [saved] }) : held.promise);
  await click(view, method === 'POST' ? 'Add address' : 'Edit'); const { act } = await import('react');
  // The first Remove opens the confirmation, the second sends and the third is a repeated press.
  if (method === 'DELETE') { await click(view, 'Remove'); await click(view, 'Remove'); await click(view, 'Remove'); }
  else { if (method === 'POST') await fill(view); await save(view); }
  // The confirmation offers Keep in the place of Cancel.
  await save(view); await click(view, method === 'DELETE' ? 'Keep' : 'Cancel'); await act(async () => view.querySelector('dialog')!.dispatchEvent(new Event('cancel', { cancelable: true })));
  expect(calls.map((call) => call.method)).toEqual(['GET', method]); expect(view.querySelector('dialog')).not.toBeNull(); expect([...view.querySelectorAll('dialog button')].every((button) => (button as HTMLButtonElement).disabled)).toBe(true);
  await act(async () => held.resolve(Response.json({ ...emptyBook, items: [saved] }, { status: method === 'POST' ? 201 : 200 }))); expect(view.querySelector('dialog')).toBeNull();
});
it('reopens the dialog when the browser closes it during a save, shows the failure, and still closes when idle', async () => {
  const { act } = await import('react'); const { deferred } = await import('./fakeApi'); const held = deferred<Response>();
  const { view } = await mount((method) => method === 'GET' ? Response.json({ ...emptyBook, items: [saved] }) : held.promise);
  // The browser can close a modal without a cancel event that the page could refuse.
  const closeNatively = () => act(async () => { const dialog = view.querySelector('dialog')!; dialog.removeAttribute('open'); dialog.dispatchEvent(new Event('close')); });
  const edit = view.querySelector<HTMLButtonElement>('article button')!; edit.focus();
  await click(view, 'Edit'); view.querySelector<HTMLInputElement>('#address-city')!.focus(); await closeNatively();
  expect(view.querySelector('dialog')).toBeNull(); expect(document.activeElement).toBe(edit);
  await click(view, 'Edit'); await save(view); await closeNatively();
  expect(view.querySelector('dialog')?.open).toBe(true);
  await act(async () => held.resolve(Response.json({ code: 'SERVICE_UNAVAILABLE' }, { status: 503 })));
  expect(view.querySelector('dialog')?.open).toBe(true); expect(document.activeElement).toBe(view.querySelector('dialog [role=alert]')); expect(document.activeElement).not.toBeNull();
});
it('full notes and count use the returned cap', async () => {
  const { view } = await mount(() => Response.json({ ...emptyBook, limit: 1, items: [saved] })); expect(view.textContent).toContain('1 of 1'); expect(view.textContent).toContain("You've saved 1 of 1 addresses; remove one to add another."); expect(view.querySelector('button.empty-slot')).toBeNull();
});
it('drops held old-session reads when sign-out leaves the component mounted', async () => {
  const { useSession } = await import('../src/auth/SessionProvider'); const { deferred } = await import('./fakeApi'); const { act, Fragment } = await import('react'); const held = deferred<Response>();
  function SignOut() { const session = useSession(); return createElement('button', { onClick: () => void session.signOut() }, 'Test sign out'); }
  const logout = deferred<void>();
  const source = createSessionSource({ restoreSession: vi.fn().mockResolvedValue(restoredCustomer), authenticatedFetch: async (_path, _init, read) => read(await held.promise), signOut: () => logout.promise });
  const view = await renderWithSession(createElement(Fragment, null, createElement(SignOut), createElement(AddressBook)), source);
  await click(view, 'Test sign out');
  expect(view.innerHTML, 'only the probe shows while the logout is in flight').toBe('<button>Test sign out</button>');
  await act(async () => logout.resolve());
  await act(async () => held.resolve(Response.json({ ...emptyBook, items: [saved] }))); expect(view.textContent).not.toContain('Rahim Uddin'); expect(view.querySelector('.address-card')).toBeNull();
});

it('preserves accepted NBSP and FEFF boundaries while measuring only Java-trimmed length', async () => {
  const { view, calls } = await mount((method) => Response.json(method === 'GET' ? emptyBook : { ...emptyBook, items: [saved] }));
  const { setInputValue } = await import('./renderWithSession');
  await click(view, 'Add address'); await fill(view);
  const label = '\u00a0' + 'H'.repeat(38) + '\ufeff';
  const name = '\ufeff' + 'N'.repeat(98) + '\u00a0';
  setInputValue(view, '#address-label', label);
  setInputValue(view, '#address-recipientName', name);
  await save(view);
  expect(JSON.parse(calls.at(-1)!.body)).toMatchObject({ label, recipientName: name });
  await click(view, 'Add address'); await fill(view);
  // Programmatic input tests length validation independently of the browser's maxLength cap.
  setInputValue(view, '#address-recipientName', '  ' + 'N'.repeat(100) + '  ');
  await save(view);
  expect(calls.filter((call) => call.method === 'POST')).toHaveLength(2);
  expect(JSON.parse(calls.at(-1)!.body).recipientName).toBe('  ' + 'N'.repeat(100) + '  ');
  await click(view, 'Add address'); await fill(view);
  setInputValue(view, '#address-recipientName', '\ufeff' + 'N'.repeat(100));
  await save(view);
  expect(view.querySelector('#address-recipientName')?.getAttribute('aria-invalid')).toBe('true');
  expect(calls.filter((call) => call.method === 'POST')).toHaveLength(2);
});

it('stale Reload holds the command guard through a failed read and allows another Reload', async () => {
  const { deferred } = await import('./fakeApi'); const held = deferred<Response>(); let reads = 0;
  const current = { ...saved, city: 'Current City', version: 4 };
  const { view, calls } = await mount((method) => method === 'GET' ? (++reads === 2 ? held.promise : Response.json({ ...emptyBook, items: [reads === 1 ? saved : current] })) : Response.json({ code: 'STALE_UPDATE' }, { status: 409 }));
  await click(view, 'Edit'); await save(view); await click(view, 'Reload'); await save(view);
  expect(calls.filter((call) => call.method === 'PUT')).toHaveLength(1);
  const { act } = await import('react'); await act(async () => held.resolve(Response.json({ code: 'INTERNAL_ERROR', message: 'private' }, { status: 500 })));
  expect(view.querySelector('dialog [role=alert]')?.textContent).toBe('The request could not be completed.'); expect(view.textContent).not.toContain('private');
  await click(view, 'Reload'); expect(view.querySelector('dialog')).not.toBeNull(); expect(calls.filter((call) => call.method === 'PUT')).toHaveLength(1);
  expect(view.querySelector<HTMLInputElement>('#address-city')?.value).toBe('Current City');
  await save(view); expect(JSON.parse(calls.at(-1)!.body).version).toBe(4);
});

it('refuses control characters and line separators, marking each field and focusing the name', async () => {
  const { view, calls } = await mount(() => Response.json(emptyBook));
  const { setInputValue } = await import('./renderWithSession');
  await click(view, 'Add address'); await fill(view);
  setInputValue(view, '#address-recipientName', 'Rahim\u0085Uddin');
  setInputValue(view, '#address-addressLine', 'House 12\u2028Road 5');
  setInputValue(view, '#address-city', 'Dha\u2029ka');
  await save(view);
  expect([...view.querySelectorAll('[aria-invalid=true]')].map((element) => element.id)).toEqual(['address-recipientName', 'address-addressLine', 'address-city']);
  expect(document.activeElement?.id).toBe('address-recipientName');
  expect(calls).toHaveLength(1);
});

it('refuses a field of spaces and a mobile with a letter with linked errors, and Cancel drops the typed values', async () => {
  const { view, calls } = await mount(() => Response.json({ ...emptyBook, items: [saved] }));
  const { setInputValue } = await import('./renderWithSession');
  const input = (field: string) => view.querySelector<HTMLInputElement>(`#address-${field}`)!;
  await click(view, 'Edit');
  setInputValue(view, '#address-recipientName', '   ');
  setInputValue(view, '#address-mobile', '0171100000a');
  await save(view);
  for (const field of ['recipientName', 'mobile']) {
    expect(input(field).getAttribute('aria-invalid'), field).toBe('true');
    expect(view.querySelector(`[id="${input(field).getAttribute('aria-describedby')}"]`)?.textContent, field).toBe('Check this field.');
  }
  expect(calls.filter((call) => call.method !== 'GET')).toHaveLength(0);
  await click(view, 'Cancel'); await click(view, 'Edit');
  expect([input('recipientName').value, input('mobile').value]).toEqual([saved.recipientName, saved.mobile]);
});

it('sends a null label when a saved label is cleared, and then heads the card with the city', async () => {
  const { view, calls } = await mount((method) => Response.json({ ...emptyBook, items: [method === 'PUT' ? { ...saved, label: null, version: 1 } : saved] }));
  const { setInputValue } = await import('./renderWithSession');
  await click(view, 'Edit'); setInputValue(view, '#address-label', ''); await save(view);
  expect(JSON.parse(calls.at(-1)!.body)).toMatchObject({ label: null });
  expect(view.querySelector('article strong')?.textContent).toBe('Dhaka');
});

it('wraps keyboard focus at both modal boundaries', async () => {
  const { view } = await mount(() => Response.json(emptyBook)); await click(view, 'Add address');
  const { act } = await import('react'); const first = view.querySelector<HTMLInputElement>('#address-label')!; const last = view.querySelector<HTMLButtonElement>('button[type=submit]')!;
  last.focus(); await act(async () => last.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', bubbles: true, cancelable: true }))); expect(document.activeElement).toBe(first);
  await act(async () => first.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', shiftKey: true, bubbles: true, cancelable: true }))); expect(document.activeElement).toBe(last);
});
