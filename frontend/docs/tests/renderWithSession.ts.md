# `tests/renderWithSession.ts`

Source: [`tests/renderWithSession.ts`](../../tests/renderWithSession.ts)

## Purpose

Shared helper for the mounted component tests. It is not a test file itself (it does not match `*.test.ts`), so Vitest loads it only through imports. It mounts components with React DOM under jsdom inside the real `NextIntlClientProvider` (with `messages/en.json`) and the real [`SessionProvider`](../src/auth/SessionProvider.tsx.md), with an injected session source instead of the network.

## Exports

- `signedInResponse` — the session client's sign-in result for the shared [`fakeApi`](fakeApi.ts.md) `signedInUser`, with `staff: false`.
- `createSessionSource(overrides?)` — a signed-out `SessionSource` of Vitest mocks (sign-in succeeds, restore finds no session, sign-out succeeds, protected requests reject with a `401` `ApiError`); tests override individual methods, or pass a real session client instead.
- `renderWithSession(element, source?)` — mounts the element in a new container, waits for the provider's restore to settle and returns the container.
- `settle()` — runs `fakeApi`'s `flushTasks` inside `act`, so pending promises and the effects they trigger finish.
- `unmountAll()` — unmounts every mounted root and clears the document body; used in `afterEach`.
- `requiredElement(container, selector)` — `querySelector` that throws if the element is missing.
- `SignOutProbe` — a button, portalled into `document.body`, that calls `useSession().signOut()`; render it beside a page and hold the source's `signOut` to keep the session signing out.
- `startSignOut()` — presses the probe and settles.
- `setInputValue(container, selector, value)` — sets an input through the native value setter and dispatches `input`, so React's `onChange` runs.
- `submitForm(container)` — dispatches a cancelable `submit` on the first form without waiting for the requests it starts.

The module also sets `IS_REACT_ACT_ENVIRONMENT` so React's `act` warnings stay meaningful.

## Use cases

Used by the `SessionProvider`, `SiteHeader`, `SignInForm`, `RegistrationForm`, `AccountSummary`, `ProfileForm`, `AddressBook`, `StaffHome`, `UserList`, `UserRoleForm`, `UserProfileCards`, `ProfileSearch`, `DiscountManager`, `ProductImage`, `ProductImages`, `StorefrontComponents` and `catalogPages` tests. Test files that exercise navigation mock `next/navigation`'s `useRouter` themselves.

## Verification

Exercised by those suites; on 2026-09-27 `npm run verify` passed over this file.

## Ticket 65

`renderWithSession(element, source?, options?)` takes `options.locale` (`'en'` default, or `'bn'`; exported type `RenderLocale`). `bn` renders inside `NextIntlClientProvider` with `locale="bn"` and `messages/bn.json`, loaded through `import.meta.glob` so every test stays collectable before the file exists; a Bangla render without it throws `messages/bn.json does not exist yet (Ticket 65 T2)`.
