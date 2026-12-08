# `src/app/(store)/track/order/page.tsx`

Store route `/track/order` (Ticket 30). `generateMetadata` reads the generic `orders.detailTitle` ("Order details"), so the Tracking Number never reaches the document title, with `robots: noindex, nofollow`; the page renders [`TrackedOrderView`](../../../../orders/GuestTracking.tsx.md) inside `<main class="container page">`. The URL carries no identifier: the Order comes from the HttpOnly access cookie, read in the browser on every arrival. [`next.config.ts`](../../../../../next.config.ts.md) sends `Cache-Control: no-store` for it.

Verification: `tests/GuestTracking.test.tsx`, `npm run build` and the Ticket 30 browser specs.
