// @vitest-environment jsdom
import { act, createElement } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { StoreSettings } from '../src/admin/StoreSettings';
import { createSessionClient } from '../src/lib/session';
import { adminUser, apiErrorResponse, apiRoutes, deferred, installFakeLocks, sessionBody, signedInUser } from './fakeApi';
import { renderWithSession, requiredElement, settle, unmountAll } from './renderWithSession';

installFakeLocks();
const router = vi.hoisted(() => ({ replace: vi.fn() }));
vi.mock('next/navigation', () => ({ useRouter: () => router, usePathname: () => '/admin/settings' }));
beforeEach(() => router.replace.mockClear());
afterEach(unmountAll);

const settingPath = '/api/admin/settings/guest-password-email';
const cutoffPath = '/api/admin/settings/cancellation-cutoff';
type Answer = (request: Request) => Response | Promise<Response>;
const noChanges = { cutoff: 'READY_FOR_DELIVERY', changes: [] };

async function mount(read: Answer, write: Answer = async (request) => Response.json(await request.json()),
  cutoff: Answer = () => Response.json(noChanges), cutoffWrite: Answer = () => Response.json(noChanges), user = adminUser) {
  const api = apiRoutes({
    '/api/auth/refresh': () => Response.json(sessionBody('verified', user)),
    [settingPath]: (request) => (request.method === 'PUT' ? write(request) : read(request)),
    [cutoffPath]: (request) => (request.method === 'PUT' ? cutoffWrite(request) : cutoff(request)),
  });
  const page = await renderWithSession(createElement(StoreSettings), createSessionClient({ fetch: api.fetch }));
  await settle();
  return { page, api, writes: () => api.requests.filter((request) => request.method === 'PUT' && request.url.endsWith(settingPath)) };
}
const checkbox = (page: HTMLElement) => requiredElement<HTMLInputElement>(page, 'input[type="checkbox"]');
const save = (page: HTMLElement) => [...page.querySelectorAll<HTMLButtonElement>('button')].find((button) => button.textContent === 'Save')!;
const click = async (target: HTMLElement) => {
  await act(async () => { target.click(); });
  await settle();
};

