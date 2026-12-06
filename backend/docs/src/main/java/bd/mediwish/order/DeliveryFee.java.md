# `DeliveryFee.java`

Source: [`src/main/java/bd/mediwish/order/DeliveryFee.java`](../../../../../../../src/main/java/bd/mediwish/order/DeliveryFee.java)

The fixed Delivery Fee (Ticket 25, E11): an operational input `app.checkout.delivery-fee` (environment `APP_CHECKOUT_DELIVERY_FEE`) with no default. The constructor accepts `[0-9]{1,7}(\.[0-9]{1,2})?` (0.00 to 9,999,999.99) and otherwise throws `IllegalStateException` with `RULE`, so a servlet web start fails; the bean is `@ConditionalOnWebApplication(SERVLET)`, so the non-web operator command does not need the value. `current()` returns it at scale 2. A changed fee applies to new placements after a restart; stored Orders keep theirs.
