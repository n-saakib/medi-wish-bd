# `CartLine.java`

Source: [`src/main/java/bd/mediwish/cart/CartLine.java`](../../../../../../../src/main/java/bd/mediwish/cart/CartLine.java)

JPA entity for one `cart_lines` row (Ticket 24, changeset `023-account-cart`), keyed by `CartLineId(userId, productId)` through `@IdClass`. Fields: `quantity` (1-99), `position` (insert-only; the cart order), `seenPrice` (`NUMERIC(9,2)`, `null` until the browser acknowledges a price), `createdAt` and `updatedAt`.

New lines are written by `CartLineRepository.insertLine`, so the entity has no persist path in the service. A loaded line changes only through:

- `changeQuantity(quantity, now)`: sets the absolute quantity and `updatedAt`; position and seen price are kept. No change when the quantity is the same.
- `seePrice(price, now)`: records the server's current unit price as seen; no change when it compares equal.

Hibernate validates the mapping against the Liquibase table (`ddl-auto: validate`). Verification: `AccountCartServiceTest`, `AccountCartIT` and `AccountCartMigrationIT`.