describe('StoreSettings (Ticket 32 D13)', () => {
  it('saves the change, announces it and disables Save again', async () => {
    const held = deferred<Response>();
    const { page, writes } = await mount(() => Response.json({ enabled: false }), () => held.promise);
    expect(requiredElement(page, 'h1').textContent).toBe('Store settings');
    expect(page.querySelectorAll('section.card')).toHaveLength(2);
    expect([...page.querySelectorAll('section.card h2')].map((heading) => heading.textContent))
      .toEqual(['Self-service cancellation cutoff', 'Guest order password email']);
    const box = checkbox(page);
    expect(box.checked).toBe(false);
    expect(requiredElement(page, `label[for="${box.id}"]`).textContent)
      .toBe('Offer “Email it to yourself” on the order confirmation page');
    expect(requiredElement(page, `#${box.getAttribute('aria-describedby')}`).textContent).toContain('Passwords are never sent by SMS.');
    expect(save(page).disabled).toBe(true);
    expect(page.querySelector('.alert')).toBeNull();
    await click(box);
    expect(save(page).disabled).toBe(false);
    // Back at the saved value there is nothing to save.
    await click(box);
    expect(save(page).disabled).toBe(true);
    await click(box);
    // Both presses reach the button before it can render as busy.
    await act(async () => { save(page).click(); save(page).click(); });
    await settle();
    expect([save(page).disabled, save(page).getAttribute('aria-busy')]).toEqual([true, 'true']);
    expect(writes()).toHaveLength(1);
    expect(await writes()[0].clone().text()).toBe('{"enabled":true}');
    await act(async () => held.resolve(Response.json({ enabled: true })));
    await settle();
    expect(requiredElement(page, '[role="status"].alert').textContent).toBe('Setting saved.');
    expect(page.textContent).not.toContain('Cutoff saved.');
    expect(checkbox(page).checked).toBe(true);
    expect(save(page).disabled).toBe(true);
    await click(checkbox(page));
    expect(page.querySelector('.alert')).toBeNull();
  });

  it('keeps the change and shows a refused save', async () => {
    const { page } = await mount(() => Response.json({ enabled: true }), () => apiErrorResponse(403, 'ACCESS_DENIED'));
    await click(checkbox(page));
    await click(save(page));
    expect(requiredElement(page, 'section[aria-labelledby="store-settings-guest-email"] [role="alert"]').textContent)
      .toBe('You don’t have permission to do that.');
    expect(checkbox(page).checked).toBe(false);
    expect(save(page).disabled).toBe(false);
  });

  it('sends a Customer to the account page without reading either setting', async () => {
    const { page, api } = await mount(() => Response.json({ enabled: false }), undefined, undefined, undefined, signedInUser);
    expect(router.replace).toHaveBeenCalledWith('/account');
    expect(page.querySelector('h1, input')).toBeNull();
    expect(api.requests.filter((request) => request.url.includes('/api/admin/'))).toEqual([]);
  });

  it('shows only the Admin-only notice when the read is refused', async () => {
    const { page } = await mount(() => Response.json({ code: 'ACCESS_DENIED', message: 'private-server-text' }, { status: 403 }));
    const alert = requiredElement(page, '[role="alert"]');
    expect(alert.textContent).toBe('Only Admins can change store settings.');
    expect(document.activeElement).toBe(alert);
    expect(page.querySelector('input')).toBeNull();
    expect(page.querySelectorAll('[role="alert"]')).toHaveLength(1);
    expect(page.querySelector('section.card')).toBeNull();
    expect(page.textContent).not.toContain('private-server-text');
  });

  it('shows loading, then a load failure with Try again, which reads again', async () => {
    let fail = true;
    const answer = deferred<Response>();
    let first = true;
    const { page } = await mount(() => {
      if (first) {
        first = false;
        return answer.promise;
      }
      return fail ? apiErrorResponse(503, 'UNAVAILABLE') : Response.json({ enabled: false });
    });
    expect(requiredElement(page, 'p[role="status"]').textContent).toBe('Loading settings…');
    await act(async () => answer.resolve(apiErrorResponse(500, 'INTERNAL_ERROR')));
    await settle();
    expect(requiredElement(page, '[role="alert"]').textContent).toBe("We couldn't load the settings. Try again.");
    expect(page.querySelectorAll('section.card')).toHaveLength(1);
    fail = false;
    await click([...page.querySelectorAll<HTMLButtonElement>('button')].find((button) => button.textContent === 'Try again')!);
    expect(checkbox(page).checked).toBe(false);
  });
});

const cutoffCard = (page: HTMLElement) => requiredElement(page, 'section[aria-labelledby="store-settings-cutoff"]');
const radio = (page: HTMLElement, value: string) => requiredElement<HTMLInputElement>(cutoffCard(page), `input[type="radio"][value="${value}"]`);
const saveCutoff = (page: HTMLElement) => [...cutoffCard(page).querySelectorAll<HTMLButtonElement>('button')]
  .find((button) => button.textContent === 'Save cutoff')!;
const cutoffWrites = (api: { requests: Request[] }) => api.requests.filter((request) => request.method === 'PUT' && request.url.endsWith(cutoffPath));
const change = (at: string, oldCutoff: string, newCutoff: string, actor: string | null) => ({ at, oldCutoff, newCutoff, actor });

