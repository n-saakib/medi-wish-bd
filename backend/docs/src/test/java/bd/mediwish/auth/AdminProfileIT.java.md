# `AdminProfileIT.java`

Source: [`src/test/java/bd/mediwish/auth/AdminProfileIT.java`](../../../../../../../src/test/java/bd/mediwish/auth/AdminProfileIT.java)

## Purpose

Exercises the new profile routes through the production HTTP security chain and real PostgreSQL. Pins distinct Ticket 08/Ticket 13 mappings and exact six-field summary, full-profile and seven-field address contracts. Username prefix escaping/byte ordering, exact trimmed mobile, case-insensitive email, unknown values, bounded pages and overflow retain their real totals.

Owner APIs create the profile, staged mobile and 0/1/3 addresses; the projection preserves owner ordering and independent current-mobile verification. All registered roles, self and CLOSURE_REQUESTED subjects remain visible to verified Admins. Invalid JSON/body/content type/UUID and oversized bodies have bounded errors and no audit. A deferred commit-failure adapter proves no profile or audit escapes on failure. Per-test captured-output checks omit tracked synthetic contacts/searches and credentials.
