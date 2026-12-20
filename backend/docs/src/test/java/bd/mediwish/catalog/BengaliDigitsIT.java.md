# `BengaliDigitsIT.java`

Source: [`src/test/java/bd/mediwish/catalog/BengaliDigitsIT.java`](../../../../../../../src/test/java/bd/mediwish/catalog/BengaliDigitsIT.java)

Ticket 65 IT-65-05 (tags `integration`, `security`; AC6, AC7; @cross-02-65, @cross-17-65, @cross-23-65; uses `OutputCaptureExtension`). The application runs with `app.i18n.default-locale=bn` and a lowered guest lookup limit per Tracking Number and address (2). 5 tests:

- **Mobile.** Registering with a Bengali-digit mobile stores and returns the Latin number; registering the Latin form (or the Bengali form again) is `409 DUPLICATE_USER`; sign-in by either form works and a wrong password gives the same `401 AUTHENTICATION_FAILED` for both.
- **Passwords.** A password with Bengali digits opens only with the exact string; the Latin-digit variant is `401`.
- **Money and percent.** A staff price `৭০.৫০` and a percent Discount `১০` are stored as `70.50` and `10` and quote exactly as the Latin-typed twin (`63.45`, saving `7.05`).
- **Tracking Number and limiter.** A Bengali-digit lookup opens the same Order as the Latin one; a third lookup in either script is `429 TOO_MANY_ATTEMPTS` without a cookie (one bucket).
- **Search.** Scoped to one category, a digits-only `q` of `৫০০` is `200` and finds no Product named `… Napa 500`, where `500` finds it (the digits are not mapped; recorded limitation). A mixed `<word> Napa ৫০০` is only asserted to be accepted (`200`): it can still match through the shared word in the fuzzy tier (`word_similarity`).

No log line holds a raw mobile, password or Tracking Number. Collection and refund amounts are not covered here. Red until the Ticket 65 T4 digit normalisation lands (the password case is a guard that passes today).
