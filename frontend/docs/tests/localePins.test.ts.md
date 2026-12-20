# `tests/localePins.test.ts`

Source: [`tests/localePins.test.ts`](../../tests/localePins.test.ts)

Ticket 65 U-F14 (T2 part), written test-first on 2026-12-20. Checks that the browser run pins the English default: `playwright.config.ts` `webServer.env.MEDI_WISH_DEFAULT_LOCALE` is `en` (and `bn` when the run's environment asks for it), and `storefrontEnvironment(apiOrigin, siteOrigin, extraEnv?)` in [`storefrontServer.ts`](browser/storefrontServer.ts.md) pins `en` over an inherited value, deletes the key for `{ MEDI_WISH_DEFAULT_LOCALE: undefined }`, accepts `bn`, and keeps its other settings (the one case that passes today).

Red until Ticket 65 T2. The `testApi.ts` pin is covered in [`testApi.test.ts`](testApi.test.ts.md) (T4).
