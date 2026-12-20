# `tests/locale.test.ts`

Source: [`tests/locale.test.ts`](../../tests/locale.test.ts)

Ticket 65 U-F1, written test-first on 2026-12-20. Unit checks of the locale rules in `src/i18n/locale.ts`: the supported locales are exactly `bn` and `en`; the cookie is named `NEXT_LOCALE`; `resolveLocale(cookie, fallback)` returns the cookie when it is `bn` or `en` and the fallback (default `bn`) for a missing, empty, wrongly cased, unsupported or tampered value.

Red until Ticket 65 T2 adds the module (the import fails). No network or server.
