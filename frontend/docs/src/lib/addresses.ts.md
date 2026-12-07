# `src/lib/addresses.ts`

Strict caller-owned address-book API boundary. Exports SavedAddress, AddressDraft, ChangeAllowance and AddressBook plus projectAddressBook and the four authenticated commands. Rejects extra/missing keys, unsafe fields, invalid UUIDs, versions, cap, allowance and default invariants. Creates accept 201 or 200 replay; DELETE sends only id and version. Errors retain bounded code/status, never server diagnostics.

Verification: focused address projector/component units and the existing Ticket 12 browser suites. Full cumulative evidence is recorded by the story coordinator.

Ticket 33 exports `safeText(value, max)` (bounded, no control or line-separator characters, trimmed, single spaces) unchanged, so the [Order history projection](orders.ts.md) checks the delivery snapshot with the same rule. It also exports `keys(value, expected)` (a plain object with exactly the expected keys), which that projection reuses instead of a copy.
