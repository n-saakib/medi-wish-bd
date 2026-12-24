# `AccountClosureCompletionRetentionIT.java`

Source: [`src/test/java/bd/mediwish/catalog/AccountClosureCompletionRetentionIT.java`](../../../../../../../src/test/java/bd/mediwish/catalog/AccountClosureCompletionRetentionIT.java)

Ticket 47 IT-47-10 (tags `integration`, `regression`; `@cross-08-47`): completion keeps exactly the required evidence.

- a: [`ClosureRetentionClassification`](ClosureRetentionClassification.java.md) equals the schema's catalog: every column referencing `users(id)` (`pg_constraint`) plus every `*user_id` column of a base table (`information_schema.columns`). The comparison is shown to fail on a synthetic unclassified and a synthetic classified-but-missing column; the `DELETED` entries equal the four `ClosureDataRemoval` tables plus `current_password_attempt_limits`.
- b (also IT-47-01 b, IT-47-09 d and the other-Customer row of IT-47-06): a Customer with collected, refunded, cancelled, returned and rejected-request Orders, outbox and delivery rows, three addresses, a cart and a merge is closed by the request itself, so history does not keep the account open: `retainedEvidence` and the Order side are byte-identical, the outbox count is unchanged, personal data is removed, sessions are revoked (`account-closed`), exactly one `ACCOUNT_CLOSED` audit row is added, the report figures for the Asia/Dhaka day are equal before and after (`withinDhakaDay`), and a bystander Customer's rows are unchanged while its progress, reads and session refresh still work.
- c: Moderator P records a collection and decides a refund, Admin A demotes P, P completes at once: P keeps its username and loses every other profile field, Moderator M's staff detail still names P as collector and decider (payment block unchanged), P cannot sign in (`401 AUTHENTICATION_FAILED`), and a Customer-only K in the same run becomes `closed:<32 hex>`.

Every Order is built before the closure request.

Test-run fix (2026-12-19): the saved cart lines are removed before the extra Orders are placed (an account Order must match the saved cart) and put back before the closure request.
