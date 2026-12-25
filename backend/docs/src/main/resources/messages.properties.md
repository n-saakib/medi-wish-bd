# `messages.properties`

Source: [messages.properties](../../../../src/main/resources/messages.properties)

Externalized English text for every ApiError, resolved as error.<CODE>. Ticket 08 adds the shared STALE_UPDATE instruction to reload and ROLE_CHANGE_REFUSED message, both matching the frozen contract. Existing messages stay unchanged.

This Java message bundle contains the public English text for each `ApiError` code; `ApiErrors` resolves `error.<CODE>` in English. Keeping text outside Java makes responses consistent and gives future localization or copy changes one small resource boundary without changing status mapping code.

## Messages

| Key | Client-facing meaning and use case |
| --- | --- |
| `error.INVALID_REQUEST` | The request cannot be accepted (`400`); also the code for other unmapped 4xx framework statuses such as `413` and `415`. |
| `error.AUTHENTICATION_REQUIRED` | The request needs authentication (`401`). |
| `error.AUTHENTICATION_FAILED` | The supplied identifier/password pair cannot be authenticated (`401`); it intentionally does not reveal which credential failed. |
| `error.ACCESS_DENIED` | The caller is not allowed to perform the request (`403`). |
| `error.NOT_FOUND` | The requested resource is absent (`404`). |
| `error.METHOD_NOT_ALLOWED` | The route exists but does not allow the HTTP method (`405`). |
| `error.INTERNAL_ERROR` | A generic safe message for `5xx` failures (`500` for persistence and transaction errors). |
| `error.DUPLICATE_USER` | The username, mobile number or email is already in use (`409`). |
| `error.CURRENT_PASSWORD_INVALID` | "Enter your current password to change your email or mobile number." A profile save that changes email or mobile lacked the correct current password (`400`). |
| `error.TOO_MANY_ATTEMPTS` | Too many attempts in the window (`429`): wrong current passwords, guest Order lookups, sign-in, registration and recovery (Ticket 77), or new guest placements (Ticket 78). |
| `error.STALE_UPDATE` | The record changed after the caller loaded it; reload and try again (`409`). Shared by Tickets 08, 11 and 14. |
| `error.ROLE_CHANGE_REFUSED` | The requested role change is not allowed (`409`). |
| `error.ACCOUNT_CLOSING` | A closing account cannot change its profile (`409`). |
| `error.IMPORT_FILE_INVALID` | "The file could not be read. Upload a .csv or .xlsx file made from the template." (`400`, Ticket 21). |
| `error.IMPORT_COLUMNS_INVALID` | "The file's columns do not match the template." (`400`). |
| `error.IMPORT_TOO_MANY_ROWS` | "The file has too many rows. Import at most 1,000 rows at a time." (`400`). |
| `error.IMPORT_ALREADY_APPLIED` | "This file was already imported." (`409`). |
| `error.RECOVERY_REFUSED` | "This account can't be recovered here." (`409`): an Admin recovery command for their own account or a staff target. |
| `error.RECOVERY_CODE_INVALID` | "That code is wrong or has expired. Ask support for a new code." (`400`): every recovery-completion failure, so it never reveals whether the username exists. |

There is exactly one key per `ApiError` constant; add both together. Do not put exception text, SQL details, credentials, medicine searches or order contents in these messages.

## Verification

`ApiErrorsTest` checks that every `ApiError` constant has a message and the exact English envelope. HTTP integration tests verify that only these safe messages appear in error responses.

Ticket 14 adds the exact messages: PRICE_REQUIRED = Add a price before activating this product.; CATEGORY_NAME_TAKEN = A category with this name already exists.; ID_CONFLICT = This id is already used by a different record. It reuses the shared STALE_UPDATE message. No submitted field or database exception data is included.

## Ticket 11 messages

error.STALE_UPDATE (409) asks the caller to reload after a changed profile version. error.ACCOUNT_CLOSING (409) explains why a closing account cannot mutate its profile. Neither identifies a conflicting user or echoes private values.

Ticket 15 adds externalized bounded messages for invalid images, image-count limits and unavailable storage.
Ticket 16: error.DISCOUNT_ENDED = This discount has ended and can no longer be changed.; error.DISCOUNT_EXCEEDS_PRICE = The discount must be smaller than the product's selling price.
Ticket 12 supplies the bounded full-book and change-limit English messages; neither includes address data or next-allowed dates.

Ticket 24: error.CART_FULL = Your cart can have up to 50 different Products.

