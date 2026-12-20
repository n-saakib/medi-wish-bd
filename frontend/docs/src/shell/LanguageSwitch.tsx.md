# `src/shell/LanguageSwitch.tsx`

Source: [`src/shell/LanguageSwitch.tsx`](../../../src/shell/LanguageSwitch.tsx)

## Purpose

The one বাংলা / English switch in every header (Ticket 65, owner decision OQ2).

## Export

### `LanguageSwitch()`

A client component rendering one `type="button"` ghost button that shows the **other** language in its own script: `English` on a Bangla page and `বাংলা` on an English one, in a `<span lang="en">` or `<span lang="bn">`. The visible text is the accessible name, so the button has no `aria-label` and no pressed or current state (it is an action, not a toggle). The text comes from the `language` catalog keys `switchToEnglish` and `switchToBangla`.

Clicking writes `NEXT_LOCALE=<target>; Path=/; Max-Age=31536000; SameSite=Lax` (plus `Secure` over HTTPS; not `HttpOnly`, because this script writes it) and calls `router.refresh()`. No URL, storage or account data changes; the cookie lives only in the browser.

## Use cases and boundaries

Rendered by [`SiteHeader`](SiteHeader.tsx.md), [`StaffHeader`](StaffHeader.tsx.md), [`DeliveryHeader`](DeliveryHeader.tsx.md) and [`AuthHeader`](AuthHeader.tsx.md). It is a native button, so Enter and Space activate it and the 44 px target and amber focus ring come from `.btn`.

## Verification

`tests/LanguageSwitch.test.tsx` (U-F8) checks the text and `lang` per locale, the cookie attributes, the refresh and the four headers; the keyboard and the cross-tab behavior are browser cases.
