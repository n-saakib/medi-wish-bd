# `GuestPasswordViews.java`

Source: [`src/main/java/bd/mediwish/order/GuestPasswordViews.java`](../../../../../../../src/main/java/bd/mediwish/order/GuestPasswordViews.java)

Ticket 45 answer of a regeneration command, keys in contract order: `Result(commandId, outcome, recordedAt, credentialVersion, password, replayed)`. `credentialVersion` is the Order's version after the command. `password` is the display form (`XXXX-XXXX-XXXX`) only in the one fresh `VERIFIED` answer and `null` in a replay and a `NOT_VERIFIED` answer. `Result.toString()` omits the password, so the answer cannot reach a log through the record.

Covered by `GuestPasswordServiceTest` and `GuestPasswordRegenerationIT`.