Ticket 25: error.CHECKOUT_CHANGED = Your cart changed: a price, offer or Product is different now. Review the total and place your order again.; error.PLACEMENT_CONFLICT = This order request was already used with different details. Neither names a Product, price or Tracking Number.

Ticket 26: `notification.ORDER_PLACED.sms`, `.email.subject` and `.email.body`, English, with `{0}` the Tracking Number and `{1}` the total (`29.25`). The SMS is GSM-7 and at most 160 characters even at the largest total; no text names a Product or recipient, links anywhere or carries a password. Rendered by [`OrderMessages`](../java/bd/mediwish/notification/OrderMessages.java.md) at send time.

Ticket 34: `notification.ORDER_CONFIRMED.email.subject` and `.email.body` only (email only, no `.sms` key), English, with `{0}` the Tracking Number and no other argument: "Your Medi Wish order {0} is confirmed" and "Medi Wish: your order {0} is confirmed and is being prepared for delivery." (owner wording, OQ1).

Ticket 32: error.PASSWORD_EMAIL_UNAVAILABLE = Email isn't available for this order now. Email text `guestPasswordEmail.subject` (no secret) and `guestPasswordEmail.body`, with `{0}` the Tracking Number and `{1}` the display password and a note that it cannot be sent again; rendered by [`GuestPasswordEmailMessages`](../java/bd/mediwish/order/GuestPasswordEmailMessages.java.md) at send time and never stored.

Ticket 53: `monitoring.alert.subject` (`{0}` the Ticket 54 deployment identity `production` or `testing`, `{1}` title, `{2}` FIRING/RESOLVED), `monitoring.alert.body` (`{0}` alert name, `{1}` state, `{2}` since, `{3}` value, and a pointer to `GET /actuator/health` for Admin or Moderator), `monitoring.alert.resolved.window` and one `monitoring.alert.<ALERT>.title` per [`OperationalAlert`](../java/bd/mediwish/monitoring/OperationalAlert.java.md). English operator text with no Order, contact or credential; rendered by [`AlertMessages`](../java/bd/mediwish/monitoring/AlertMessages.java.md).

Ticket 37 adds `notification.ORDER_REJECTED.sms`, `.email.subject` and `.email.body` (Tracking Number `{0}`, reason `{1}`).

Ticket 40: adds `notification.ORDER_OUT_FOR_DELIVERY.sms`, `.email.subject` and `.email.body` (`{0}` the Tracking Number, `{1}` the total in Taka to pay in cash). The SMS stays GSM-7 and within 160 characters for the largest total.

Ticket 41 adds nine keys: SMS text, email subject and email body for `ORDER_DELIVERED`, `ORDER_DELIVERY_FAILED` and `ORDER_RETURNED`, each with the Tracking Number only.

Ticket 38: `notification.ORDER_CANCELLED.sms`, `.email.subject` and `.email.body` ("Medi Wish: your order {0} has been cancelled." / "Your Medi Wish order {0} has been cancelled"). They hold no reason; whether the staff reason should appear is owner-pending (plan OQ1), and adding it would change only these keys and `OrderMessages`.

Ticket 39: `notification.ORDER_REVISED.sms`, `.email.subject` and `.email.body`, each with the Tracking Number (`{0}`) only; no note, changes or amount.

Ticket 35: nine `notification.REFUND_REQUESTED|APPROVED|REJECTED.*` keys (subject, email body, SMS). Subjects take only the Tracking Number; the approval body takes the plain amount, the rejection body the reason. Email bodies equal the SMS texts.

Ticket 36 [D14]: `notification.REFUND_COMPLETED.sms`, `.email.subject` and `.email.body` ("Medi Wish: Tk {1} for order {0} has been refunded to you."; subject "Refund sent for Medi Wish order {0}"). `{1}` is the Refund's amount as a plain scale-2 string; the subject holds the Tracking Number only.

## Ticket 65: language

This file is the root (English) bundle: `ApiErrors` reads `error.<CODE>` from it for an English request, and from [`messages_bn.properties`](messages_bn.properties.md) for Bangla (the default). The notification, guest-password-email and monitoring keys stay English only (decision L5) and are always read with `Locale.ROOT` or `Locale.ENGLISH`. `spring.messages.fallback-to-system-locale` is `false`, so a server whose own language is Bangla never resolves the Bangla bundle for an English lookup. Tests that read the English text use `ResourceBundle.getBundle("messages", Locale.ROOT)`, which does not fall back to the JVM default.
