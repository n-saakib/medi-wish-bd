# `CustomerCancellation.java`

Source: [`src/main/java/bd/mediwish/order/CustomerCancellation.java`](../../../../../../../src/main/java/bd/mediwish/order/CustomerCancellation.java)

Ticket 38 self-service cancellation write shared by the account (`OrderHistoryService.cancel`) and guest (`GuestOrderService.cancel`) commands (plan D5, D6, D9, D11). The caller has already locked the Order through its owner- or grant-scoped `FOR UPDATE` lock inside its own `READ_COMMITTED` transaction.

`cancel(orderId, locked)`:

1. reads the cutoff with `StoreSettingsService.cutoffForCancel()` (`FOR SHARE`, `Propagation.MANDATORY`), so the lock order is always Order, then settings;
2. refuses with `StaleUpdateException` (`409`, nothing written) unless `CancellationRules.selfService` allows the locked status. The refusal never says why, so it never reveals the cutoff;
3. takes one microsecond `now`, sets the Order `CANCELLED` (version + 1), inserts one status change with `by_customer = TRUE`, no actor and no note, and the MDC `requestId`, and one `ORDER_CANCELLED` outbox row at the same `now`;
4. answers the cutoff it read, so the caller builds its projection without a second settings read.

It logs nothing. A separate component rather than a method on either service, because both services need it and the plan allows "a small package-private helper" (C8).
