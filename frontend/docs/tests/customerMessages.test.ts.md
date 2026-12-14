# `tests/customerMessages.test.ts`

Source: [`tests/customerMessages.test.ts`](../../tests/customerMessages.test.ts)

Unit tests of [`src/lib/customerMessages.ts`](../src/lib/customerMessages.ts.md): the projection accepts every status, a queued event, a followed-up item (with and without a username), an unknown event, 0 items and the contract example of [`customerMessagesContract.json`](fixtures/customerMessagesContract.json.md), and refuses extra, missing or mistyped keys, unknown enums, a failure without a reason, a reason on a non-failure, non-`Z` instants, a mismatched count, a malformed `followedUp`, a repeated `(event, channel, occurrence)` triple and a queued event repeated or alongside a delivery of the same occurrence. Also `openItems`, `followUpMessages` (unknown event types left out), `eventLabelKey`, the read, the follow-up request body (exactly the triples) and the bounded error mapping.

**After Ticket 41 (2026-12-10).** `occurrence` is required: 1 and 200 accepted; missing, 0, -1, 201, fractional, text or `null` refused; two items differing only in occurrence accepted. The read takes 397 items and refuses 398, and reads an answer of up to 256 KiB (refusing 256 KiB + 1, the default 16 KiB being too small). The 397 bound is recomputed from the fixture's 200-entry History bound and the channel rule, and the largest 200-triple body is exactly the fixture's 14 014 bytes, inside 16 KiB. `followUpMessages` returns triples, follows up the three Ticket 41 events, and for 397 open items returns the first 200 in received order, then the rest. `knownEvents` equals the fixture's seven events, each with its own `en.json` label; the Ticket 41 labels match the staff History wording.

## Ticket 38

Knows eight event types, the new `ORDER_CANCELLED` label and its follow-up.


## Ticket 39

Knows nine event types and the `ORDER_REVISED` label; the item bound is 437 (397 plus 2 channels for 20 revisions).

## Ticket 35

The contract list is now eleven event types (Ticket 38's `ORDER_CANCELLED`, then the refund events), and a test pins the three refund labels ("Refund requested", "Refund approved", "Refund not approved"). Merged with Ticket 39 (2026-12-14) the contract list is twelve event types: `ORDER_REVISED` follows `ORDER_CANCELLED`, then the three refund events.

## Ticket 36

The contract list is now thirteen events with `REFUND_COMPLETED` last (after Ticket 39's `ORDER_REVISED` and the refund three), and the refund labels test pins "Refund sent".
