# `CodCollectionRepository.java`

Source: [`src/main/java/bd/mediwish/order/CodCollectionRepository.java`](../../../../../../../src/main/java/bd/mediwish/order/CodCollectionRepository.java)

Ticket 42 native SQL for `cod_collections`, called by `StaffOrderService` inside its command or read transaction after the Order row lock.

- `insert(id, orderId, amount, collectedAt, note, orderVersion, actor, recordedAt, requestId)`: one row; `note` and `requestId` are cast to `varchar` so `null` binds.
- `voidActive(orderId, voidOrderVersion, actor, voidedAt, reason)`: sets the void columns on the one row with `voided_at IS NULL`; anything but one updated row is an `IllegalStateException` (the caller has checked under the lock).
- `active(orderId)`: the active amount or `null`.
- `list(orderId)`: every entry oldest first (`ORDER BY order_version`) with the recorder's and voider's usernames by left join (`null` once a User is deleted), as `StaffOrderViews.CollectionEntry`.

No method logs; amounts, notes and reasons stay out of logs (D18).

Ticket 36: `activeCollection(orderId)` returns the active collection's amount and `collected_at` (`ActiveCollection`, redacted `toString`; `null` when none), read by `StaffOrderService.recordRefund` for the D6 sum and the D7 date lower bound.
