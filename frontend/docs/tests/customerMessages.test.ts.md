# `tests/customerMessages.test.ts`

Source: [`tests/customerMessages.test.ts`](../../tests/customerMessages.test.ts)

Unit tests of [`src/lib/customerMessages.ts`](../src/lib/customerMessages.ts.md): the projection accepts every status, a queued event, a followed-up item (with and without a username), an unknown event and 0 or 8 items, and refuses extra, missing or mistyped keys, unknown enums, a failure without a reason, a reason on a non-failure, non-`Z` instants, a mismatched count, more than 8 items, a malformed `followedUp`, a repeated `(event, channel)` pair and a queued event repeated or alongside a delivery. Also `openItems`, `followUpMessages` (unknown event types left out), `eventLabelKey`, the read, the follow-up request body (exactly the pairs) and the bounded error mapping.
