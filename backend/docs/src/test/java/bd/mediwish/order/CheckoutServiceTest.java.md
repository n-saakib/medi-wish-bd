# `CheckoutServiceTest.java`

Source: [`src/test/java/bd/mediwish/order/CheckoutServiceTest.java`](../../../../../../../src/test/java/bd/mediwish/order/CheckoutServiceTest.java)

Ticket 25 U-B13 to U-B17 for [`CheckoutService`](../../../../../main/java/bd/mediwish/order/CheckoutService.java.md) with mocked collaborators and real transaction templates over a stub manager:

| Case | What it proves |
| --- | --- |
| U-B13 | A known placement answers before pricing, hashing or writing; other details are `PLACEMENT_CONFLICT` with the stored Tracking Number. |
| U-B14 | The User row lock precedes every other write-step call (`InOrder`); a closing account, a changed cart or a foreign saved address writes nothing. |
| U-B15 | A winner found inside the lock is replayed; a guest insert that loses to a parallel winner replays or conflicts without the password. |
| U-B16 | A taken Tracking Number is retried; after five, `IllegalStateException` with no lines or outbox. |
| U-B17 | An account Order inserts the Order, lines and one outbox row, then empties the cart; a guest Order stores the verifier of the shown password and touches no cart, and its steps run in order (`InOrder`): read-only lookup, read-only `REPEATABLE_READ` pricing (the Product and price reads fall inside that transaction), Argon2 with no transaction open, then the `READ_COMMITTED` write. |

10 tests.

Ticket 32: a guest without an email stores none, answers `passwordEmail:false` and never reads the option; with an email it is stored, fingerprinted and offered only while the option is on; `toString` stays redacted.
## Ticket 27 online payment start

Requests and summaries carry the payment method (`COD`); behavior unchanged.
