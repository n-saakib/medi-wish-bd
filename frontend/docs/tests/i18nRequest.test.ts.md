# `tests/i18nRequest.test.ts`

Source: [`tests/i18nRequest.test.ts`](../../tests/i18nRequest.test.ts)

Ticket 65 U-F2, written test-first on 2026-12-20. Runs the `src/i18n/request.ts` config callback with `next/headers` and `next-intl/server` mocked. Covers the `NEXT_LOCALE` cookie by `MEDI_WISH_DEFAULT_LOCALE` matrix (valid cookie wins; missing, empty, tampered or unsupported values fall back to the variable, then to `bn`); the config serves exactly `messages/en.json` or `messages/bn.json` (the `bn` case also checks that the `language` namespace has the two frozen keys with Bengali script, which the T2 scaffold can satisfy; it does not compare with `en.json`) and never merges them (the `bn.json` import is a variable path so a missing file fails only its test); and `Accept-Language` is ignored (`headers()` is never called).

Red until Ticket 65 T2: today `request.ts` always returns `en`.
