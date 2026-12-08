# `src/app/(staff)/staff/orders/page.tsx`

Staff route `/staff/orders` (Ticket 34). `generateMetadata` reads `staffOrders.title` ("Orders") with `robots: noindex, nofollow`; the page renders [`StaffOrderList`](../../../../staffOrders/StaffOrderList.tsx.md) inside `<main class="container page stack">`. The tab and page are not in the URL (D16).

Verification: [`tests/StaffOrderList.test.tsx`](../../../../../tests/StaffOrderList.test.tsx.md), `npm run build` and the Ticket 34 browser specs.