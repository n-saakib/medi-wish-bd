# `CancellationRequestTestApi.java`

Source: [`src/test/java/bd/mediwish/catalog/CancellationRequestTestApi.java`](../../../../../../../src/test/java/bd/mediwish/catalog/CancellationRequestTestApi.java)

Ticket 43 shared IT helper (e2e plan section 5, C17), through the real HTTP API and PostgreSQL only; it wraps `CancellationTestApi`.

- **Paths and bodies:** `requestPath`, `notePath`, `requestBody(version, reason, note)` and `noteBody(version, note)` in contract key order; `syntheticRequestNote` and `syntheticCoordinationNote` (distinct, bounded, control-free, no real names); constants `CUSTOMER_REQUEST`, `STORE_CAUSED`, `MAX_NOTES` (20), `MAX_NOTE` (500), `REQUEST_KEYS`, `NOTE_KEYS`, `QUEUE_KEYS`, `STAFF_KEYS`, `REQUESTED`, `NON_STAFF_FORBIDDEN_KEYS`.
- **Commands:** `request`, `note` (raw-body and convenience overloads) and `raw` (explicit media type and body for `415` and unparseable bodies).
- **Builders:** `outOrder`, `failedOrder`, `requestedOrder` (asserts `200`, the version bump, the stored row and the request id equal to `X-Request-ID`), `noted`; `refusedRequest` and `refusedNote` (the refusal, the unchanged version and `written`).
- **Projections:** `staffDetail` (exact keys with `cancellationRequest` after `assignments`), `cancellationRequest`, `expectRequest`, `staffView`, `queueItem` (nine keys), `optionShown`.
- **SQL:** `cancelRequestRows`, `noteRows`, `requestCount`, `requestTables`, `written` (Ticket 37 to 42 rows plus both request tables), `tableFingerprint` and `r1Fingerprint` (catalog, lines, revisions, collections, refunds, per-type outbox counts, the Order's money, snapshot, status, assignment and review rows; the table reads are whole-table, so both readings must be taken with no other actor writing), `status`, `events`, `outbox`, `holdOrder` and `pid` for the concurrency ITs.

Notes are compared by equality or length only and are never printed.
