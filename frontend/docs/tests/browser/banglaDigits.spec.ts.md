# `tests/browser/banglaDigits.spec.ts`

Source: [`../../../tests/browser/banglaDigits.spec.ts`](../../../tests/browser/banglaDigits.spec.ts)

Ticket 65 **E2E-65-08**, tagged `@t65` and `@t65-T6`: typed numbers in Bengali digits are normalised to Latin digits, and nothing else is. Cases run on the pinned main site (3115) in contexts that carry the `NEXT_LOCALE=bn` cookie (`banglaContext`; staff contexts add it after signing in), with synthetic data and no hard-coded Bangla copy (labels come from `banglaCopy` or element ids). Helpers: [`bengaliDigitsSupport.ts`](bengaliDigitsSupport.ts.md), [`localeSupport.ts`](localeSupport.ts.md).

Each normalising case records the API request body for the Latin-digit control and for the Bengali-digit entry and compares them; where a value cannot be reused (unique mobiles) the shape and the stored Latin value are compared.

- **Fields that normalise** — registration mobile (the stored value is Latin), sign-in identifier by mobile, checkout mobile (the same body apart from the `placementId`), address and profile mobile, the guest Tracking Number (`204` with the same body), the add-to-cart quantity, a staff product price and MRP, a discount value (the stored value is read back through the Product's applied Discount, and must exist), and the collection and refund amounts.
- **Refused shapes behave the same in both spellings** — ten and twelve digits, a Bengali letter and a long s (`ſ`) are refused as their Latin counterparts are, with no request for the client-validated fields.
- **Fields that never change** — registration and sign-in passwords (the exact Bengali-digit string signs in; the Latin spelling gets `401`), the recovery code and new password, the closure and profile current passwords, the guest password (the Bengali spelling of the real password, whose Latin digits are mapped one by one, is refused where the Latin one gets `204`; the case reseeds up to five times if a password has no digit), and search text: `Napa ৫০০` is sent unchanged (it may still match the Product through the shared word, so no outcome is asserted), and a digits-only `৫০০` is sent unchanged and shows the empty state (a recorded limitation), as does the admin profile search with a Bengali mobile (`{username: value}` unchanged).

Written test-first on 2026-12-20; the checks need the client `latinDigits` and the API `BengaliDigits.toLatin` sites. It has not been run: no browser run was allowed while writing.

First focused browser run (2026-12-20): sign-in sends the typed Bengali identifier (no client mapping; the API maps the mobile candidate) and signs in like the Latin mobile; twelve digits are not a refused shape (the mobile fields keep the first eleven); `settle` waits for the request before `networkidle`; the refund record button is disabled for a wrong amount, which is the refusal; a long s at the Tracking Number is refused by the page and the Latin `S` by the API (both refused, outcomes differ).
