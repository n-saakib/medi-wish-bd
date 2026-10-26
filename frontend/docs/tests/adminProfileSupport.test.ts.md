# `tests/adminProfileSupport.test.ts`

Source: [source](../../tests/adminProfileSupport.test.ts).

## Purpose

Unit coverage of the public Ticket 13 browser support helpers with `node:child_process` mocked. Tests pin the subject-only PROFILE_VIEW predicate and ordering, captured-id retention projection, synthetic-user-only deletion, empty collections and missing/corrupt projections. Unsafe schemas, non-UUID ids and invalid usernames fail before issuing SQL. Explicit loopback/schema test environments are stubbed and restored per case; no real psql process runs.

Observed red before helper creation and before retention/deletion exports, then 17 cases passed on 2026-10-25. These units validate the fixture helper boundary; live browser/API acceptance is a separate gate.
