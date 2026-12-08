// @vitest-environment jsdom
import { act, createElement } from 'react';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { GuestPasswordSection } from '../src/staffOrders/GuestPasswordSection';
import { apiErrorResponse, deferred, restoredStaff, staffOrderBody } from './fakeApi';
import { createSessionSource, renderWithSession, requiredElement, settle, unmountAll } from './renderWithSession';

// jsdom has no modal dialogs; these keep `open` in step and fire `close` as the browser does.
beforeAll(() => {
  Object.defineProperty(HTMLDialogElement.prototype, 'showModal', { configurable: true, value(this: HTMLDialogElement) { this.setAttribute('open', ''); } });
  Object.defineProperty(HTMLDialogElement.prototype, 'close', { configurable: true, value(this: HTMLDialogElement) {
    if (!this.open) return;
    this.removeAttribute('open');
    this.dispatchEvent(new Event('close'));
  } });
});
const writeText = vi.fn();
beforeEach(() => {
  writeText.mockReset().mockResolvedValue(undefined);
  Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText } });
});
afterEach(unmountAll);

const order = staffOrderBody(7);
const password = 'ABCD-EFGH-JKMN';
const guestPath = `/api/staff/orders/${order.id}/guest-password`;
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

type Sent = { path: string; method: string; body: Record<string, unknown> };
type Answer = (sent: Sent) => Response | Promise<Response>;

/** An answer to the command in `sent`, echoing its command id. */
const answerFor = (sent: Sent, extra: Record<string, unknown> = {}) => Response.json({
  commandId: sent.body.commandId, outcome: sent.body.outcome, recordedAt: '2026-12-08T09:00:00Z',
  credentialVersion: 4, password, replayed: false, ...extra,
});

async function mount(answer: Answer) {
  const requests: Sent[] = [];
  const onClosed = vi.fn();
  const source = createSessionSource({
    restoreSession: vi.fn().mockResolvedValue(restoredStaff),
    authenticatedFetch: async (path, init, read) => {
      const sent = { path, method: init.method ?? 'GET', body: JSON.parse(String(init.body ?? '{}')) as Record<string, unknown> };
      requests.push(sent);
      return read(await answer(sent));
    },
  });
  const view = await renderWithSession(createElement(GuestPasswordSection, {
    orderId: order.id, trackingNumber: order.trackingNumber, credentialVersion: 3, onClosed,
  }), source);
  await settle();
  return { view, requests, onClosed };
}

const button = (container: ParentNode, name: string) =>
  [...container.querySelectorAll('button')].find((candidate) => candidate.textContent === name) as HTMLButtonElement;
const dialog = (view: HTMLElement) => requiredElement<HTMLDialogElement>(view, 'dialog');
const click = async (target: HTMLElement) => { await act(async () => { target.focus(); target.click(); }); await settle(); };
const setText = (area: HTMLTextAreaElement, value: string) => act(async () => {
  Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(area, value);
  area.dispatchEvent(new Event('input', { bubbles: true }));
});

async function open(view: HTMLElement) {
  await click(button(view, 'Regenerate password'));
  expect(dialog(view).open).toBe(true);
}
/** Fills the form: methods in the given click order, a note and an outcome. */
async function fill(view: HTMLElement, methods: string[], note: string, outcome: 'VERIFIED' | 'NOT_VERIFIED') {
  for (const method of methods) await click(requiredElement<HTMLInputElement>(dialog(view), `input[value="${method}"]`));
  await setText(requiredElement<HTMLTextAreaElement>(dialog(view), 'textarea'), note);
  await click(requiredElement<HTMLInputElement>(dialog(view), `input[value="${outcome}"]`));
}
const record = (view: HTMLElement) => click(button(dialog(view), 'Record verification'));
/** Opens, fills with one method and a note, then records. */
async function recordVerified(view: HTMLElement, outcome: 'VERIFIED' | 'NOT_VERIFIED' = 'VERIFIED') {
  await open(view);
  await fill(view, ['PRODUCTS'], 'Caller named the products.', outcome);
  await record(view);
}
const cancelEvent = () => new Event('cancel', { cancelable: true });

