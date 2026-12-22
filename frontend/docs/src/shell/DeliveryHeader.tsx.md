# `src/shell/DeliveryHeader.tsx`

Source: [`src/shell/DeliveryHeader.tsx`](../../../src/shell/DeliveryHeader.tsx)

## Purpose

Header of the `(delivery)` route group (Ticket 40 §8): `header.delivery-top` with the shared [`Logo`](Logo.tsx.md) and, once a session is known, the username (one line, truncated with an ellipsis when long so the 375 px header never overflows; the full name is in the text and `title`; the logo, language switch and sign-out button keep their full width) and a sign-out `icon-btn` (`logout` icon, labelled from `header.signOut`).

## Verification

Covered by the `/delivery` browser specs ([ticket-40-e2e.md](../../ticket-40-e2e.md)); `npx tsc --noEmit` and `npm run lint` on 2026-12-09.

## Ticket 65

The [`LanguageSwitch`](LanguageSwitch.tsx.md) sits in the row beside the username and the sign-out button, and shows even before a session is known (white on the brand header).
