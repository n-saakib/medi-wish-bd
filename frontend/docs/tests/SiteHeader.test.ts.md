# `tests/SiteHeader.test.ts`

Source: [`tests/SiteHeader.test.ts`](../../tests/SiteHeader.test.ts)

## Purpose

Mounted jsdom coverage for [`SiteHeader`](../src/shell/SiteHeader.tsx.md) using [`renderWithSession`](renderWithSession.ts.md) and the shared [`fakeApi`](fakeApi.ts.md) fixtures.

## Verification

- A signed-out visitor's navigation, named "Account and cart", links to `/track` ("Track order", with a decorative icon), `/sign-in` ("Sign in") and `/cart`, in that order; the logo links to `/`. The header bar's children are the logo link, the search form (with its combobox) and the `nav`.
- A restored user (the shared `restoredCustomer` restore result) sees `/track`, a link to `/account` labelled with the username, and `/cart`.
- While the restore is held open, the links are only `/track` and `/cart`, so the header never shows the wrong account state.
- The cart link (U-F47) has a decorative cart icon and a visible "Cart" text, no count dot at 0, and then counts lines, not Sale Units, in a dot on the icon and in its name, following the store.

Responsive label hiding is CSS behavior and is not asserted here. `next/navigation` is mocked because the header renders [`HeaderSearch`](../src/storefront/HeaderSearch.tsx.md).
