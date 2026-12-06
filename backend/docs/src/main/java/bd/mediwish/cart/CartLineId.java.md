# `CartLineId.java`

Source: [`src/main/java/bd/mediwish/cart/CartLineId.java`](../../../../../../../src/main/java/bd/mediwish/cart/CartLineId.java)

The `@IdClass` of `CartLine`: the `cart_lines` primary key `(user_id, product_id)`, so a User's cart holds at most one line per Product. Serializable, with value `equals` and `hashCode` over both ids.
