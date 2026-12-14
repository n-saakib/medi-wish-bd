// @vitest-environment jsdom
import { act, createElement } from 'react';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { StaffOrderDetail } from '../src/staffOrders/StaffOrderDetail';
import { formatDateTime } from '../src/lib/dateTime';
import { adminUser, apiErrorResponse, deferred, restoredStaff } from './fakeApi';
import contract from './fixtures/cancellationRequestContract.json';
import { createSessionSource, renderWithSession, requiredElement, settle, unmountAll } from './renderWithSession';

const params = vi.hoisted(() => ({ orderId: '' }));
vi.mock('next/navigation', () => ({
  useRouter: () => ({ replace: vi.fn() }), usePathname: () => '/staff/orders/id', useParams: () => params,
}));
vi.mock('next/link', () => ({ default: ({ href, children, ...props }: React.AnchorHTMLAttributes<HTMLAnchorElement> & { href: string }) =>
  createElement('a', { href, ...props }, children) }));

// jsdom has no modal dialogs; these keep `open` in step and fire `close` as the browser does.
beforeAll(() => {
  Object.defineProperty(HTMLDialogElement.prototype, 'showModal', { configurable: true, value(this: HTMLDialogElement) { this.setAttribute('open', ''); } });
  Object.defineProperty(HTMLDialogElement.prototype, 'close', { configurable: true, value(this: HTMLDialogElement) {
    if (!this.open) return;
    this.removeAttribute('open');
    this.dispatchEvent(new Event('close'));
  } });
});
afterEach(unmountAll);

type Request = typeof contract.staffDetailOpen.cancellationRequest;
const open = contract.staffDetailOpen;
const plain = { ...open, cancellationRequest: null as Request | null };
const reasonText = 'Customer phoned the store to stop the parcel.';
const noteText = 'Called the delivery person; the parcel was already at the door.';
const detailPath = `/api/staff/orders/${open.id}`;
const requestPath = `${detailPath}/cancellation-request`;
const notesPath = `${requestPath}/notes`;

const entry = (text: string, actor: string | null = adminUser.username) => ({ note: text, at: '2026-12-10T09:50:00.000001Z', actor });
/** The Order at `version` with a request by `actor` (default: the signed-in user) and `notes`. */
const requested = (actor: string | null = adminUser.username, notes: ReturnType<typeof entry>[] = [], over: Partial<Request> = {}) => ({
  ...open, version: 12, cancellationRequest: { ...open.cancellationRequest, actor, note: reasonText, notes, ...over },
});

type Answer = (path: string, init: RequestInit) => Response | Promise<Response>;

/** Mounts the staff detail; `read` serves each detail GET (the first one included), `send` the two commands. */
async function mount(read: () => Response | Promise<Response>, send: () => Response | Promise<Response> = () => Response.json(requested())) {
  params.orderId = open.id;
  const requests: { path: string; method: string; body?: string }[] = [];
  const answer: Answer = (path) => (path.endsWith('/cancellation-request') || path.endsWith('/notes') ? send() : read());
  const source = createSessionSource({
    restoreSession: vi.fn().mockResolvedValue(restoredStaff),
    authenticatedFetch: async (path, init, reader) => {
      if (path.endsWith('/customer-messages')) return reader(Response.json({ items: [], totalItems: 0 }));
      requests.push({ path, method: init.method ?? 'GET', ...(init.body ? { body: String(init.body) } : {}) });
      return reader(await answer(path, init));
    },
  });
  const view = await renderWithSession(createElement(StaffOrderDetail), source);
  await settle();
  return { view, requests };
}

const button = (container: ParentNode, name: string) =>
  [...container.querySelectorAll('button')].find((candidate) => candidate.textContent === name) as HTMLButtonElement | undefined;
