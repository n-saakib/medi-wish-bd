# `messages_bn.properties`

Source: [messages_bn.properties](../../../../src/main/resources/messages_bn.properties)

## Purpose

The Bangla text of the API error messages (Ticket 65, decision L6). `ApiErrors` reads `error.<CODE>` from this bundle when the request language is `bn`: the best `Accept-Language` match, or the configured default `app.i18n.default-locale`, which is `bn` unless `APP_I18N_DEFAULT_LOCALE=en`. The browser never shows this text (the frontend keeps the `code` and shows its own catalog message); it is for other API clients and operators.

## Contents and rules

- Exactly the 33 `error.*` keys of [`messages.properties`](messages.properties.md), the same keys and the same MessageFormat arguments (none of them takes an argument today). `MessagesBundleParityTest` fails on a missing, extra, blank, non-Bangla or wrongly parameterised key, on a doubled apostrophe, and on any `notification.*`, `guestPasswordEmail.*` or `monitoring.*` key.
- `notification.*`, `guestPasswordEmail.*` and `monitoring.*` are **not translated** (decision L5: customer SMS and email, the guest-password email and operator alerts stay English). They are read from `messages.properties` with `Locale.ENGLISH` by `OrderMessages`, `GuestPasswordEmailMessages` and `AlertMessages`, and `spring.messages.fallback-to-system-locale: false` keeps a Bangla server default from resolving this bundle for them.
- UTF-8 text written directly (Spring Boot reads message bundles as UTF-8; `ApiErrorsTest` and the parity test read the file as UTF-8). Natural, polite Bangla in the আপনি form; recurring terms follow the Ticket 65 glossary (অর্ডার, কার্ট, পণ্য, পাসওয়ার্ড, অ্যাকাউন্ট, ঠিকানা, ছাড় for Discount, সাপোর্ট for support, ইমপোর্ট, ভূমিকা for role). Numbers inside a sentence (50 Products, 1,000 rows) use Bengali digits with the lakh grouping rule (OQ3); format examples are not used in these messages.
- Length: a Bangla character takes 3 bytes in UTF-8, so each message is short enough that the whole envelope (`code`, `message`, a 64-character `requestId`) stays under the 512-byte bound (`ApiErrorsTest` U-B6 checks every code; the longest envelope is under 440 bytes) and each message is at most 200 characters.

## Consistency pass (Ticket 65 T3)

After the frontend catalog landed, 25 of the 33 messages were re-worded to the frontend vocabulary and, where the English matches, to the same sentence as the matching `bn.json` message: `দাম` (not `মূল্য`), `ইতিমধ্যে` (not `আগেই`), `সাথে`, `পৃষ্ঠা`, `পরিবর্তিত হয়েছে`, `সরিয়ে দিন` for Remove, `ঠিকানার তালিকা` for address book, and counters with a space (`৫০ টি`) or none (`১,০০০ সারি`). The longest message is 277 bytes.

## Verification

`ApiErrorsTest` (per-locale text, envelope bound), `MessagesBundleParityTest` (parity and the English-only prefixes), `ApiLocaleIT` and `AcceptLanguageHeaderIT` (over HTTP). The wording is a first translation by the implementer; the Google Translate cross-check and owner or native-speaker review are separate steps recorded in the ticket evidence and deferred work.
