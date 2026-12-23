# `tests/locale.test.ts`

Source: [`tests/locale.test.ts`](../../tests/locale.test.ts)

Ticket 65 U-F1, written test-first on 2026-12-20. Unit checks of the locale rules in `src/i18n/locale.ts`: the supported locales are exactly `bn` and `en`; the cookie is named `NEXT_LOCALE`; `resolveLocale(cookie, fallback)` returns the cookie when it is exactly `bn` or `en`; otherwise (missing, wrongly cased or unsupported) the fallback when that is exactly `bn` or `en`, and else `bn`.

Red until Ticket 65 T2 adds the module (the import fails). No network or server.
