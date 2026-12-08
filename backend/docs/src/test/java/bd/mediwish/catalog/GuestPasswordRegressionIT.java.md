# `GuestPasswordRegressionIT.java`

Source: [`src/test/java/bd/mediwish/catalog/GuestPasswordRegressionIT.java`](../../../../../../../src/test/java/bd/mediwish/catalog/GuestPasswordRegressionIT.java)

Ticket 45 R1, R2 and the log rule (C10, C11). A Moderator cannot reach a registered account through the guest-password route or the Admin recovery routes; no route resets by mobile or in bulk; the API log after fresh, replayed, not-verified, stale, raced and refused commands holds no password, note, verifier, Tracking Number, Order id or mobile; a demoted Moderator's session ends, and a Customer, Delivery Person or anonymous caller is refused. 4 tests.
