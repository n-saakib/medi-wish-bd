# `src/app/(staff)/staff/orders/[orderId]/page.tsx`

Staff route `/staff/orders/{orderId}` (Ticket 34). The segment is the opaque Order UUID, never the Tracking Number. `generateMetadata` reads the generic `staffOrders.detailTitle` ("Order details"), so no Order value reaches the document title, with `robots: noindex, nofollow`; the page renders [`StaffOrderDetail`](../../../../../staffOrders/StaffOrderDetail.tsx.md) inside `<main class="container page narrow stack">`, which reads the id with `useParams`.

Verification: [`tests/StaffOrderDetail.test.tsx`](../../../../../../tests/StaffOrderDetail.test.tsx.md), `npm run build` and the Ticket 34 browser specs.