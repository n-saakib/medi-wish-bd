# `src/app/(staff)/staff/guest-orders/page.tsx`

Staff route `/staff/guest-orders` (Ticket 44). `generateMetadata` reads `staffGuestOrders.title` ("Guest orders") with `robots: noindex, nofollow`; the page renders [`GuestOrderList`](../../../../staffOrders/GuestOrderList.tsx.md) inside `<main class="container page stack guest-orders">` (the `guest-orders` class lets the toolbar fields fill the width at 600 px and below). Filters and page are not in the URL (plan D11).

Verification: [`tests/GuestOrderList.test.tsx`](../../../../../tests/GuestOrderList.test.tsx.md), `npm run build` and the Ticket 44 browser specs ([ticket-44-e2e.md](../../../../../ticket-44-e2e.md)).
