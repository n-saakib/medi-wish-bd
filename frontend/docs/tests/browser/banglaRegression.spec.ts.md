# `tests/browser/banglaRegression.spec.ts`

Source: [`../../../tests/browser/banglaRegression.spec.ts`](../../../tests/browser/banglaRegression.spec.ts)

Ticket 65 regression cases, tagged `@t65`, `@t65-T6` and `@regression`. Helpers: [`localeSupport.ts`](localeSupport.ts.md), [`storefrontServer.ts`](storefrontServer.ts.md), [`catalogExportSupport.ts`](catalogExportSupport.ts.md), [`reportsSupport.ts`](reportsSupport.ts.md).

- **R-65-02 the English pin** — without the opt-in the pinned site (3115), a second server on the cached port (3118) and the outage server (3116 shifted, API closed, on `/categories`) all answer `lang="en"`, and the API's bounded message for an empty registration has no Bengali characters. With the opt-in (`@t65-bn-default`, `bnDefaultSite`, no pin) the first visit is `bn` and `Accept-Language: bn` gives a Bengali API message that differs from the English one.
- **R-65-03 no locale leak through caches** (`@cross-20-65`) — a Bangla and an English context load `/`, a category page and a Product page on the pinned and the cached second site: each shows its own `lang`, no response is `public` or `s-maxage`, `/staff`, `/admin/users` and `/track` stay `no-store`, and a staff rename of a Product is seen by both contexts.
- **R-65-04 export files unchanged** (`@cross-22-65`, `@cross-51-65`) — the catalog CSV and XLSX and a report CSV are downloaded through the UI in Bangla and in English: file names and headers are equal, figures are Latin, the catalog CSV is byte-equal, the report is equal apart from `generatedAt` and `dataAsOf`, and no file holds a Bengali digit.

Written test-first on 2026-12-20; not run (no browser run was allowed). It needs the cookie and pin (T2) and the Bangla catalog.
