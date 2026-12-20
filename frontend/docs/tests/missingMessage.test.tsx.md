# `tests/missingMessage.test.tsx`

Source: [`tests/missingMessage.test.tsx`](../../tests/missingMessage.test.tsx)

Ticket 65 U-F5. A `NextIntlClientProvider` in `bn` whose catalog lacks one key a component uses shows the key path, never the English value, and reports `MISSING_MESSAGE` through `onError` (and nothing else); a complete catalog reports nothing. The component and catalogs are in-test stand-ins, so the case does not need `messages/bn.json` and passes today. It documents why the parity test is the guard: production never merges English into Bangla.
