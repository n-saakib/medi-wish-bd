# `src/app/(store)/search/page.tsx`

Source: [`src/app/(store)/search/page.tsx`](<../../../../../src/app/(store)/search/page.tsx>)

## Purpose

The `/search` route (Ticket 19, P22). Its URL is always exactly `/search`: it reads no `searchParams`, and the search state lives in the browser (see [`searchState`](../../../storefront/searchState.ts.md)).

## Exports and behavior

`generateMetadata()` returns the title "Search" and `robots: { index: false, follow: false }`. `SearchPage()` loads the listable categories through the request-cached `categoriesOrNull` loader that the category bar already uses (no extra API request; an empty list when it fails) and renders [`SearchResults`](../../../storefront/SearchResults.tsx.md).

## Verification

`npm run verify` builds the route; the browser specs in [`searchPages.spec.ts`](../../../../tests/browser/searchPages.spec.ts.md) cover the page.
