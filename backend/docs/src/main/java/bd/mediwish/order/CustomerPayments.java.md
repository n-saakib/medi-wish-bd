# `CustomerPayments.java`

Source: [`src/main/java/bd/mediwish/order/CustomerPayments.java`](../../../../../../../src/main/java/bd/mediwish/order/CustomerPayments.java)

Ticket 35 (W9): `attach(detail)` adds the customer `payment` to an account or guest detail from the active collection (`CodCollectionRepository.active`) and the latest visible refund request (`RefundRequestRepository.latestVisible`): two statements. Shared by `OrderHistoryService`, `GuestOrderService` and `RefundService`.
