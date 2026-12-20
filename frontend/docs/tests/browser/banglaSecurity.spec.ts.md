# `tests/browser/banglaSecurity.spec.ts`

Source: [`../../../tests/browser/banglaSecurity.spec.ts`](../../../tests/browser/banglaSecurity.spec.ts)

Ticket 65 security cases, tagged `@t65`, `@t65-T6` and `@security`. Helpers: [`localeSupport.ts`](localeSupport.ts.md), [`cartSupport.ts`](cartSupport.ts.md), [`catalogSupport.ts`](catalogSupport.ts.md).

- **SEC-65-01 hostile locale cookie** (`@t65-bn-default`) — runs on `bnDefaultSite()`, the second server with no pin, where the fallback is Bangla. Raw requests and page loads send `NEXT_LOCALE` as empty, `xx`, `EN`, `bn-BD`, `"><script>`, 4,000 characters, `en%00`, an exact `en`, and a duplicate cookie. Each is answered (never `5xx`; a server header-size refusal of the oversized value is accepted), shows `lang="bn"` except for the exact `en` (the duplicate may show either valid language: Next's first-cookie rule), never reflects the value in the HTML, and raises no console error.
- **SEC-65-03 the switch cannot redirect or leak** — on the pinned site in a Bangla context, with return-path shaped queries (`?next=//evil.test`, `?returnTo=https://evil.test`, an encoded `/\evil.test`) on a Product page, a click on the header switch keeps the URL exactly, never puts a locale in it, requests nothing from `evil.test`, writes no cookie but `NEXT_LOCALE` and stores `en`.

Written test-first on 2026-12-20; not run (no browser run was allowed). The switch (T2) and the production default do not exist yet, so every case is red until they do.

First focused browser run (2026-12-20): SEC-65-03 ignores the API's own `XSRF-TOKEN` cookie (set on the shared `127.0.0.1` host by the session restore) when it checks that only `NEXT_LOCALE` is written.
