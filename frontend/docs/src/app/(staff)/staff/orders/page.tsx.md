# `src/app/(staff)/staff/orders/page.tsx`

Staff route `/staff/orders` (Ticket 34). `generateMetadata` reads `staffOrders.title` ("Orders") with `robots: noindex, nofollow`; the page renders [`StaffOrderList`](../../../../staffOrders/StaffOrderList.tsx.md) inside `<main class="container page stack">`. The tab and page are not in the URL (D16).

Verification: [`tests/StaffOrderList.test.tsx`](../../../../../tests/StaffOrderList.test.tsx.md), `npm run build` and the Ticket 34 browser specs.

## Ticket 48

The page is now `async` and awaits `searchParams`, which makes it dynamically rendered. [`staffOrderFilterParam`](../../../../lib/staffOrders.ts.md) turns `?tab=` into `initialFilter` for `StaffOrderList` (D16); the tab is read once and later tab changes leave the address bare.