const head = (view: HTMLElement) => requiredElement(view, '.page-head');
const trigger = (view: HTMLElement) => button(head(view), 'Record cancellation request')!;
const openDialog = (view: HTMLElement) => requiredElement<HTMLDialogElement>(view, 'dialog[open]');
const click = async (target: HTMLElement) => { await act(async () => { target.focus(); target.click(); }); await settle(); };
const type = async (field: HTMLInputElement | HTMLTextAreaElement, value: string) => {
  await act(async () => {
    Object.getOwnPropertyDescriptor(Object.getPrototypeOf(field), 'value')!.set!.call(field, value);
    field.dispatchEvent(new Event('input', { bubbles: true }));
  });
};
const blur = async (field: HTMLElement) => { await act(async () => { field.dispatchEvent(new FocusEvent('focusout', { bubbles: true })); }); };
const field = (view: HTMLElement) => requiredElement<HTMLTextAreaElement>(openDialog(view), 'textarea');
const choose = (view: HTMLElement, label: string) => click([...openDialog(view).querySelectorAll('label')]
  .find((candidate) => candidate.textContent === label)!.querySelector('input')!);
const save = (view: HTMLElement) => button(openDialog(view), 'Save request')!;
const commands = (requests: { method: string }[]) => requests.filter((request) => request.method === 'POST');
const polite = (view: HTMLElement) => requiredElement(view, '[role="status"]').textContent;
const card = (view: HTMLElement) => [...view.querySelectorAll('section')].find((section) => section.querySelector('h2')?.textContent === 'Cancellation request');

/** Opens the request dialog and fills a valid reason and note. */
async function fill(view: HTMLElement, text = reasonText) {
  await click(trigger(view));
  await choose(view, 'The customer asked to cancel');
  await type(field(view), text);
}

