# `tests/ManualReviewSection.test.tsx`

Source: [`tests/ManualReviewSection.test.tsx`](../../tests/ManualReviewSection.test.tsx)

Ticket 37 U-F3 component tests of [`ManualReviewSection`](../src/staffOrders/ManualReviewSection.tsx.md) inside `StaffOrderDetail`, with the fake session and a mocked `showModal`: Approve secondary beside Confirm order and primary on a Confirmed Order; the approve dialog (no note field; Keep reviewing and Escape send nothing and return focus); a single approve with the loaded version; refused reasons (empty, whitespace, 501 units after strip, emoji past 500, tab) with focus and no request; accepted reasons sent stripped; reject success with Cancelled, Rejected and the reason in History; `400` keeps the dialog; `409` stale; lost answers (went through, someone else's decision, still pending with Try again); `5xx`; `404`; `403`.
