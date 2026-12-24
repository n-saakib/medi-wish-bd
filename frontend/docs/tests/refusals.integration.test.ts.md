# `tests/refusals.integration.test.ts`

Source: [`../../tests/refusals.integration.test.ts`](../../tests/refusals.integration.test.ts)

## Purpose and behavior

One real refusal per frontend client. Each row makes the client's own call, requires the `ApiError` status and code the client reports, and checks the raw answer with `expectEnvelope` of [`integrationSupport.ts`](integrationSupport.ts.md): bounded, correlated and `no-store`. The role rules of every other route are the backend's security tests. Needs no harness; one Customer is registered and each Customer row signs in again. The test API must answer English text.

| Table | Rows | Extra checks |
| --- | --- | --- |
| Without a session, `401 AUTHENTICATION_REQUIRED` | closure, own User, User search, profile, Order history, account placement, staff Product list, report export, catalog export, catalog import, image upload | The placement is not echoed; `WWW-Authenticate: Bearer` on the catalog export, import and upload; no attachment on a refused export; the exact English message on import and upload |
| A Customer, `403 ACCESS_DENIED` | import preview, Admin profile search, both store settings writes, staff Order queue, Order messages, work queues, staff Most Sold, staff access, Discounts | The Order id of the messages read is not echoed |
| Without its proof | guest binding with a forged CSRF token (`403`), password email for an unknown Order (`401 AUTHENTICATION_FAILED`), recovery with an unusable code (`400 RECOVERY_CODE_INVALID`) | The forged token is not echoed and no `MW_GUEST_CHECKOUT` cookie is set |

The Customer table formats its title with `%s`, because Vitest cuts a `$client` value at 40 characters.
