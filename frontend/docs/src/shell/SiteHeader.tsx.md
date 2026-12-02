# `src/shell/SiteHeader.tsx`

Source: [`src/shell/SiteHeader.tsx`](../../../src/shell/SiteHeader.tsx)

## Purpose

Client component for the sticky store header. The [`(store)` layout](<../app/(store)/layout.tsx.md>) mounts it above the category bar on every store route (home, account pages, `/categories`, category and Product details pages and the store 404), and the [root `not-found.tsx`](../app/not-found.tsx.md) mounts it for unmatched URLs. That root page is prerendered at build time, so the header must stay free of server-only and request-time dependencies. It shows the logo and one account link whose target depends on the session.

## Export

### `SiteHeader()`

Renders the [`Logo`](Logo.tsx.md) and a `<nav>` labelled `Account`. After the session restore finishes it contains either a `Sign in` link to `/sign-in` or, when signed in, a link to `/account` labelled with the username. Both links carry the `user` icon.

## Observable behavior

- While the restore is running the navigation is empty, so the header never flashes the wrong state (for example `Sign in` for a user who is about to be restored).
- At 860 px and below the link label is visually hidden rather than removed, so the icon-only link keeps its accessible name. Long usernames are truncated visually at 24 characters.

## Design deviations

Ticket 19 adds the design's header search: [`HeaderSearch`](../storefront/HeaderSearch.tsx.md) sits between the logo and the account link and wraps under the logo row at 860 px and narrower. The design's cart, track-order link, separate mobile search copy and site footer are omitted because those features are not implemented. Category navigation is a separate component, [`CategoryNav`](../storefront/CategoryNav.tsx.md), which the `(store)` layout renders under this header.

## Verification

[`tests/SiteHeader.test.ts`](../../tests/SiteHeader.test.ts.md) covers the signed-out and signed-in links, the empty state during restore, and (Ticket 19) the search form between the logo and the account link. [`StorefrontComponents.test.tsx`](../../tests/StorefrontComponents.test.tsx.md) checks the root not-found page's header Logo link. Responsive behavior is verified in the browser; see the Ticket 03.01 evidence.
