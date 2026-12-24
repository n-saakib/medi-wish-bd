# `tests/AddressBook.test.tsx`

Mounted behavior units use the real SessionProvider and a controlled authenticated HTTP boundary. Cover empty/full/count/order, Add/Edit allowances, first default, validation without writes, lost-save same-id replay and reconciliation, terminal refusals, closure, stale Reload, default promotion, single-flight, failed-load recovery, successful updated allowances and late previous-session replies. The empty book shows its copy and the add slot, and the dialog fields have their length limits, placeholders and numeric keyboard without a country prefix.

Verification: focused address projector/component units and the existing Ticket 12 browser suites. Full cumulative evidence is recorded by the story coordinator.

Boundary tests preserve NBSP/FEFF in submitted label/name, allow ASCII-padded maximum names after Java trim, and reject maximum names exceeded by retained FEFF.

Also covered: Bengali digits in the mobile reach the request as Latin ones; control characters, line separators, spaces only and a letter in the mobile are refused with linked errors and no write; a cleared label is sent as null and the card is then headed by the city; each refusal shows its own message; a network error, a `500` and a malformed success answer all leave the create outcome unknown; a `403`, a `500` and a malformed book show a focused alert without cards or the add slot; removing an already missing address closes quietly; nothing of the book shows while a logout is in flight.

A dialog the browser closes by itself during a save opens again and shows the focused failure; when idle it closes, returns focus to Edit and can be reopened.

Also: an unknown create outcome closed with Cancel or Escape; a retried create with an edited draft reported as the earlier save; an edit draft kept after a refused, lost or non-JSON answer and retried on the same address; one `POST`, `PUT` or `DELETE` held against Escape, Cancel and repeated presses; and the current values and version after a stale Reload.

Regressions verify Keep performs no command and keeps the draft, a held stale Reload rejects concurrent submits and permits a failed-read retry, and Tab wraps in both directions.
