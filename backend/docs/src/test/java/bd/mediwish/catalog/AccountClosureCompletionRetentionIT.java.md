# `AccountClosureCompletionRetentionIT.java`

Source: [`src/test/java/bd/mediwish/catalog/AccountClosureCompletionRetentionIT.java`](../../../../../../../src/test/java/bd/mediwish/catalog/AccountClosureCompletionRetentionIT.java)

Ticket 47 IT-47-10 (tags `integration`, `regression`; `@cross-08-47`): completion keeps exactly the required evidence.

- a: [`ClosureRetentionClassification`](ClosureRetentionClassification.java.md) equals the schema's catalog: every column referencing `users(id)` (`pg_constraint`) plus every `*user_id` column of a base table (`information_schema.columns`). The comparison is shown to fail on a synthetic unclassified and a synthetic classified-but-missing column; the `DELETED` entries equal the four `ClosureDataRemoval` tables plus `current_password_attempt_limits`.
- b: a Customer with collected, refunded, cancelled, returned and rejected-request Orders, outbox and delivery rows completes through E1: `retainedEvidence` and the Order side are byte-identical, the outbox count is unchanged, personal data is removed, sessions are revoked (`account-closed`), exactly one `ACCOUNT_CLOSED` audit row is added, and a bystander Customer's fingerprint is unchanged.
- c: Moderator P records a collection and decides a refund, Admin A demotes P, P completes at once: P keeps its username and loses every other profile field, Moderator M's staff detail still names P as collector and decider (payment block unchanged), P cannot sign in (`401 AUTHENTICATION_FAILED`), and a Customer-only K in the same run becomes `closed:<32 hex>`.

Every Order is built before the closure request.

Test-run fix (2026-12-19): the saved cart lines are removed before the extra Orders are placed (an account Order must match the saved cart) and put back before the closure request.
