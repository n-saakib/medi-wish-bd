// @vitest-environment jsdom
import { act, createElement } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AccountRecoveryCard } from '../src/admin/AccountRecoveryCard';
import { UserRolePage } from '../src/admin/UserRolePage';
import { createSessionClient } from '../src/lib/session';
import { adminUser, apiRoutes, deferred, installFakeLocks, sessionBody } from './fakeApi';
import { renderWithSession, requiredElement, setInputValue, settle, unmountAll } from './renderWithSession';

installFakeLocks();
const id = '3f6b2d1e-8a4c-4b7e-9d2f-0a1b2c3d4e5f';
vi.mock('next/navigation', () => ({ useRouter: () => ({ replace: vi.fn() }), usePathname: () => '/admin/users',
  useParams: () => ({ userId: '3f6b2d1e-8a4c-4b7e-9d2f-0a1b2c3d4e5f' }) }));
beforeEach(() => {
  Object.defineProperty(HTMLDialogElement.prototype, 'showModal', { configurable: true, value() { this.setAttribute('open', ''); } });
  Object.defineProperty(HTMLDialogElement.prototype, 'close', { configurable: true, value() { this.removeAttribute('open'); } });
});
afterEach(unmountAll);

const path = `/api/admin/users/${id}/account-recovery`;
const entry = { checkId: '0b6e2a9e-1b7d-4c3e-9a51-0d2b8f4e7a10', recordedAt: '2026-12-05T09:50:00Z', actorUsername: 'admin_one',
  method: 'VIDEO_CALL', outcome: 'VERIFIED', completedAt: '2026-12-05T10:05:00Z' };
const overview = { eligibility: 'ELIGIBLE', pendingCodeExpiresAt: null, checks: [] as unknown[] };

function recoveryApi(routes: Parameters<typeof apiRoutes>[0] = {}) {
  return apiRoutes({ '/api/auth/refresh': () => Response.json(sessionBody('verified', adminUser)),
    [path]: () => Response.json(overview), ...routes });
}
async function renderCard(api: ReturnType<typeof recoveryApi>) {
  const page = await renderWithSession(createElement(AccountRecoveryCard, { userId: id }), createSessionClient({ fetch: api.fetch }));
  await settle();
  return page;
}
function button(page: ParentNode, text: string) {
  return [...page.querySelectorAll('button')].find((item) => item.textContent === text);
}
const reads = (api: ReturnType<typeof recoveryApi>) => api.requests.filter((request) =>
  new URL(request.url).pathname === path && request.method === 'GET').length;

