# `PublicCartRegressionIT.java`

Source: [`src/test/java/bd/mediwish/catalog/PublicCartRegressionIT.java`](../../../../../../../src/test/java/bd/mediwish/catalog/PublicCartRegressionIT.java)

## Purpose

Ticket 23 T6 backend regression, security and recovery guards for `POST /api/cart/quote`. Tags: `integration`, `regression`; S-1 and S-2 add `security`, Rec-1 and Rec-2 add `recovery`. Each case owns its schema and application and asserts the quote status first. C-1 lives in [`ConcurrentCartQuoteIT`](ConcurrentCartQuoteIT.java.md).

| Method | ID | Checks |
| --- | --- | --- |
| `aBoxOfStripsIsPricedPerSaleUnitWithoutPackConversion` | R-1 | A `Box of 50 strips` at quantity 2 is 2 x the box price; the Sale Unit text is unchanged. |
| `quotingAndRejectedQuotesChangeNoRowInAnyTable` | R-2 | `fingerprints` (row count and `md5(string_agg)` of every table in the run's schema, read through `api.database().single`) with tables in name order (`json_object_agg ... ORDER BY t`) is equal before and after valid quotes, every IT-5 invalid body, a body padded past 16 KiB and a `text/plain` body; no table name contains `cart` (E1; Ticket 24 must narrow this check when it adds an account cart table). |
| `aReplayedQuoteReturnsTheSameBodyAndChangesNothing` | R-3 | Three replays return the identical body and change no table. |
| `oversizedAndDeeplyNestedBodiesAreBoundedAndNeverEchoed` | S-1 | Over 16 KiB (a 17,000-letter id and whitespace padding), nesting beyond Jackson's depth limit (unreadable JSON) and shallow nesting in `lines`, an id and a quantity: bounded `400 INVALID_REQUEST`, input never echoed. |
| `logsOmitProductIdsNamesAndRejectedValues` | S-2 | With `OutputCaptureExtension`, after a mixed quote and rejected bodies (its own, every IT-5 invalid body, a padded over-16 KiB body and a `text/plain` body), the captured output omits every Product id, the name prefix, the unknown id and a unique word used as a rejected `price` value and as an unknown key; positive control `"message":"HTTP response status=`. |
| `aQuoteAfterAnApiRestartReturnsTheSameBody` | Rec-1 | `DiscountTestApi.restart(TODAY)` relaunches Spring on the same schema; the next quote body is identical. |
| `aDatabaseOutageIsABoundedInternalErrorAndTheQuoteRecoversWithoutRestart` | Rec-2 | A second application on the same schema reaches PostgreSQL through [`DisconnectableTcpProxy`](../health/DisconnectableTcpProxy.java.md) (as `HealthIT`); disconnected, the quote is `500 INTERNAL_ERROR` with `no-store`, no cookie and no id echo; reconnected, it returns the same body within 15 s without a restart. |

## Running it alone

```powershell
.\mvnw.cmd -o verify "-Dit.test=PublicCartRegressionIT" "-Dtest=NONE" "-Dsurefire.failIfNoSpecifiedTests=false"
```

## Verification

Red run 2026-12-04 14:08-14:10 at `70521c5` (test files uncommitted), before any production cart class: `.\mvnw.cmd -o test-compile failsafe:integration-test failsafe:verify "-Dit.test=PublicCartQuoteIT,PublicCartRegressionIT,ConcurrentCartQuoteIT"` ran 20 tests with 20 failures, each `[quote status] expected: 200 but was: 403` (the CSRF filter answers `403 ACCESS_DENIED` until T4 exempts the route; a GET answers `401 AUTHENTICATION_REQUIRED`). The green run after T4 is recorded in the ticket's T5/T6 evidence.

## Ticket 24 change

R-2 no longer asserts that no table named like `cart` exists: Ticket 24 adds `cart_lines` and `cart_merges`. It now asserts both tables hold zero rows before and after the guest quotes and rejected quotes, so the guest quote still stores no cart (E1). Run 2026-12-05 with the Ticket 24 working changes: 7 of 7 passed.
