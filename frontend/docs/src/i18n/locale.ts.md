# `src/i18n/locale.ts`

Source: [`src/i18n/locale.ts`](../../../src/i18n/locale.ts)

## Purpose

The pure locale contract of Ticket 65: Bangla (`bn`) is the default language and English (`en`) the only other one. It has no framework imports, so server code, client code and tests share it.

## Exports

- `locales` (`['bn', 'en']`) and the `Locale` type.
- `localeCookie` (`NEXT_LOCALE`) and `localeCookieMaxAgeSeconds` (one year): the cookie the [`LanguageSwitch`](../shell/LanguageSwitch.tsx.md) writes and [`request.ts`](request.ts.md) reads.
- `resolveLocale(cookie?, fallback?)`: the cookie when it is exactly `bn` or `en`, else the fallback when that is exactly `bn` or `en`, else `bn`. Matching is exact: `EN`, `bn-BD`, an empty or an oversized value all fall through. It never throws and never reads `Accept-Language`.

## Use cases and boundaries

The fallback is the server environment variable `MEDI_WISH_DEFAULT_LOCALE`, which exists only so the browser suites can keep the existing English expectations (`playwright.config.ts`, `tests/browser/storefrontServer.ts`). Production leaves it unset, so a first visit is Bangla for every visitor and role. The cookie holds no personal data and is not touched by sign-in or sign-out.

## Verification

`tests/locale.test.ts` (U-F1) covers the matrix of cookie and fallback values.