describe('Guest password section (Ticket 45)', () => {
  it('shows the heading and a closed dialog', async () => {
    const { view } = await mount(() => answerFor({ path: '', method: '', body: {} }));
    expect(requiredElement(view, '#guest-password-heading').textContent).toBe('Guest password');
    expect(view.querySelector('dialog')).toBeNull();
  });

  it('shows the three validation messages for an empty submit, focuses the first checkbox and sends nothing', async () => {
    const { view, requests, onClosed } = await mount((sent) => answerFor(sent));
    await open(view);
    await record(view);
    expect([...dialog(view).querySelectorAll('.field-error')].map((error) => error.textContent)).toEqual([
      'Choose how you verified the caller.', 'Enter the reason and notes.', 'Choose the outcome.']);
    expect(document.activeElement).toBe(requiredElement(dialog(view), 'input[value="PRODUCTS"]'));
    expect(requests).toEqual([]);
    expect(onClosed).not.toHaveBeenCalled();
  });

  it('treats a whitespace-only note as missing', async () => {
    const { view, requests } = await mount((sent) => answerFor(sent));
    await open(view);
    await fill(view, ['OTHER'], '   ', 'VERIFIED');
    await record(view);
    expect([...dialog(view).querySelectorAll('.field-error')].map((error) => error.textContent)).toEqual(['Enter the reason and notes.']);
    expect(document.activeElement).toBe(requiredElement(dialog(view), 'textarea'));
    expect(requests).toEqual([]);
  });

  it('sends methods in fixed order, a trimmed note, the version and a UUID command id', async () => {
    const { view, requests } = await mount((sent) => answerFor(sent));
    await open(view);
    await fill(view, ['OTHER', 'PRODUCTS', 'CALLBACK'], '  Caller named the products.  ', 'VERIFIED');
    await record(view);
    expect(requests).toHaveLength(1);
    expect(requests[0].path).toBe(guestPath);
    expect(requests[0].method).toBe('POST');
    expect(Object.keys(requests[0].body).sort()).toEqual(['commandId', 'credentialVersion', 'methods', 'note', 'outcome']);
    expect(requests[0].body).toMatchObject({
      credentialVersion: 3, methods: ['PRODUCTS', 'CALLBACK', 'OTHER'], outcome: 'VERIFIED', note: 'Caller named the products.',
    });
    expect(requests[0].body.commandId).toMatch(uuid);
  });

  it('shows a fresh password once, copies it, and reloads only after Done removes it', async () => {
    const { view, onClosed } = await mount((sent) => answerFor(sent));
    await recordVerified(view);
    const secret = requiredElement(dialog(view), 'code');
    expect(secret.textContent).toBe(password);
    expect(secret.getAttribute('translate')).toBe('no');
    expect(requiredElement(dialog(view), 'h3').textContent).toBe('New password');
    expect(document.activeElement).toBe(requiredElement(dialog(view), 'h3'));
    await click(button(dialog(view), 'Copy'));
    expect(writeText).toHaveBeenCalledExactlyOnceWith(password);
    expect(requiredElement(dialog(view), '[role="status"]').textContent).toBe('Copied');
    expect(onClosed).not.toHaveBeenCalled();
    await click(button(dialog(view), 'Done'));
    expect(view.textContent).not.toContain(password);
    expect(view.querySelector('dialog')).toBeNull();
    expect(onClosed).toHaveBeenCalledExactlyOnceWith('reload');
  });

  it('shows the not-verified notice without a password', async () => {
    const { view, onClosed } = await mount((sent) => answerFor(sent, { password: null }));
    await recordVerified(view, 'NOT_VERIFIED');
    expect(dialog(view).textContent).toContain('Verification recorded. The password wasn\'t changed.');
    expect(dialog(view).querySelector('code')).toBeNull();
    await click(button(dialog(view), 'Done'));
    expect(onClosed).toHaveBeenCalledExactlyOnceWith('reload');
  });

  it('sends a new command id after the dialog is closed and opened again', async () => {
    const { view, requests } = await mount((sent) => answerFor(sent, { password: null }));
    await recordVerified(view, 'NOT_VERIFIED');
    await click(button(dialog(view), 'Done'));
    await recordVerified(view, 'NOT_VERIFIED');
    expect(requests).toHaveLength(2);
    expect(requests[1].body.commandId).toMatch(uuid);
    expect(requests[1].body.commandId).not.toBe(requests[0].body.commandId);
  });

  it('shows the replay message without a password', async () => {
    const { view } = await mount((sent) => answerFor(sent, { password: null, replayed: true }));
    await recordVerified(view);
    expect(dialog(view).textContent).toContain('The password was regenerated, but it can\'t be shown again.');
    expect(view.textContent).not.toContain(password);
    expect(dialog(view).querySelector('code')).toBeNull();
  });

  it('closes and reports stale for a 409', async () => {
    const { view, requests, onClosed } = await mount(() => apiErrorResponse(409, 'STALE_UPDATE'));
    await recordVerified(view);
    expect(requests).toHaveLength(1);
    expect(onClosed).toHaveBeenCalledExactlyOnceWith('stale');
    expect(view.querySelector('dialog')).toBeNull();
  });

  it.each([
    ['a lost answer', () => Promise.reject(new TypeError('network'))],
    ['a 500', () => apiErrorResponse(500, 'INTERNAL_ERROR')],
    ['an unreadable answer', () => Response.json({})],
  ])('keeps the dialog after %s and retries with the same command id', async (_, fail) => {
    let calls = 0;
    const { view, requests, onClosed } = await mount((sent) => ++calls === 1 ? fail() : answerFor(sent, { password: null, replayed: true }));
    await recordVerified(view);
    expect(requiredElement(dialog(view), '[role="alert"]').textContent).toBe('We couldn\'t confirm the result. Try again.');
    expect(dialog(view).open).toBe(true);
    expect(onClosed).not.toHaveBeenCalled();
    // The retry resends the same body, so the fields stay locked while Record verification stays enabled.
    expect([...dialog(view).querySelectorAll('fieldset')].every((set) => set.disabled)).toBe(true);
    expect(requiredElement<HTMLTextAreaElement>(dialog(view), 'textarea').disabled).toBe(true);
    expect(button(dialog(view), 'Record verification')!.disabled).toBe(false);
    await record(view);
    expect(requests).toHaveLength(2);
    expect(requests[1].body.commandId).toBe(requests[0].body.commandId);
    expect(dialog(view).textContent).toContain('can\'t be shown again');
    await click(button(dialog(view), 'Done'));
    expect(onClosed).toHaveBeenCalledExactlyOnceWith('reload');
  });

  it('closes and reports a reload for a 404', async () => {
    const { view, requests, onClosed } = await mount(() => apiErrorResponse(404, 'NOT_FOUND'));
    await recordVerified(view);
    expect(requests).toHaveLength(1);
    expect(onClosed).toHaveBeenCalledExactlyOnceWith('reload');
    expect(view.querySelector('dialog')).toBeNull();
  });

  it('keeps the dialog with the generic message for a refused command', async () => {
    const { view, requests, onClosed } = await mount(() => apiErrorResponse(400, 'INVALID_REQUEST'));
    await recordVerified(view);
    expect(requests).toHaveLength(1);
    const alert = requiredElement(dialog(view), '[role="alert"]').textContent ?? '';
    expect(alert).not.toBe('');
    expect(alert).not.toContain("couldn't confirm");
    expect(dialog(view).open).toBe(true);
    expect(onClosed).not.toHaveBeenCalled();
  });

  it('reports a Cancel after an uncertain failure as a reload', async () => {
    const { view, onClosed } = await mount(() => Promise.reject(new TypeError('network')));
    await recordVerified(view);
    await click(button(dialog(view), 'Cancel'));
    expect(onClosed).toHaveBeenCalledExactlyOnceWith('reload');
  });

  it('disables Cancel and Record verification and ignores Escape while a request is in flight', async () => {
    const held = deferred<Response>();
    const { view, requests, onClosed } = await mount((sent) => { void sent; return held.promise; });
    await recordVerified(view);
    expect(requests).toHaveLength(1);
    expect(button(dialog(view), 'Cancel').disabled).toBe(true);
    expect(button(dialog(view), 'Record verification').disabled).toBe(true);
    const escape = cancelEvent();
    await act(async () => { dialog(view).dispatchEvent(escape); });
    expect(escape.defaultPrevented).toBe(true);
    expect(onClosed).not.toHaveBeenCalled();
    expect(dialog(view).open).toBe(true);
    await act(async () => { held.resolve(answerFor(requests[0])); });
    await settle();
    expect(requiredElement(dialog(view), 'code').textContent).toBe(password);
  });

  it('reports none and returns focus to Regenerate password when cancelled with nothing sent', async () => {
    const { view, requests, onClosed } = await mount((sent) => answerFor(sent));
    await open(view);
    await click(button(dialog(view), 'Cancel'));
    expect(onClosed).toHaveBeenCalledExactlyOnceWith('none');
    expect(requests).toEqual([]);
    expect(view.querySelector('dialog')).toBeNull();
    expect(document.activeElement).toBe(button(view, 'Regenerate password'));
  });

  it('reports none when Escape closes an untouched dialog', async () => {
    const { view, onClosed } = await mount((sent) => answerFor(sent));
    await open(view);
    await act(async () => { dialog(view).dispatchEvent(cancelEvent()); });
    expect(onClosed).toHaveBeenCalledExactlyOnceWith('none');
  });
});
