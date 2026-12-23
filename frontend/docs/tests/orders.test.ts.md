# `tests/orders.test.ts`

Source: [`tests/orders.test.ts`](../../tests/orders.test.ts)

## Purpose

Ticket 33 U-F1: unit coverage of the [Order history boundary](../src/lib/orders.ts.md) with `apiRoutes`, `orderRoutes` and a recording `authenticatedFetch`.

- Requests: the list path is exactly `/api/user/me/orders?page=N` and the detail path `/api/user/me/orders/{uuid}`; no Tracking Number enters a URL; a malformed id (text, upper case, braces, no hyphens, `..`, empty) is `notFound` with no request; `404` is `notFound` with its body read to the end (`bodyUsed`); a `500` keeps only its code; a page answer for another page number, a page whose item count disagrees with `totalItems` (none while Orders exist, more than exist, a short full page, items past the last Order) and details for another Order id are `INVALID_RESPONSE`; an empty page past the last Order is accepted; a 50-line detail over 16 KiB is accepted and a body over 64 KiB refused.
- Projections: a `placedAt` with six fraction digits is accepted; list and detail bodies are refused for an extra key (page, item, top level, line, summary), an upper-case id, a bad Tracking Number, an unknown status, a payment other than `COD`, bad money, a bad instant, more items than `size`, 0 or 51 lines, an over-long name, a non-11-digit mobile and an address with a line break.

- Ticket 30 U-F1: `projectTrackedOrder` reads exactly the detail keys without `id` (and `projectOrderDetail` still needs `id`); it refuses an `id`. Its other refusals are those of the detail.

## Ticket 41

Ticket 41 U-F1: the customer chip classes; `progressSteps` for every status (hidden for Cancelled and Returned, step 4 current for Failed, all done for Delivered).

## Ticket 38

Adds the customer cancellation units (U-F3): every status is read in the list, the detail and tracking with exactly the `cancellation` options it accepts; a missing, unknown or version-carrying shape is refused; and `cancelOrder` (empty-object `POST`, no version, 404 and malformed id as not found, 409 kept, another Order's answer refused).


## Ticket 39

Revised contents: a reduced and a removed line with `originalQuantity`, `summary.originalTotal`, and the refused shapes (a quantity above the original, an original quantity above 99, a removed line with a total, an `originalTotal` below the total).

## Ticket 35

The customer `payment` (A6): an unpaid Order, a paid one that may ask, every request state, both `paid: null` shapes, the earlier rejection reason, the refusals (an approved amount of zero included) applied to both the account detail and the tracked Order, and `requestRefund` (exact body, the 64 KiB answer bound: a valid 50-line answer over 16 KiB accepted (each line carries `originalQuantity`, Ticket 39) and the same answer padded past 64 KiB refused, no retry on a refusal, another Order's id refused).

## Ticket 36

A4 cases: the `refunded` and `refundedOn` keys, a refunded request with its date, `canRequestRefund` while paid cash is left, and refusals (refunded above paid, while unpaid, a `REFUNDED` request without a date, with another amount or beyond `refunded`, `refundedOn` on another state, an approved amount above what is left).

## Ticket 43

U-F4: `REQUESTED` is accepted only with Out or Failed (detail and tracking), and refused before dispatch and once finished; no reason key.

## Contract examples

Every customer payment of the Ticket 35 contract fixture reads unchanged in the detail and the tracked Order, and the Ticket 43 customer detail keeps `REQUESTED`.
