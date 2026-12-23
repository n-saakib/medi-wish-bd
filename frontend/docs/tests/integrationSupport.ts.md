# `tests/integrationSupport.ts`

Source: [`../../tests/integrationSupport.ts`](../../tests/integrationSupport.ts)

## Purpose and behavior

What the API integration tests share. It is not a test. Journey steps go through the real `src/lib` clients; plain requests are only for what a client hides. It reads `MEDI_WISH_API_URL` when a helper is called, so a case that needs no harness still loads. A failing helper names its step and prints no password, token, mobile or Tracking Number.

| Export | Use |
| --- | --- |
| `apiBase` | The API URL; fails with a setup message when `MEDI_WISH_API_URL` is missing. |
| `syntheticUser`, `syntheticAddress` | Synthetic values only; nothing is registered. A username prefix has at most 11 characters. |
| `freshUser` | Registers a User without email; a staff role uses `grantRole` and needs the [test API](browser/testApi.ts.md) harness. A DeliveryPerson's prefix is `aa.dp`, so the picker lists them on its first page. |
| `signedIn` | A new real session client, signed in. Call it once per phase: the access token lives 10 seconds. |
| `anonymousSession` | Sends a client's own request without a Bearer token. |
| `recordingFetch` | Keeps a copy of the last raw answer behind a client call (`last()`). |
| `send` | A plain request, answered as status, headers, raw bytes, text and JSON body. |
| `expectEnvelope` | Status, `no-store`, exactly `code`, `message` and `requestId`, the header's request id, the size bounds and no sent value in the answer. |
| `refusal` | The status and code of the `ApiError` a call throws; fails when it throws none. |
| `guestSession` | One browser's cookies; a guest with its CSRF token and checkout binding. |
| `seedProduct` | Harness. An active medicine at a price, made by its own Admin. |
| `placeAccountOrderFor`, `placeGuestOrderFor` | One COD Order; the guest one takes the price given to `seedProduct` and answers the guest password. |
| `guestOrderId`, `staffOrder` | Staff reads: the id behind a guest Tracking Number, and the staff Order detail. |
| `outForDelivery` | Confirms a Placed Order that needs no review, assigns and picks it up; answers the new version. |
| `deliveredMinute` | The whole UTC minute of an Order's last Delivered entry, as a collection time. |

## Verification

On 2026-12-24 (revision `3303d31e` plus this change) every helper ran against the packaged jar in a temporary test, both Order kinds through `outForDelivery` and a cash collection at the Delivered minute.
