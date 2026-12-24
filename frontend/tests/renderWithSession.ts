/// <reference types="vite/client" />
import { act, createElement, type ReactElement } from 'react';
import { createPortal } from 'react-dom';
import { createRoot, type Root } from 'react-dom/client';
import { NextIntlClientProvider } from 'next-intl';
import { vi } from 'vitest';
import messages from '../messages/en.json';
import { SessionProvider, useSession, type SessionSource } from '../src/auth/SessionProvider';
import { ApiError } from '../src/lib/api';
import type { SessionResponse } from '../src/lib/session';
import { flushTasks, signedInUser } from './fakeApi';

// Ticket 65: `bn.json` arrives with T2; a glob (not an import) keeps every test collectable until then, and a Bangla
// render without the file fails with a plain message.
const banglaCatalog = Object.values(
  import.meta.glob('../messages/bn.json', { eager: true }) as Record<string, { default: typeof messages }>,
)[0]?.default;

export type RenderLocale = 'bn' | 'en';

export const signedInResponse: SessionResponse = { accessToken: 'synthetic-access-token', user: signedInUser, staff: false };

Object.defineProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT', { value: true, configurable: true });

const mountedRoots: Root[] = [];

/** A signed-out session source whose calls can be inspected or overridden per test. */
export function createSessionSource(overrides: Partial<SessionSource> = {}): SessionSource {
  return {
    signIn: vi.fn().mockResolvedValue(signedInResponse),
    restoreSession: vi.fn().mockResolvedValue(null),
    signOut: vi.fn().mockResolvedValue(undefined),
    authenticatedFetch: vi.fn().mockRejectedValue(new ApiError('AUTHENTICATION_REQUIRED', 401)),
    ...overrides,
  };
}

/** Lets pending promises and the effects they trigger finish. */
export async function settle(): Promise<void> {
  await act(flushTasks);
}

/**
 * Mounts an element inside the real translation and session providers, then waits for the restore. `options.locale`
 * defaults to `en` (`en.json`); `bn` uses `bn.json` (Ticket 65).
 */
export async function renderWithSession(
  element: ReactElement,
  source = createSessionSource(),
  options: { locale?: RenderLocale } = {},
): Promise<HTMLElement> {
  const locale = options.locale ?? 'en';
  const catalog = locale === 'bn' ? banglaCatalog : messages;
  if (!catalog) throw new Error('messages/bn.json does not exist yet (Ticket 65 T2)');
  const container = document.createElement('div');
  document.body.append(container);
  const root = createRoot(container);
  mountedRoots.push(root);
  await act(async () => {
    // React 19's createElement typing requires these providers' children as a prop.
    /* eslint-disable react/no-children-prop */
    root.render(createElement(NextIntlClientProvider, {
      locale,
      messages: catalog,
      children: createElement(SessionProvider, { source, children: element }),
    }));
    /* eslint-enable react/no-children-prop */
  });
  await settle();
  return container;
}

/** A button outside the mounted container that starts a sign-out; a held `signOut` source keeps the session signing out. */
export function SignOutProbe() {
  const { signOut } = useSession();
  return createPortal(createElement('button', { id: 'test-sign-out', onClick: () => void signOut() }), document.body);
}

export async function unmountAll(): Promise<void> {
  await act(async () => {
    for (const root of mountedRoots.splice(0)) root.unmount();
  });
  document.body.replaceChildren();
}

export function requiredElement<T extends Element>(container: ParentNode, selector: string): T {
  const element = container.querySelector<T>(selector);
  if (!element) throw new Error(`Expected element matching ${selector}`);
  return element;
}

/** Presses the mounted `SignOutProbe`. */
export async function startSignOut(): Promise<void> {
  await act(async () => requiredElement<HTMLButtonElement>(document.body, '#test-sign-out').click());
  await settle();
}

export function setInputValue(container: ParentNode, selector: string, value: string): void {
  const input = requiredElement<HTMLInputElement>(container, selector);
  const setValue = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set;
  if (!setValue) throw new Error('The input value setter is unavailable');
  act(() => {
    setValue.call(input, value);
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
}

/** Submits the first form without waiting for the requests it starts. */
export async function submitForm(container: ParentNode): Promise<void> {
  const form = requiredElement<HTMLFormElement>(container, 'form');
  await act(async () => {
    form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
  });
}
