# `MerchantReferences.java`

Source: [`src/main/java/bd/mediwish/payment/MerchantReferences.java`](../../../../../../../src/main/java/bd/mediwish/payment/MerchantReferences.java)

Ticket 27. The gateway `tran_id` (D11): `MWP` plus 20 Crockford Base32 symbols (100 bits) from the injected random, 23 characters (SSLCommerz allows 30, V2). Never derived from an Order, placement or key. `uk_payment_attempts_reference` makes a collision a retry, not a duplicate.
