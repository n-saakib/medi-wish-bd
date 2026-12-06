# `CheckoutCart.java`

Source: [`src/main/java/bd/mediwish/cart/CheckoutCart.java`](../../../../../../../src/main/java/bd/mediwish/cart/CheckoutCart.java)

The account cart as Ticket 25 placement sees it: the public seam from `order` into the `cart` package. Both methods are `@Transactional(propagation = MANDATORY)`: they join the placement's write transaction, in which the caller already holds the owner's User row lock, and fail without one.

- `lines(userId)`: Product id to quantity, in cart order.
- `empty(userId)`: deletes every line of that User (`CartLineRepository.deleteByUserId`); applied merges in `cart_merges` stay.