describe('StoreSettings cancellation cutoff (Ticket 38 U-F2)', () => {
  it('shows the saved value as the Current chip, three radios in one group with the Default chip, and Save disabled', async () => {
    const { page } = await mount(() => Response.json({ enabled: false }),
      undefined, () => Response.json({ cutoff: 'CONFIRMED', changes: [] }));
    const card = cutoffCard(page);
    expect(requiredElement(card, 'h2').textContent).toBe('Self-service cancellation cutoff');
    expect(requiredElement(card, '.card-head .chip').textContent).toBe('Current: Confirmed');
    const radios = [...card.querySelectorAll<HTMLInputElement>('input[type="radio"]')];
    expect(radios.map((input) => [input.value, input.checked])).toEqual([
      ['CONFIRMED', true], ['READY_FOR_DELIVERY', false], ['OUT_FOR_DELIVERY', false]]);
    expect(new Set(radios.map((input) => input.name)).size).toBe(1);
    expect(requiredElement(card, 'fieldset legend').textContent).toBe('Self-service cancellation cutoff');
    expect(requiredElement(card, 'fieldset').className).toContain('grid-3');
    expect([...card.querySelectorAll('label .chip')].map((chip) => chip.textContent)).toEqual(['Default']);
    expect(radio(page, 'READY_FOR_DELIVERY').closest('label')!.textContent).toContain('Default');
    expect(card.textContent).toContain('Customers and authenticated guests can cancel online before the order reaches this status.');
    expect(requiredElement(card, 'p strong').textContent).toBe('before');
    expect(card.textContent).toContain('After dispatch, cancellation always goes through support.');
    expect(saveCutoff(page).disabled).toBe(true);
    expect(page.querySelector('details')!.open).toBe(false);
    expect(requiredElement(page, 'details').textContent).toContain('No changes yet.');
    expect(page.querySelector('details table')).toBeNull();
  });

  it('enables Save only for a different choice, sends exactly { cutoff } once and updates the chip and history', async () => {
    const held = deferred<Response>();
    const saved = { cutoff: 'OUT_FOR_DELIVERY',
      changes: [change('2026-12-10T08:30:00Z', 'READY_FOR_DELIVERY', 'OUT_FOR_DELIVERY', 'owner.admin')] };
    const { page, api } = await mount(() => Response.json({ enabled: false }), undefined, undefined, () => held.promise);
    await click(radio(page, 'OUT_FOR_DELIVERY'));
    expect(saveCutoff(page).disabled).toBe(false);
    await click(radio(page, 'READY_FOR_DELIVERY'));
    expect(saveCutoff(page).disabled).toBe(true);
    await click(radio(page, 'OUT_FOR_DELIVERY'));
    // Both presses reach the button before it can render as busy.
    await act(async () => { saveCutoff(page).click(); saveCutoff(page).click(); });
    await settle();
    expect([saveCutoff(page).disabled, saveCutoff(page).getAttribute('aria-busy')]).toEqual([true, 'true']);
    expect(cutoffWrites(api)).toHaveLength(1);
    expect(await cutoffWrites(api)[0].clone().text()).toBe('{"cutoff":"OUT_FOR_DELIVERY"}');
    await act(async () => held.resolve(Response.json(saved)));
    await settle();
    expect(requiredElement(page, '[role="status"].alert').textContent).toBe('Cutoff saved.');
    expect(requiredElement(cutoffCard(page), '.card-head .chip').textContent).toBe('Current: Out for delivery');
    expect(saveCutoff(page).disabled).toBe(true);
    const rows = [...page.querySelectorAll('details tbody tr')].map((row) => [...row.querySelectorAll('td')].map((cell) => cell.textContent));
    expect(rows).toEqual([[expect.any(String), 'Ready for delivery', 'Out for delivery', 'owner.admin']]);
  });

  it.each([
    ['refused', () => apiErrorResponse(403, 'ACCESS_DENIED'), 'You don’t have permission to do that.'],
    ['lost', () => { throw new TypeError('offline'); }, 'The request could not be completed.'],
  ])('keeps the choice and shows the failure in the card when the save is %s', async (_, answer, message) => {
    const { page } = await mount(() => Response.json({ enabled: false }), undefined, undefined, answer);
    await click(radio(page, 'CONFIRMED'));
    await click(saveCutoff(page));
    expect(requiredElement(cutoffCard(page), '[role="alert"]').textContent).toBe(message);
    expect(radio(page, 'CONFIRMED').checked).toBe(true);
    expect(requiredElement(cutoffCard(page), '.card-head .chip').textContent).toBe('Current: Ready for delivery');
    expect(saveCutoff(page).disabled).toBe(false);
    await click(radio(page, 'OUT_FOR_DELIVERY'));
    expect(cutoffCard(page).querySelector('[role="alert"]')).toBeNull();
  });

  it('lists the Change history in a closed disclosure: formatted time, old, new and Admin, or Staff for a deleted account', async () => {
    const changes = [change('2026-12-10T08:30:00Z', 'CONFIRMED', 'READY_FOR_DELIVERY', null),
      change('2026-12-09T08:30:00Z', 'READY_FOR_DELIVERY', 'CONFIRMED', 'owner.admin')];
    const { page } = await mount(() => Response.json({ enabled: false }), undefined, () => Response.json({ cutoff: 'READY_FOR_DELIVERY', changes }));
    const details = requiredElement<HTMLDetailsElement>(page, 'details');
    expect(details.open).toBe(false);
    expect(details.closest('section')).toBeNull();
    expect(requiredElement(details, 'summary').textContent).toBe('Change history');
    expect(requiredElement(details, 'caption').textContent).toBe('Change history');
    expect([...details.querySelectorAll('th')].map((cell) => [cell.textContent, cell.getAttribute('scope')]))
      .toEqual([['When', 'col'], ['Old', 'col'], ['New', 'col'], ['Admin', 'col']]);
    const rows = [...details.querySelectorAll('tbody tr')].map((row) => [...row.querySelectorAll('td')].map((cell) => cell.textContent));
    expect(rows).toEqual([
      ['10 Dec 2026, 2:30 pm', 'Confirmed', 'Ready for delivery', 'Staff'],
      ['9 Dec 2026, 2:30 pm', 'Ready for delivery', 'Confirmed', 'owner.admin']]);
  });

  it('keeps the guest email card working when the cutoff cannot be read, and the other way round', async () => {
    let fail = true;
    const { page } = await mount(() => Response.json({ enabled: false }), undefined,
      () => (fail ? apiErrorResponse(500, 'INTERNAL_ERROR') : Response.json({ cutoff: 'CONFIRMED', changes: [] })));
    expect(page.querySelectorAll('section.card')).toHaveLength(1);
    expect(requiredElement(page, '[role="alert"]').textContent).toBe("We couldn't load the settings. Try again.");
    expect(checkbox(page).checked).toBe(false);
    fail = false;
    await click([...page.querySelectorAll<HTMLButtonElement>('button')].find((button) => button.textContent === 'Try again')!);
    expect(radio(page, 'CONFIRMED').checked).toBe(true);
    expect(requiredElement(cutoffCard(page), '.card-head .chip').textContent).toBe('Current: Confirmed');
    expect(page.querySelector('[role="alert"]')).toBeNull();
    await unmountAll();
    const other = await mount(() => apiErrorResponse(500, 'INTERNAL_ERROR'));
    expect(other.page.querySelectorAll('section.card')).toHaveLength(1);
    expect(radio(other.page, 'READY_FOR_DELIVERY').checked).toBe(true);
  });

  it('shows only the Admin-only notice when the cutoff read is refused', async () => {
    const { page } = await mount(() => Response.json({ enabled: false }), undefined, () => apiErrorResponse(403, 'ACCESS_DENIED'));
    expect(page.querySelectorAll('[role="alert"]')).toHaveLength(1);
    expect(requiredElement(page, '[role="alert"]').textContent).toBe('Only Admins can change store settings.');
    expect(page.querySelector('input')).toBeNull();
  });
});
