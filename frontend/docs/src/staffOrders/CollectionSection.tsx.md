# `src/staffOrders/CollectionSection.tsx`

Source: [`src/staffOrders/CollectionSection.tsx`](../../../src/staffOrders/CollectionSection.tsx)

## Purpose and behavior

Ticket 42 staff cash collection on `/staff/orders/{id}` (implementation plan §8.1, D22, D23, C9), rendered by [`StaffOrderDetail`](StaffOrderDetail.tsx.md). It never changes the delivery status.

- `RecordCollectionAction`: the header's primary **Record cash collected** on a Delivered Order with no active collection. Its dialog holds **Cash received (৳)** (`inputmode="decimal"`, prefilled with the Order total), **Received at** (`datetime-local` in Asia/Dhaka, prefilled with the Delivered minute, `min` the first pickup minute, `max` now, with the separate hint "Bangladesh time") and a note labelled **Note (optional)** while the amount is invalid or equals the total and **Note (required)** (`aria-required`) while it differs. A hint "This is ৳X more|less than the order total. Explain the difference in the note." follows the amount (BigInt minor units); it is not a live region, so typing does not re-announce it, and the amount's `aria-describedby` names it only while it is shown.
- Checks run before any request and show inline `role="alert"` errors referenced by `aria-describedby` (the form is `noValidate`): the amount pattern (sent as typed: leading or trailing spaces are refused, as the server refuses them, D5), a present time that is not before pickup and not more than five minutes ahead of the browser's clock (`CLOCK_TOLERANCE_MS`, so a slow staff clock does not refuse the prefilled Delivered time; the server's `now` has the final say and answers `400`), and the note (`collectionNoteProblem`). The request body is `{version, amount, collectedAt (YYYY-MM-DDTHH:mm:00Z), note}`; `note` is null only for a blank note with an amount equal to the total.
- `PaymentDetails`: the Payment disclosure. The summary holds the chip ("COD · not collected" warn, "COD · collected" success); inside, the rows Order total, Collected, More than the order total (only while `excess` is above zero in minor units) and Less than the order total (a shortfall only), the active entry in one line ("৳316.00 received {time} · recorded by {actor} on {time}") with its note, voided entries under **Earlier records** (one line each), and the secondary **Void collection** while an entry is active and the page is not `locked` (reloading). Its dialog "Void this collection?" asks for a required **Reason** (`noteProblem`) and sends `{version, reason}`.
- Both dialogs share `Frame`: Back and Escape send nothing and return focus to the opener; a pending request disables the buttons and ignores Escape (one request per press). A `200` closes and tells `collectionRecorded` or `collectionVoided`; a `409` always closes the dialog and reloads with `stale`, and if that reload fails the outcome carries its `failure` for the page's alert with **Try again** (as `DispatchSection`); a `404` shows not found. A `400`, `403`, `5xx` or an uncertain answer whose reload shows the same version keeps the dialog and its inputs with an inline alert and, once the buttons are enabled again, moves focus to the first field (the amount, or the reason); an uncertain answer is otherwise `dispatchWentThrough` (record: this user's active entry; void: no active entry and this user's newest voided entry, the last voided one in the server's version order, not by `voidedAt`, so a server clock step cannot reorder them) or `stale` (C9).

## Ticket 35

While a refund is approved against the active collection, or any refund is completed (`refunded` above zero), `PaymentDetails` replaces **Void collection** with the muted line "Void isn't available while a refund is approved against this cash." (`collection.voidUnavailable`); the server refuses the void too (400), so this only keeps a dead button off the page. A pending request does not block voiding.

## Verification

[`tests/CollectionSection.test.tsx`](../../tests/CollectionSection.test.tsx.md) (Ticket 42 U-F3); browser specs `codCollection*.spec.ts` ([ticket-42-e2e.md](../../ticket-42-e2e.md)).

## Ticket 36

When `refunded` is above zero the muted line reads "Void isn't available because a refund was recorded against this cash." (`collection.voidUnavailableRefunded`); it wins over the approved-only line. Verified by [`tests/CollectionSection.test.tsx`](../../tests/CollectionSection.test.tsx.md).

## Ticket 65

The cash received amount is a typed numeric field (`digitHandlers`); the amount rules, the note rule and the recorded command use `latinDigits(amount)`. Amounts and times pass the active locale.