describe('AccountRecoveryCard', () => {
  it('shows the eligible card with its hint, one Start button and the empty history line', async () => {
    const page = await renderCard(recoveryApi());
    const card = requiredElement(page, 'section[aria-labelledby="account-recovery-heading"]');
    expect(requiredElement(card, '#account-recovery-heading').textContent).toBe('Account recovery');
    expect(card.textContent).toContain('For a customer who can’t sign in. Check their identity first.');
    expect(card.textContent).toContain('No recovery checks yet.');
    expect(card.querySelector('details')).toBeNull();
    expect(card.querySelector('.chip')).toBeNull();
    expect([...card.querySelectorAll('button')].map((item) => item.textContent)).toEqual(['Start recovery check']);
  });

  it('shows the pending chip in Asia/Dhaka time and the history newest first', async () => {
    const older = { ...entry, checkId: '1b6e2a9e-1b7d-4c3e-9a51-0d2b8f4e7a10', recordedAt: '2026-12-04T09:00:00Z',
      actorUsername: null, method: 'IN_PERSON', outcome: 'NOT_VERIFIED', completedAt: null };
    const page = await renderCard(recoveryApi({ [path]: () => Response.json({ ...overview,
      pendingCodeExpiresAt: '2026-12-05T10:20:00Z', checks: [entry, older] }) }));
    expect(requiredElement(page, '.chip').textContent).toBe('Code issued · expires 5 Dec 2026, 4:20 pm');
    const history = requiredElement<HTMLDetailsElement>(page, 'details');
    expect(requiredElement(history, 'summary').textContent).toBe('Previous checks');
    const rows = [...history.querySelectorAll('li')].map((row) => row.textContent);
    expect(rows).toHaveLength(2);
    for (const text of ['Identity confirmed', '5 Dec 2026, 3:50 pm', 'admin_one', 'Video call', 'Code used 5 Dec 2026, 4:05 pm'])
      expect(rows[0]).toContain(text);
    for (const text of ['Couldn’t confirm', '4 Dec 2026, 3:00 pm', 'Deleted account', 'In person'])
      expect(rows[1]).toContain(text);
    expect(rows[1]).not.toContain('Code used');
    expect(page.textContent).not.toContain('No recovery checks yet.');
  });

  it.each([['SELF', 'You can’t recover your own account.'], ['NOT_CUSTOMER', 'Only customer accounts can be recovered here.']])(
    'explains a %s target without an action or a pending chip', async (eligibility, line) => {
      const page = await renderCard(recoveryApi({ [path]: () => Response.json({ ...overview, eligibility,
        pendingCodeExpiresAt: '2026-12-05T10:20:00Z', checks: [entry] }) }));
      expect(page.textContent).toContain(line);
      expect(page.textContent).not.toContain('Check their identity first.');
      expect(button(page, 'Start recovery check')).toBeUndefined();
      expect(page.querySelector('.chip')).toBeNull();
      expect(page.querySelector('details')).not.toBeNull();
    });

  it('shows a loading status, then a load error with Retry that loads the card', async () => {
    const first = deferred<Response>();
    let calls = 0;
    const api = recoveryApi({ [path]: () => ++calls === 1 ? first.promise : Response.json(overview) });
    const page = await renderCard(api);
    expect(requiredElement(page, '[role="status"]').textContent).toBe('Loading recovery details…');
    await act(async () => first.resolve(Response.json({ code: 'INTERNAL_ERROR', message: 'private-server-text' }, { status: 500 })));
    await settle();
    expect(requiredElement(page, '[role="alert"]').textContent).toContain('Recovery details couldn’t load.');
    expect(page.textContent).not.toContain('private-server-text');
    expect(button(page, 'Start recovery check')).toBeUndefined();
    await act(async () => button(page, 'Retry')?.click());
    await settle();
    expect(document.activeElement).toBe(requiredElement(page, '#account-recovery-heading'));
    expect(calls).toBe(2);
    expect(page.querySelector('[role="alert"]')).toBeNull();
    expect(button(page, 'Start recovery check')).toBeDefined();
  });

  it('treats an invalid overview as a load error', async () => {
    const page = await renderCard(recoveryApi({ [path]: () => Response.json({ ...overview, eligibility: 'ROOT' }) }));
    expect(requiredElement(page, '[role="alert"]').textContent).toContain('Recovery details couldn’t load.');
  });

  it('renders nothing when access is denied', async () => {
    const page = await renderCard(recoveryApi({ [path]: () => Response.json({ code: 'ACCESS_DENIED' }, { status: 403 }) }));
    expect(page.innerHTML).toBe('');
  });

  it('reloads in place after Done: the loaded card and its button stay until the new overview arrives', async () => {
    const second = deferred<Response>();
    let calls = 0;
    const api = recoveryApi({
      [path]: (request) => request.method === 'POST'
        ? Response.json({ checkId: entry.checkId, recordedAt: entry.recordedAt, method: 'VIDEO_CALL', outcome: 'NOT_VERIFIED',
          username: 'demo.customer', recoveryCode: null, codeExpiresAt: null, replayed: false })
        : ++calls === 1 ? Response.json(overview) : second.promise,
    });
    const page = await renderCard(api);
    const start = button(page, 'Start recovery check')!;
    await act(async () => start.click());
    const dialog = requiredElement(page, 'dialog');
    for (const value of ['VIDEO_CALL', 'NOT_VERIFIED']) await act(async () => requiredElement<HTMLInputElement>(dialog, `input[value="${value}"]`).click());
    setInputValue(dialog, '#account-recovery-password', 'admin-secret');
    await act(async () => requiredElement(dialog, 'form').dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })));
    await settle();
    await act(async () => button(page, 'Done')?.click());
    await settle();
    expect(page.querySelector('dialog')).toBeNull();
    expect(reads(api)).toBe(2);
    expect(button(page, 'Start recovery check')).toBe(start);
    expect(document.activeElement).toBe(start);
    expect(page.querySelector('[role="status"]')).toBeNull();
    await act(async () => second.resolve(Response.json({ ...overview, checks: [{ ...entry, outcome: 'NOT_VERIFIED', completedAt: null }] })));
    await settle();
    expect(requiredElement(page, 'details li').textContent).toContain('Couldn’t confirm');
    expect(button(page, 'Start recovery check')).toBe(start);
  });

  it('moves focus to the heading when the reload after Done removes the Start button', async () => {
    let calls = 0;
    const api = recoveryApi({
      [path]: (request) => request.method === 'POST'
        ? Response.json({ checkId: entry.checkId, recordedAt: entry.recordedAt, method: 'VIDEO_CALL', outcome: 'NOT_VERIFIED',
          username: 'demo.customer', recoveryCode: null, codeExpiresAt: null, replayed: false })
        : Response.json(++calls === 1 ? overview : { ...overview, eligibility: 'NOT_CUSTOMER' }),
    });
    const page = await renderCard(api);
    await act(async () => button(page, 'Start recovery check')?.click());
    const dialog = requiredElement(page, 'dialog');
    for (const value of ['VIDEO_CALL', 'NOT_VERIFIED']) await act(async () => requiredElement<HTMLInputElement>(dialog, `input[value="${value}"]`).click());
    setInputValue(dialog, '#account-recovery-password', 'admin-secret');
    await act(async () => requiredElement(dialog, 'form').dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })));
    await settle();
    await act(async () => button(page, 'Done')?.click());
    await settle();
    expect(page.textContent).toContain('Only customer accounts can be recovered here.');
    expect(button(page, 'Start recovery check')).toBeUndefined();
    expect(document.activeElement).toBe(requiredElement(page, '#account-recovery-heading'));
  });
});

describe('AccountRecoveryCard on the User page', () => {
  it('sends no recovery request when the role detail is denied', async () => {
    const api = recoveryApi({ [`/api/admin/users/${id}`]: () => Response.json({ code: 'ACCESS_DENIED' }, { status: 403 }) });
    const page = await renderWithSession(createElement(UserRolePage), createSessionClient({ fetch: api.fetch }));
    await settle();
    expect(requiredElement(page, '[role="alert"]').textContent).toBe('Only Admins can manage users.');
    expect(api.paths().filter((item) => item.endsWith('/account-recovery'))).toHaveLength(0);
    expect(page.querySelector('#account-recovery-heading')).toBeNull();
  });
});