describe('Record cancellation request (Ticket 43 U-F2)', () => {
  it.each([
    ['Out for delivery without a request', plain, true],
    ['Failed delivery without a request', { ...plain, status: 'FAILED_DELIVERY' }, true],
    ['Out for delivery with a request', requested(), false],
    ['Delivered', { ...plain, status: 'DELIVERED' }, false],
    ['Placed', { ...plain, status: 'PLACED', history: plain.history.slice(0, 1), assignments: [], deliveryPerson: null }, false],
  ])('offers the secondary header button on %s: %s', async (_, body, shown) => {
    const { view } = await mount(() => Response.json(body));
    const found = button(head(view), 'Record cancellation request');
    expect(found !== undefined).toBe(shown);
    if (found) expect(found.className).toBe('btn btn-secondary');
  });

  it('opens the dialog with the intro, an unselected Who asked? group and a disabled Save; Back and Escape send nothing and return focus', async () => {
    const { view, requests } = await mount(() => Response.json(plain));
    await click(trigger(view));
    const dialog = openDialog(view);
    expect(requiredElement(dialog, 'h2').textContent).toBe('Record cancellation request');
    expect(dialog.textContent).toContain('This records the request only. The order’s status does not change until you record what actually happens.');
    expect(requiredElement(dialog, 'legend').textContent).toBe('Who asked?');
    expect([...dialog.querySelectorAll<HTMLInputElement>('input[type="radio"]')].map((radio) => radio.checked)).toEqual([false, false]);
    expect([...dialog.querySelectorAll('label')].map((label) => label.textContent))
      .toEqual(['The customer asked to cancel', 'The store needs to stop it', 'Request note (required)']);
    expect(save(view).disabled).toBe(true);
    await click(button(dialog, 'Back')!);
    expect(view.querySelector('dialog[open]')).toBeNull();
    expect(document.activeElement).toBe(trigger(view));
    await click(trigger(view));
    await act(async () => { openDialog(view).dispatchEvent(new Event('cancel', { cancelable: true })); });
    expect(view.querySelector('dialog[open]')).toBeNull();
    expect(document.activeElement).toBe(trigger(view));
    expect(commands(requests)).toHaveLength(0);
  });

  it('enables Save only with a reason and a valid note, and shows the note error after blur only, never for a missing reason', async () => {
    const { view } = await mount(() => Response.json(plain));
    await click(trigger(view));
    const textarea = field(view);
    await type(textarea, 'x'.repeat(501));
    expect(textarea.getAttribute('aria-invalid')).toBeNull();
    expect(openDialog(view).textContent).toContain('501/500');
    expect(openDialog(view).querySelector('.field-error')).not.toBeNull();
    await blur(textarea);
    expect(textarea.getAttribute('aria-invalid')).toBe('true');
    const message = requiredElement(openDialog(view), 'p[role="alert"]');
    expect(message.textContent).toBe('Use at most 500 characters.');
    expect(textarea.getAttribute('aria-describedby')?.split(' ')).toContain(message.id);
    await type(textarea, '   ');
    expect(requiredElement(openDialog(view), 'p[role="alert"]').textContent).toBe('Enter the note.');
    await type(textarea, 'a\tb');
    expect(requiredElement(openDialog(view), 'p[role="alert"]').textContent).toBe('Remove the control characters from the note.');
    await type(textarea, reasonText);
    expect(openDialog(view).querySelector('p[role="alert"]')).toBeNull();
    expect(save(view).disabled).toBe(true);
    await choose(view, 'The store needs to stop it');
    expect(save(view).disabled).toBe(false);
    expect(openDialog(view).textContent).toContain(`${reasonText.length}/500`);
  });

  it('sends { version, reason, note } once with the stripped note, then shows the card and one polite notice', async () => {
    const held = deferred<Response>();
    const { view, requests } = await mount(() => Response.json(plain), () => held.promise);
    await fill(view, `  ${reasonText}  `);
    const form = requiredElement<HTMLFormElement>(openDialog(view), 'form');
    await act(async () => {
      form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
      form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    });
    expect([save(view).disabled, save(view).getAttribute('aria-busy'), button(openDialog(view), 'Back')!.disabled, field(view).disabled])
      .toEqual([true, 'true', true, true]);
    await act(async () => { openDialog(view).dispatchEvent(new Event('cancel', { cancelable: true })); });
    expect(view.querySelector('dialog[open]')).not.toBeNull();
    await act(async () => held.resolve(Response.json(requested())));
    await settle();
    expect(commands(requests)).toEqual([{ path: requestPath, method: 'POST',
      body: JSON.stringify({ version: 11, reason: 'CUSTOMER_REQUEST', note: reasonText }) }]);
    expect(view.querySelector('dialog[open]')).toBeNull();
    expect(polite(view)).toBe('Cancellation request recorded.');
    expect(document.activeElement).toBe(requiredElement(view, 'h1'));
    expect(card(view)).toBeDefined();
    expect(button(head(view), 'Record cancellation request')).toBeUndefined();
    expect(button(head(view), 'Record return')).toBeDefined();
  });

  it('stays open with a message after a 400, focuses the note and sends nothing else', async () => {
    const { view, requests } = await mount(() => Response.json(plain), () => apiErrorResponse(400, 'INVALID_REQUEST'));
    await fill(view);
    await click(save(view));
    expect(requiredElement(openDialog(view), 'p[role="alert"]').textContent).toBe('Check the reason and note and try again.');
    expect(document.activeElement).toBe(field(view));
    expect(commands(requests)).toHaveLength(1);
  });

  it('shows another failure on the page and closes the dialog', async () => {
    const { view } = await mount(() => Response.json(plain), () => apiErrorResponse(403, 'FORBIDDEN'));
    await fill(view);
    await click(save(view));
    expect(view.querySelector('dialog[open]')).toBeNull();
    const failure = requiredElement(view, '.cart-error [role="alert"]');
    expect(failure.textContent).toBe('The request could not be completed.');
    expect(view.querySelector('dialog')?.contains(failure) ?? false).toBe(false);
  });

  it.each([['request'], ['note']])('shows Order not found after a 404 on the %s command', async (kind) => {
    const { view } = await mount(() => Response.json(kind === 'request' ? plain : requested()), () => apiErrorResponse(404, 'NOT_FOUND'));
    if (kind === 'request') await fill(view);
    else { await click(button(card(view)!, 'Add coordination note')!); await type(field(view), 'Hold it'); }
    await click(button(openDialog(view), kind === 'request' ? 'Save request' : 'Save note')!);
    expect(requiredElement(view, 'h1').textContent).toBe('Order not found');
    expect(view.querySelector('dialog[open]')).toBeNull();
  });

  it.each([
    ['a 409 showing this user\'s same request', 'STALE', () => Response.json(requested()), 'Your request record went through.'],
    ['a lost answer showing this user\'s same request', 'LOST', () => Response.json(requested()), 'Your request record went through.'],
    ['a 409 showing another user\'s request', 'STALE', () => Response.json(requested('mod.other')), 'This order changed after you opened it.'],
    ['a 409 showing another reason', 'STALE', () => Response.json(requested(adminUser.username, [], { reason: 'STORE_CAUSED' })),
      'This order changed after you opened it.'],
    ['a 409 showing another note', 'STALE', () => Response.json(requested(adminUser.username, [], { note: 'Other note' })),
      'This order changed after you opened it.'],
    ['a lost answer with the Order unchanged', 'LOST', () => Response.json(plain), 'The request could not be completed.'],
  ])('reloads once after %s', async (_, kind, reloaded, copy) => {
    let reads = 0;
    const { view, requests } = await mount(() => (reads++ === 0 ? Response.json(plain) : reloaded()),
      () => { if (kind === 'LOST') throw new TypeError('offline'); return apiErrorResponse(409, 'STALE_UPDATE'); });
    await fill(view);
    await click(save(view));
    expect(requests.map((request) => request.method)).toEqual(['GET', 'POST', 'GET']);
    expect(view.textContent).toContain(copy);
    expect(view.querySelector('dialog[open]')).toBeNull();
  });
});

