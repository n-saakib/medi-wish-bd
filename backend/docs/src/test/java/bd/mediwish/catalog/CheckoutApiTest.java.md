# `CheckoutApiTest.java`

Source: [`src/test/java/bd/mediwish/catalog/CheckoutApiTest.java`](../../../../../../../src/test/java/bd/mediwish/catalog/CheckoutApiTest.java)

Unit test for the Ticket 30 request helpers of [`CheckoutApi`](CheckoutApi.java.md): a lookup carries the CSRF pair and a JSON body of exactly the two keys; a read carries only the access cookie and ending access adds the CSRF pair; the access cookie is read from `Set-Cookie` and a cleared one is empty. 3 tests.

Ticket 27 adds 2 tests (5 in all): a placement body carries `paymentMethod` (`COD` by default, `ONLINE` when asked), and an initiation body is exactly `{"trackingNumber", "attemptKey", "expectedAmount"}` in that order.
