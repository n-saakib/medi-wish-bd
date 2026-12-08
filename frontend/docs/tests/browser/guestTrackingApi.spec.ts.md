# `tests/browser/guestTrackingApi.spec.ts`

Source: [`../../../tests/browser/guestTrackingApi.spec.ts`](../../../tests/browser/guestTrackingApi.spec.ts)

Ticket 30 **E2E-30-03** API contract: lookup answers `204` with an empty body and one `MW_GUEST_ORDER` cookie (HttpOnly, `SameSite=Strict`, `Path=/api/guest-orders`, session-only) whose signed token holds exactly the planned claims; `GET current` answers the tracked Order (`no-store`, `X-Request-ID`, no `id`); input is stripped, upper-cased and hyphen-optional (the normalized pair's read passes `expectTrackedOrder`); shape errors, an over-limit body (`bodyLimitBytes`, `paddedJson`) and a wrong content type are `400`/`415 INVALID_REQUEST` and not counted; a missing CSRF token is `403`; lookups and reads change no Order row (`storedOrders`).

Tags: `@t30`, `@t30-T5`, `@security`. Written test-first on 2026-12-08: fails until the Ticket 30 feature exists. Coverage and steps: [ticket-30-e2e.md](../../ticket-30-e2e.md).
