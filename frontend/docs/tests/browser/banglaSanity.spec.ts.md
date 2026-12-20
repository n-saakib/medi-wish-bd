# `tests/browser/banglaSanity.spec.ts`

Source: [`../../../tests/browser/banglaSanity.spec.ts`](../../../tests/browser/banglaSanity.spec.ts)

Ticket 65 sanity cases **S-65-01** and **S-65-02**, tagged `@t65 @t65-sanity @smoke @t65-bn-default`; each finishes in under 60 s. The file runs serially on the production-default site: `beforeAll` calls `bnDefaultSite()` ([`localeSupport.ts`](localeSupport.ts.md)), a second `next start` on the cached-site port (3118) with `MEDI_WISH_DEFAULT_LOCALE` removed, and `afterAll` stops it. Each case opens its own context with `firstVisitContextOptions` (an English browser) and no cookie. Bangla text comes from `messages/bn.json` through `banglaCopy`; the switch is found by role and its Bangla-catalog name.

| Test | What it proves |
| --- | --- |
| S-65-01 | A first visit with no cookie shows `lang="bn"` on `/`, the search results, the Product page, `/cart` and `/sign-in`; the Product is found by search, added to the cart and shown on `/cart` with the cart heading from `bn.json`; a wrong-password sign-in with a synthetic username shows `errors.authenticationFailed`; no hydration error. |
| S-65-02 | On `/cart` the switch (named `English`) turns the page English, a reload keeps it, the switch (named `বাংলা`) turns it back; the address does not change. |

Helpers come from [`banglaJourneySupport.ts`](banglaJourneySupport.ts.md). Written test-first: every case is red until Ticket 65 T2 (catalogs, `language` messages, the default-locale pin and the switch) lands.
