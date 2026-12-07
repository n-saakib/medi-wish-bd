# `src/app/(store)/account/orders/page.tsx`

Store route `/account/orders` (Ticket 33). `generateMetadata` reads `orders.title` ("My orders") with `robots: noindex, nofollow`; the page renders [`OrderHistory`](../../../../orders/OrderHistory.tsx.md) inside `<main class="container page">`. Client-rendered: the access token lives only in browser memory, so there is no server fetch or Next data cache.

Verification: [`tests/OrderHistory.test.tsx`](../../../../../tests/OrderHistory.test.tsx.md), `npm run build` and the Ticket 33 browser specs.
