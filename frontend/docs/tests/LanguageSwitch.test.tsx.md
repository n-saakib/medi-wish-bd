# `tests/LanguageSwitch.test.tsx`

Source: [`tests/LanguageSwitch.test.tsx`](../../tests/LanguageSwitch.test.tsx)

Ticket 65 U-F8, written test-first on 2026-12-20. Mounted checks of `src/shell/LanguageSwitch.tsx` inside the store, staff, delivery and sign-in headers, rendered in `en` and `bn` through [`renderWithSession`](renderWithSession.ts.md): exactly one button whose label is a `span[lang]` naming the other language; no `aria-label`, `aria-pressed` or `aria-current`; a click writes only the `NEXT_LOCALE` cookie (`Path=/`, `Max-Age=31536000`, `SameSite=Lax`, no `HttpOnly`, no `Secure` over http), calls `router.refresh()` once and leaves the URL and `localStorage` alone; the sign-in header holds the switch and the back link in one group. The keyboard case checks a `type="button"` element whose Enter keydown and Space keyup are not cancelled (jsdom does not turn keys into clicks, so the real key presses are in the browser spec `banglaDefault.spec.ts`, E2E-65-03).

Red until Ticket 65 T2 (the component and `bn.json` are missing).
