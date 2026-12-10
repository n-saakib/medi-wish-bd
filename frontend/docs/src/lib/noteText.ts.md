# `src/lib/noteText.ts`

Source: [`src/lib/noteText.ts`](../../../src/lib/noteText.ts)

## Purpose

The server's note rule (T37-REASON, Ticket 41 D10), shared by the rejection reason of [`ManualReviewSection`](../staffOrders/ManualReviewSection.tsx.md) and the failed-attempt note of [`FailedAttemptDialog`](../shell/FailedAttemptDialog.tsx.md). Moved out of `staffOrders.ts` (it was `rejectionReasonProblem` and `rejectionReasonMaxLength`) so the delivery client can use it without importing the staff client.

## Interface

- `noteMaxLength`: 500.
- `javaStrip(text)`: removes the characters Java's `String.strip()` removes.
- `noteProblem(note)`: `required` (empty after strip), `tooLong` (over 500 UTF-16 units after strip), `control` (an ISO control other than line feed, or an unpaired surrogate), else `null`.

## Verification

[`tests/noteText.test.ts`](../../tests/noteText.test.ts.md).
