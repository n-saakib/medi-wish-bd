# `src/i18n/request.ts`

Source: [`../../../src/i18n/request.ts`](../../../src/i18n/request.ts)

## Purpose

This is the `next-intl` request configuration. It chooses the current locale (Bangla by default, Ticket 65) and loads that language's message catalog for server components such as the root layout and route pages.

## Export

### Default `getRequestConfig(...)`

The default export is the request configuration produced by `getRequestConfig`. Its callback reads the `NEXT_LOCALE` cookie with `cookies()` and returns:

- `locale`: `resolveLocale(cookie, process.env.MEDI_WISH_DEFAULT_LOCALE)` from [`locale.ts`](locale.ts.md): the cookie when it is exactly `bn` or `en`, else the test pin when that is exactly `en` or `bn`, else `bn`. `Accept-Language` and every other request header are never read;
- `messages`: the whole [`bn.json`](../../messages/bn.json.md) or [`en.json`](../../messages/en.json.md), loaded by dynamic import. English is never merged into Bangla, so a key missing from `bn.json` shows its key path.

Reading the cookie makes a route render per request; store routes already do, and the auth and staff entry shells are no longer statically generated.

## Use cases and boundaries

`next-intl` consumes this configuration for each request, `getTranslations`, `getLocale` and `getFormatter` in server components resolve from it, and the root layout sets `<html lang>` from it. The [`LanguageSwitch`](../shell/LanguageSwitch.tsx.md) changes the cookie; `MEDI_WISH_DEFAULT_LOCALE` is a test-only knob that production leaves unset. Only `bn` and `en` exist: another language needs a new catalog and an explicit change to `locale.ts`.

## Verification

The Next.js build exercises plugin discovery and message loading. TypeScript checking verifies the imported JSON and configuration shape. The visible message consumers are documented in [`src/app/layout.tsx`](../app/layout.tsx.md), [`src/app/(store)/page.tsx`](../app/(store)/page.tsx.md) and the other route and component pages listed in the [index](../../index.md).
