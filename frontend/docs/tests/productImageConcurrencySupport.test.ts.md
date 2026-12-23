# Product image concurrency fixture unit checks

Mirrors `tests/productImageConcurrencySupport.test.ts`.

The unit suite keeps the real harness-schema guard and replaces only `spawn`, `psql` and Playwright polling. A controlled child exposes writable/readable streams and records lock SQL and cleanup; no subprocess, database or application server starts.

Cases refuse an injected Product id, a non-loopback host and a non-isolated port before spawning. Positive cases check readiness, missing-row refusal, exact owned Product selection, the statement bound, callback pid and rollback without a kill. A failure case proves private diagnostics stay out of the result and callback errors survive cleanup. Observer cases verify recursive checked-role SQL rooted at the exact holder, exclusion of the root and rejection of a queue shorter than expected. Mocked units protect the SQL boundary; native PostgreSQL characterization separately proves direct and transitive waiters are counted correctly.

Run `npx vitest run --project unit tests/productImageConcurrencySupport.test.ts`. These deterministic units protect the fixture's isolation and cleanup; the corresponding E2E tests still require real PostgreSQL to prove queueing, concurrency and durable image invariants.
