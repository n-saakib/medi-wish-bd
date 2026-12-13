# `RevisionRules.java`

Source: [`src/main/java/bd/mediwish/order/RevisionRules.java`](../../../../../../../src/main/java/bd/mediwish/order/RevisionRules.java)

Ticket 39 support-agreed revision as pure, package-private functions beside [`CancellationRules`](CancellationRules.java.md). [`StaffOrderService`](StaffOrderService.java.md) reads the inputs under the Order row lock and writes the answer; nothing here reads or writes, and there is no catalog or price input (FR-PRICE-07).

- `capReached(revisionNumber)`: true at 21 (1 is as placed, so 21 is 20 revisions).
- `apply(current, changes, fee)`: a repeated line, a line not on the Order, a quantity at or above the current one (an increase, no change, or a line already removed) and a result with every line at zero are `InvalidRequestException` (`400`). `StaffOrderRequests.revise` already refuses a repeated line before the lock; the check here is a deliberate guard for direct callers. Otherwise the full snapshot (changed and unchanged lines, with the previous quantity), `items = sum(unit_price x q)`, `saving = sum(unit_saving x q)`, the unchanged fee and `total = items + fee`, scale 2 exact.
- `material`: true when a changed line is a placement-snapshot `require_validation` line (removing every flagged line counts), so the service bumps `contents_revision` and review returns to pending.
- The records print counts or their type name only, never a quantity, price or line.

Covered by `RevisionRulesTest`.
