# `tests/browser/localeSupport.ts`

Source: [`../../../tests/browser/localeSupport.ts`](../../../tests/browser/localeSupport.ts)

Shared helpers of the Ticket 65 browser specs (not a spec). `localeCookie(locale, now)` builds the `NEXT_LOCALE` cookie (domain `127.0.0.1`, path `/`, `Lax`, one-year expiry); `banglaContext` opens a context with it; `bnDefaultSite()` starts a second storefront with no `MEDI_WISH_DEFAULT_LOCALE` pin; `firstVisitContextOptions` and `readHtmlLang` support the first-visit and `<html lang>` checks. `bengaliDigits`, `latinDigits`, `digitClassNames` (14 digit classes) and `expectedDigitSet`/`expectDigitSet` state and assert which digit set each number class uses (display-only numbers Bengali, formats, copy and dial values Latin, typed fields Latin); `comparableNumber` compares a displayed number across sets. `catalogCopy`, `banglaCopy` and `flattenCatalog` read message catalogs for expected copy.

Unit-checked by [`browserGuards.test.ts`](../browserGuards.test.ts.md).
