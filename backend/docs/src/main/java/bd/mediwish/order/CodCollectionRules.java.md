# `CodCollectionRules.java`

Source: [`src/main/java/bd/mediwish/order/CodCollectionRules.java`](../../../../../../../src/main/java/bd/mediwish/order/CodCollectionRules.java)

Ticket 42 COD collection rules as pure, package-private functions (implementation plan D3–D7, D12, OD3, OD5). `StaffOrderService` reads every input under the Order row lock and acts on the answer; nothing here reads or writes.

- `record(status, version, expected, hasActive)`: `OK` only for a `DELIVERED` Order at the expected version with no active collection; otherwise `STALE` (`409`).
- `voidable(version, expected, hasActive)`: `OK` only at the expected version while a collection is active.
- `timeAllowed(collectedAt, dispatchedAt, now)`: the collection time lies between the pickup minute (`dispatched_at` floored to the minute) and `now`, both inclusive; otherwise (or with no pickup time) `INVALID` (`400`).
- `noteAllowed(amount, payable, note)`: `INVALID` when the note is `null` and the amount differs from the payable total (compared without scale).
- `figures(payable, activeAmount)` → `Figures(state, collected, excess)` at scale 2: `NOT_COLLECTED`/0.00/0.00 with no active amount, else `COLLECTED` with that amount and `excess = max(0, collected − payable)`. `Figures.toString()` shows only the state (D18: no amount in text forms).

Covered by `CodCollectionRulesTest`, `StaffOrderServiceTest` and the `CodCollection*IT` classes.
