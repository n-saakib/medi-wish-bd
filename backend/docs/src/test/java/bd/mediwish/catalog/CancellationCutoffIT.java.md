# `CancellationCutoffIT.java`

Source: [`src/test/java/bd/mediwish/catalog/CancellationCutoffIT.java`](../../../../../../../src/test/java/bd/mediwish/catalog/CancellationCutoffIT.java)

Ticket 38 cancellation cutoff setting, IT-38-03 and IT-38-04 a (tag `integration`; methods also `contract` or `regression`). Each test starts from the default cutoff with an empty audit table.

- Cycling the cutoff writes no Order, status, outbox, assignment or review row; widening and narrowing take effect at once on the same Orders.
- Default, one audit row per effective change (old, new, actor, time, request id), none for the same value, `400` for a dispatched status or a lower-case value, independence from the Ticket 32 option.
- The read returns the 20 newest of 21 changes; a deleted Admin's change stays with `actor: null`.

The other invalid bodies are `StoreSettingsControllerTest`'s; the restart is [`CancellationConcurrencyIT`](CancellationConcurrencyIT.java.md)'s.