describe('Cancellation request card and coordination notes (Ticket 43 U-F2, U-F3)', () => {
  const withNote = requested('moderator.m', [{ ...contract.staffDetailOpen.cancellationRequest.notes[0] }]);

  it('shows the reason, note, by-line, coordination notes and the open hint while Out for delivery', async () => {
    const { view } = await mount(() => Response.json(withNote));
    const section = card(view)!;
    expect(section.className).toBe('alert alert-warn request-card');
    expect([...section.querySelectorAll('h2, h3')].map((heading) => heading.textContent)).toEqual(['Cancellation request', 'Coordination']);
    expect(section.textContent).toContain('The customer asked to cancel');
    expect(section.textContent).toContain(reasonText);
    expect(section.textContent).toContain(`${formatDateTime(withNote.cancellationRequest.at)} · moderator.m`);
    const [listed] = [...section.querySelectorAll('li')];
    expect(listed.textContent).toContain(noteText);
    expect(listed.textContent).toContain(`${formatDateTime(contract.staffDetailOpen.cancellationRequest.notes[0].at)} · moderator.m`);
    expect(section.textContent).toContain('Then record what actually happened: delivered or returned.');
    expect(button(section, 'Add coordination note')!.className).toBe('btn btn-secondary btn-sm');
    expect(requiredElement(view, '.page-head').textContent).toContain('Out for delivery');
  });

  it.each([
    ['DELIVERED', 'Delivered despite the request.'], ['RETURNED', 'Parcel returned to the store.'],
  ] as const)('shows the %s outcome line and no way to add a note', async (outcome, line) => {
    const { view } = await mount(() => Response.json({ ...withNote, status: outcome, cancellationRequest: { ...withNote.cancellationRequest, outcome } }));
    const section = card(view)!;
    expect(section.className).toBe('card card-pad request-card');
    expect(section.textContent).toContain(line);
    expect(section.textContent).not.toContain('Then record');
    expect(button(section, 'Add coordination note')).toBeUndefined();
  });

  it('shows the Failed delivery hint, and a former actor as Staff', async () => {
    const { view } = await mount(() => Response.json({ ...requested(null), status: 'FAILED_DELIVERY' }));
    expect(card(view)!.textContent).toContain('Then arrange a retry or record the return.');
    expect(card(view)!.textContent).toContain(`${formatDateTime(open.cancellationRequest.at)} · Staff`);
  });

  it('hides Add coordination note at 20 notes', async () => {
    const full = requested(adminUser.username, Array.from({ length: 20 }, (_, index) => entry(`Note ${index}`)));
    const { view } = await mount(() => Response.json(full));
    expect(card(view)!.querySelectorAll('li')).toHaveLength(20);
    expect(button(card(view)!, 'Add coordination note')).toBeUndefined();
  });

  it('opens the note dialog, validates the note after blur, sends { version, note } and announces Note added.', async () => {
    const after = requested(adminUser.username, [entry('Told the rider to hold the parcel')]);
    const { view, requests } = await mount(() => Response.json(requested()), () => Response.json(after));
    const opener = button(card(view)!, 'Add coordination note')!;
    await click(opener);
    const dialog = openDialog(view);
    expect(requiredElement(dialog, 'h2').textContent).toBe('Add coordination note');
    expect([...dialog.querySelectorAll('input[type="radio"]')]).toHaveLength(0);
    const save = button(dialog, 'Save note')!;
    expect(save.disabled).toBe(true);
    await type(field(view), '');
    await blur(field(view));
    expect(requiredElement(dialog, 'p[role="alert"]').textContent).toBe('Enter the note.');
    await click(button(dialog, 'Back')!);
    expect(document.activeElement).toBe(opener);
    await click(opener);
    await type(field(view), '  Told the rider to hold the parcel  ');
    expect(button(openDialog(view), 'Save note')!.disabled).toBe(false);
    await click(button(openDialog(view), 'Save note')!);
    expect(commands(requests)).toEqual([{ path: notesPath, method: 'POST', body: JSON.stringify({ version: 12, note: 'Told the rider to hold the parcel' }) }]);
    expect(view.querySelector('dialog[open]')).toBeNull();
    expect(polite(view)).toBe('Note added.');
    expect(card(view)!.querySelectorAll('li')).toHaveLength(1);
  });

  it.each([
    ['a 409 with this user\'s note last', () => requested(adminUser.username, [entry('Hold it')]), 'Your note went through.'],
    ['a 409 with another user\'s note last', () => requested(adminUser.username, [entry('Hold it', 'mod.other')]), 'This order changed after you opened it.'],
    ['a 409 with another note last', () => requested(adminUser.username, [entry('Else')]), 'This order changed after you opened it.'],
    ['a 409 with this user\'s note followed by another user\'s', () => requested(adminUser.username, [entry('Hold it'), entry('Else', 'mod.other')]),
      'Your note went through.'],
  ])('reloads once after %s', async (_, reloaded, copy) => {
    let reads = 0;
    const { view, requests } = await mount(() => Response.json(reads++ === 0 ? requested() : reloaded()), () => apiErrorResponse(409, 'STALE_UPDATE'));
    await click(button(card(view)!, 'Add coordination note')!);
    await type(field(view), 'Hold it');
    await click(button(openDialog(view), 'Save note')!);
    expect(requests.map((request) => request.method)).toEqual(['GET', 'POST', 'GET']);
    expect(view.textContent).toContain(copy);
    expect(view.querySelector('dialog[open]')).toBeNull();
  });

  it('stays open with a message after a 400 on the note and sends nothing else', async () => {
    const { view, requests } = await mount(() => Response.json(requested()), () => apiErrorResponse(400, 'INVALID_REQUEST'));
    await click(button(card(view)!, 'Add coordination note')!);
    await type(field(view), 'Hold it');
    await click(button(openDialog(view), 'Save note')!);
    expect(requiredElement(openDialog(view), 'p[role="alert"]').textContent).toBe('Check the note and try again.');
    expect(document.activeElement).toBe(field(view));
    expect(commands(requests)).toHaveLength(1);
  });

  it('hides the note and return buttons while a Try again reload is in flight', async () => {
    let reads = 0;
    const held = deferred<Response>();
    const { view } = await mount(() => ++reads === 2 ? held.promise : Response.json(requested()), () => apiErrorResponse(403, 'FORBIDDEN'));
    await click(button(card(view)!, 'Add coordination note')!);
    await type(field(view), 'Hold it');
    await click(button(openDialog(view), 'Save note')!);
    await click(button(view, 'Try again')!);
    expect(button(view, 'Add coordination note')).toBeUndefined();
    expect(button(head(view), 'Record return')).toBeUndefined();
    await act(async () => held.resolve(Response.json(requested())));
    await settle();
    expect(button(view, 'Add coordination note')).toBeDefined();
    expect(button(head(view), 'Record return')).toBeDefined();
  });

  // A lost answer, and a 409, are judged on the notes added since the card was shown, not on an identical earlier note.
  it.each([
    ['a lost answer showing this user\'s new note', 'LOST', [] as string[], ['Hold it'], 'Your note went through.'],
    ['a lost answer with the Order unchanged', 'LOST', [], [], 'The request could not be completed.'],
    ['a 409 showing only this user\'s earlier identical note', 'STALE', ['Hold it'], ['Hold it'], 'This order changed after you opened it.'],
  ])('reloads once after %s', async (_, kind, before, after, copy) => {
    let reads = 0;
    const earlier = before.map((text) => entry(text));
    const { view, requests } = await mount(
      () => Response.json(reads++ === 0 ? requested(adminUser.username, earlier)
        : { ...requested(adminUser.username, after.map((text) => entry(text))), version: after.length === 0 ? 12 : 13 }),
      () => { if (kind === 'LOST') throw new TypeError('offline'); return apiErrorResponse(409, 'STALE_UPDATE'); });
    await click(button(card(view)!, 'Add coordination note')!);
    await type(field(view), 'Hold it');
    await click(button(openDialog(view), 'Save note')!);
    expect(requests.map((request) => request.method)).toEqual(['GET', 'POST', 'GET']);
    expect(view.textContent).toContain(copy);
    expect(view.querySelector('dialog[open]')).toBeNull();
  });
});

