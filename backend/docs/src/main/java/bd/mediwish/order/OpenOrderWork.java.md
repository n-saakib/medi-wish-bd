# `OpenOrderWork.java`

Source: [`src/main/java/bd/mediwish/order/OpenOrderWork.java`](../../../../../../../src/main/java/bd/mediwish/order/OpenOrderWork.java)

The open-work rule of Account Closure (Ticket 46, plan section 8), in `order` because it reads Order tables. Public component with an `EntityManager`.

- **Open** means one of: the Order is `PLACED`, `CONFIRMED`, `READY_FOR_DELIVERY`, `OUT_FOR_DELIVERY` or `FAILED_DELIVERY` (`FULFILMENT_OPEN`); it is `DELIVERED` with no active (not voided) COD collection; or it carries a refund request in `PENDING_REVIEW` or `APPROVED` (`REFUND_OPEN`). A delivered, collected Order whose refund window is open but has no request is not open. Guest Orders never count.
- **`isOpen(status, activeCollection, refundState)`** is the pure rule under unit test (`OpenOrderWorkTest`, U-B2). It has no production caller: it is the executable specification that IT-46-08 compares with the SQL.
- **`count(customerUserId)`** runs one native `count(*)` over the Customer's own Orders with `EXISTS` subqueries on `cod_collections` and `refund_requests`, binding both lists from the constants, so an Order with several open reasons counts once and the statement count does not grow with the Orders. It runs in the caller's transaction and takes no Order lock. Ticket 47 uses `count(userId) == 0` as its completion rule.
