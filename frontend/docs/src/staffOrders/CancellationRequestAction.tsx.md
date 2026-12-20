# `src/staffOrders/CancellationRequestAction.tsx`

Source: [source](<../../../src/staffOrders/CancellationRequestAction.tsx>).

## Purpose

Ticket 43 (plan section 10.1): the staff **Record cancellation request** header action and its dialog, the **Cancellation request** card and the coordination note dialog.

`CancellationRequestAction` is the secondary header button (Out for delivery or Failed delivery, no request yet). Its dialog has the intro, the radio group "Who asked?" (no default; the customer asked, or the store needs to stop it) and the required request note (a `{count}/500` counter checked as the server does through `noteProblem` and `javaStrip`; no `maxLength`; the error shows after the field loses focus and is its accessible description). **Save request** stays disabled until a reason is chosen and the note is valid; **Back** and Escape send nothing and return focus to the button; everything is disabled while sending, and double submit sends once.

`CancellationRequestCard` (a fragment: the note dialog is rendered after the card section, outside the alert styling) shows who asked, the request note, the by-line (time and actor, "Staff" for a deleted user), the coordination notes oldest first, and either the open hint (Out for delivery or the Failed variant) or the real outcome line (Delivered despite the request, Parcel returned to the store). While open, not reloading (`locked`) and under 20 notes it offers **Add coordination note**, whose dialog asks for the required note only.

Outcomes go to [`StaffOrderDetail`](StaffOrderDetail.tsx.md) as a `RequestOutcome`: `200` shows the returned detail with "Cancellation request recorded." or "Note added."; a `400` keeps the dialog open with "Check the reason and note and try again." (request dialog) or "Check the note and try again." (note dialog); a `409 STALE_UPDATE` or an uncertain failure reloads once, telling "went through" only when the reloaded request is this user's with the same reason and note (or a coordination note added since the card was shown is this user's with the same text; an identical earlier note never counts), the stale notice for any other change and the failure for an unchanged Order after a lost answer; a `404` is not found; other refusals show the mapped error. No note is put in a URL, log or storage.

**Ticket 65.** Money and dates are formatted for the active language (`useLocale()` passed to `formatTaka`/`formatDateTime`/`formatDate`), so Bangla shows Bengali digits and month names; English output is unchanged.

## Verification

[`tests/CancellationRequestAction.test.tsx`](../../tests/CancellationRequestAction.test.tsx.md) (U-F2, U-F3).
