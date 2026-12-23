# `HealthIT.java`

Source: [`src/test/java/bd/mediwish/health/HealthIT.java`](../../../../../../../src/test/java/bd/mediwish/health/HealthIT.java)

The public health probes, the answer to a refused request and the protected diagnostics, over real HTTP and PostgreSQL, on one application per class. The monitor is off (`TestDatabase`). The role and method matrix and the Actuator tooling paths are in [`RouteAccessIT`](../catalog/RouteAccessIT.java.md); a database outage is in [`OperationalSignalsIT`](../catalog/OperationalSignalsIT.java.md); a restart that applies no migration again is in [`EnvironmentIsolationIT`](../catalog/EnvironmentIsolationIT.java.md). Every response of `TestApplication.send` is also checked for `no-store` and a new request ID. 4 tests.

| Test | What it proves |
| --- | --- |
| `theProbesAreMinimalAndTheDatabaseIsMigrated` | Liveness and readiness, without a token and as an Admin: `200`, body exactly `{"status":"UP"}`, JSON; `HEAD` is `200` without a body. JPA is open, Liquibase is present and the changelog has run in the schema. |
| `errorsAndRequestIdsAreBoundedAndPrivate` | Eight concurrent refused requests (Actuator, API docs, unknown path), one with an unsafe caller request ID: `401` with only `code`, `message`, `requestId` under 512 bytes; eight different server UUIDs, each in exactly one log line; no path, query, header or caller value in bodies or log. A `POST` on a probe is `403` without a CSRF token and `401` with one, so CSRF is checked first. |
| `aForgedExpiredRevokedOrDemotedTokenReadsNoDiagnostics` | IT-53-11: forged, expired, revoked and role-API-demoted tokens get `401` on health, metrics and one metric (the demoted reader is a Moderator: a plain Admin may change only non-Admin roles); Moderator and Admin read, health with the `operations` component. |
| `unknownMetricsAndMalformedTagsAnswerWithoutEcho` | IT-53-11: an unknown metric and unmatched `tag` values are Actuator `404`, a `tag` without a colon `400` under 512 bytes, and no tag value is echoed. |
