# `src/lib/mostSold.ts`

Source: [source](../../../src/lib/mostSold.ts).

## Purpose

The Ticket 49 staff Most Sold boundary: `GET /api/staff/most-sold` through the session's `authenticatedFetch`. The answer is untrusted and projected strictly; nothing is logged or stored.

## Interface

- Types `StaffMostSoldItem` (`productId`, `name`, `saleUnit`, `units`) and `StaffMostSold` (`calculatedAt`, `windowStart`, `windowEnd`, `items`).
- `loadStaffMostSold(session)`: one GET with no query string; accepts only a `200` that passes the projection, otherwise `INVALID_RESPONSE`; errors are the bounded `ApiError`. No retry of its own.
- `projectStaffMostSold(body)`: exactly the four body keys and four row keys; at most 12 rows; `units` positive safe integers that never increase down the list (a tie is allowed); `productId` a lower-case UUID; bounded `name` and `saleUnit`. `calculatedAt`, `windowStart` and `windowEnd` are all `null` (never calculated) or all set: a UTC instant (`asOfPattern`) and two real dates that span exactly 30 inclusive days. Otherwise `undefined`.

## Reasoning

The public homepage read is projected in [`storefront.ts`](storefront.ts.md); this module is the staff side, which adds the units and the freshness the public body leaves out. The window dates are the Asia/Dhaka dates of the Orders' placed time; the page shows them as given.

## Verification

[`mostSold.test.ts`](../../tests/mostSold.test.ts.md), [`mostSoldContract.test.ts`](../../tests/mostSoldContract.test.ts.md) and [ticket-49-e2e.md](../../ticket-49-e2e.md).