describe('Header row with a Cancellation Request (Ticket 43 U-F3)', () => {
  it('offers Arrange retry and Record return, and no request button, on a Failed Order with an open request', async () => {
    const { view } = await mount(() => Response.json({ ...requested(), status: 'FAILED_DELIVERY' }));
    expect([...head(view).querySelectorAll('button')].map((candidate) => candidate.textContent)).toEqual(['Arrange retry', 'Record return']);
  });

  const returnedBody = { ...requested(), version: 13, status: 'RETURNED',
    cancellationRequest: { ...requested().cancellationRequest, outcome: 'RETURNED' },
    history: [...open.history, { status: 'RETURNED', at: '2026-12-10T10:00:00.000001Z', actor: adminUser.username, note: null, byCustomer: false }] };

  it('offers Record return alone (secondary) on an Out Order with an open request, and keeps the card', async () => {
    const { view } = await mount(() => Response.json(requested()));
    expect([...head(view).querySelectorAll('button')].map((candidate) => [candidate.textContent, candidate.className]))
      .toEqual([['Record return', 'btn btn-secondary']]);
    expect(requiredElement(view, '.page-head').querySelectorAll('.btn-primary')).toHaveLength(0);
  });

  it('lists the request once: on the card, not as a History entry', async () => {
    const { view } = await mount(() => Response.json(requested()));
    expect(view.textContent?.split(reasonText).length).toBe(2);
    const history = [...view.querySelectorAll('li')].filter((item) => item.textContent?.includes(' · ') && !card(view)!.contains(item));
    expect(history.some((item) => item.textContent?.includes(reasonText))).toBe(false);
  });

  it('records the return from an Out Order with a request, then shows the Returned outcome', async () => {
    let reads = 0;
    const { view, requests } = await mount(() => Response.json(reads++ === 0 ? requested() : returnedBody));
    await click(button(head(view), 'Record return')!);
    const dialog = openDialog(view);
    await click(button(dialog, 'Record return')!);
    expect(commands(requests)).toEqual([{ path: `${detailPath}/returned`, method: 'POST', body: '{"version":12}' }]);
    expect(card(view)!.textContent).toContain('Parcel returned to the store.');
    expect(button(head(view), 'Record return')).toBeUndefined();
  });
});
