# `tests/SiteHeader.test.ts`

Source: [`tests/SiteHeader.test.ts`](../../tests/SiteHeader.test.ts)

## Purpose

Mounted jsdom coverage for [`SiteHeader`](../src/shell/SiteHeader.tsx.md) using [`renderWithSession`](renderWithSession.ts.md) and the shared [`fakeApi`](fakeApi.ts.md) fixtures.

## Verification

- A signed-out visitor sees a `Sign in` link to `/sign-in`, and the logo links to `/`.
- A restored user (the shared `restoredCustomer` restore result) sees a link to `/account` labelled with the username.
- While the restore is held open, the navigation contains no account link, so the header never shows the wrong state; since Ticket 23 its only link is the cart link (`/cart`), which does not depend on the session.

Responsive label hiding is CSS behavior and is not asserted here. On 2026-09-27 this suite passed as part of `npm run test:unit`.

Ticket 19 mocks `next/navigation` (`usePathname`, `useRouter`) because the header now renders [`HeaderSearch`](../src/storefront/HeaderSearch.tsx.md), and adds one case: the header bar's children are the logo link, the search form (with its combobox) and the account `nav`, in that order. The three existing cases are unchanged.

Ticket 30 U-F4: the signed-out and signed-in cases select the account link by `href`, because **Track order** is now the first link; while the restore is held open the links are `['/track', '/cart']`; and a new case checks, signed out and signed in, that the first link goes to `/track`, reads "Track order" and carries a decorative icon.
