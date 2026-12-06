# `CartLineRepository.java`

Source: [`src/main/java/bd/mediwish/cart/CartLineRepository.java`](../../../../../../../src/main/java/bd/mediwish/cart/CartLineRepository.java)

Package-private Spring Data repository for the account cart (Ticket 24). Every query is scoped by the owner's `user_id`; writers hold the owner's User row lock first (`UserRepository.findByIdForUpdate`).

- `findByUserIdOrderByPosition(userId)`: the cart in stored order.
- `countByUserId(userId)`: the 50-line check.
- `maxPosition(userId)`: `coalesce(max(position), 0)`; a new line takes the next value, and gaps after removals are fine.
- `insertLine(userId, productId, quantity, position, now)`: native insert with `seen_price` `NULL`.
- `deleteLine(userId, productId)`: JPQL delete; 0 rows is a no-op.
- `deleteByUserId(userId)`: JPQL bulk delete of the User's whole cart (Ticket 25 placement, through `CheckoutCart.empty`); merges are kept.
- `findMergeOutcome(userId, mergeId)` and `insertMerge(userId, mergeId, outcome, appliedAt)`: native SQL over `cart_merges`, with `CAST(outcome AS text)` and `CAST(:outcome AS jsonb)`.

Deviation from plan section 4.7 (recorded, V5): the applied merges have no entity or repository of their own; the two native queries live here, since only the service's merge path uses them.
