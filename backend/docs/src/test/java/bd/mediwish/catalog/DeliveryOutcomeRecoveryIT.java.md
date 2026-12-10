# `DeliveryOutcomeRecoveryIT.java`

Source: [`src/test/java/bd/mediwish/catalog/DeliveryOutcomeRecoveryIT.java`](../../../../../../../src/test/java/bd/mediwish/catalog/DeliveryOutcomeRecoveryIT.java)

Ticket 41 IT-41-06 h–k (tags `integration`, `recovery`): a database connection lost while a failed attempt waits for the Order lock (`DisconnectableTcpProxy`) answers a bounded `500` with nothing written, then the retry succeeds once; a failing trigger on `order_status_changes` or `outbox_events` (and `order_assignments` for a retry to another person), installed after the fixtures, rolls the whole command back before a successful retry; a replayed committed command is `409` with one status and one outbox row; statuses, notes, history, dispatched snapshots and pending notices survive a restart and each notice is sent once.
