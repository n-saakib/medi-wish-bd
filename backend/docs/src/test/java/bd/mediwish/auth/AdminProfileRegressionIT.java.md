# AdminProfileRegressionIT.java

Source: [src/test/java/bd/mediwish/auth/AdminProfileRegressionIT.java](../../../../../../../src/test/java/bd/mediwish/auth/AdminProfileRegressionIT.java)

## Purpose and boundaries

Real HTTP/PostgreSQL regression and security cases for Admin profile access. A real Super Admin demotes and re-promotes an enrolled Admin: revoked tokens stay unusable, fresh Moderator sign-in requires MFA, and verified Moderators still cannot use either route. Every denial is bounded and has no audit row.

The existing ConcurrentRoleChangeIT.GatedWrites adapter forces both transaction orders with PostgreSQL lock-wait evidence. A demotion that wins denies the waiting read; a read already authenticated finishes with the exact profile keys and one view event before demotion. Subsequent reads fail in both orders. No production hook is added.

Deletion removes search/detail visibility immediately while the prior view event survives with its subject foreign key nulled and actor retained. A schema-scoped check-constraint/enum/visibility-list tripwire requires an explicit decision for every future Account Closure state.

Malformed and oversized JSON, literal wildcard/injection probes, oversized filters, five control characters in all three filters, and non-string JSON values have exact successful-empty or invalid-request outcomes. Replay returns identical data and creates two request-correlated events. Response omission checks and per-test captured-output checks protect credentials, unrelated synthetic users and filter values. Guessed-identifier coverage remains in AdminProfilePermissionIT. Integration, regression and security tags select the class; each test clears the shared gates, and class cleanup closes its app and schema.