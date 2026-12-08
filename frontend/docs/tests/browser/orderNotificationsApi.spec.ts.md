# `tests/browser/orderNotificationsApi.spec.ts`

Source: [`../../../tests/browser/orderNotificationsApi.spec.ts`](../../../tests/browser/orderNotificationsApi.spec.ts)

Ticket 26 **E2E-26-01** ([`ticket-26-e2e.md`](../../ticket-26-e2e.md#cases)): a guest Order on the packaged jar, with the `capture` provider and the worker on, is sent by SMS once without the guest password. The spec is API-only, so it runs on the `chrome` project and skips itself on `msedge`.

1. An Admin seeds one Product at 41.00, kept under 1,000 with the fee so that the total has no thousands separator. The guest, on the `api` request context, gets the CSRF token, opens the guest binding (`204`, `MW_GUEST_CHECKOUT`) and places one Order (`201` with a password; the response holds no mobile or address).
2. A Moderator on a **separate** request context, so the binding cookie and the staff session never share a cookie jar, waits for the real scheduler to send the SMS: `SENT` within 15 s, `attempts` 1. The context is disposed afterwards.
3. In the run's capture directory (`MEDI_WISH_TEST_NOTIFICATION_CAPTURE_DIR`), no file of any kind (`captureDirectoryFiles`, so a `*.json.tmp` too) holds a form of the guest password: neither a raw form (`secretForms`) nor, once the file text is normalized to upper-case letters and digits (`toUpperCase().replace(/[^0-9A-Z]/g, '')`), the canonical password, so a password split by spaces, dots or line breaks is still caught. Among the complete `*.json` files (`capturedMessages`), exactly one holds this Tracking Number. It is a valid SMS capture file addressed to the Order's delivery mobile, and its text holds the Order total.
4. No table holds a password form or the binding value; the positive control finds the Tracking Number in `orders`. `test-api.log` holds no password form, the guest mobile in either form (`01…` or `8801…`), or the Tracking Number; the positive control finds `HTTP response status=`.
5. `notificationRowCounts` is `{ outbox: 1, deliveries: 1 }`. A replay of the same placement answers `200` without a password, and the counts stay the same.

Tags: `@t26`, `@t26-T5`, `@security`, `@cross-25-26`. Written test-first on 2026-12-07, before the backend: it fails at step 2 until the status route exists.
