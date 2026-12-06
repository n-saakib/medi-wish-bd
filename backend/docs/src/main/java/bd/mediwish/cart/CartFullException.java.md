# `CartFullException.java`

Source: [`src/main/java/bd/mediwish/cart/CartFullException.java`](../../../../../../../src/main/java/bd/mediwish/cart/CartFullException.java)

Public, message-free exception thrown when a new line would give an account cart a 51st Product. `ApiExceptionHandler` maps it to `409 CART_FULL` with `error.CART_FULL` from `messages.properties`. A merge never throws it: a guest line that does not fit is reported as `CART_FULL` in `notMerged`.
