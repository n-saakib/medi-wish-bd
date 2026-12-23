# AdminProfileRegressionIT.java

Source: [src/test/java/bd/mediwish/auth/AdminProfileRegressionIT.java](../../../../../../../src/test/java/bd/mediwish/auth/AdminProfileRegressionIT.java)

## Purpose and boundaries

Real HTTP/PostgreSQL regression and security cases for Admin profile access. The order of an Admin's demotion and their profile read is proved in `ConcurrentRoleChangeIT`.

Deletion removes search/detail visibility immediately while the prior view event survives with its subject foreign key nulled and actor retained. A schema-scoped check-constraint/enum/visibility-list tripwire requires an explicit decision for every future Account Closure state.

Malformed and oversized JSON, literal wildcard/injection probes, oversized filters, five control characters in all three filters, and non-string JSON values have exact successful-empty or invalid-request outcomes. Replay returns identical data and creates two request-correlated events. Response omission checks and per-test captured-output checks protect credentials, unrelated synthetic users and filter values. Guessed-identifier coverage remains in AdminProfilePermissionIT. Integration, regression and security tags select the class; class cleanup closes its app and schema.

Ticket 47 change: `everyAccountStateRequiresAnExplicitVisibilityDecision` is now a three-state decision. The `ck_users_account_state` states must be exactly ACTIVE, CLOSURE_REQUESTED and CLOSED, equal `AccountState.values()`, and each must be classified once as visible (`ACTIVE`, `CLOSURE_REQUESTED`: `AdminProfileRules.VISIBLE_STATES`, unchanged) or hidden (`CLOSED`, the retained tombstone). `VISIBLE_STATES` must not contain CLOSED. A fourth, unclassified state still fails the case.
