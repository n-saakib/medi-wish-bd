# address/AddressRulesTest.java

Covers normalized optional/required fields, each field's missing, blank, control (also BEL, C1 and line or paragraph separator) and length refusals (the length counted in UTF-16 units) and replay identity, trimming of ordinary outer spaces only (U+00A0 and U+FEFF stay in a name), mobile format, cap, preserved successor order, every accepted Dhaka boundary, independent configuration and clamped allowance.

## Mobile (Ticket 65 U-B8)

An 11-digit Bengali-digit mobile is accepted and returned in Latin digits (`০১৭০০০০০০০০` gives `01700000000`, surrounding spaces trimmed); `00000000000` and `99999999999` are accepted. Refused under the `mobile` field: missing, blank, wrong length, a country code, letters, 10 or 12 Bengali digits, a Bengali letter, `ſ`, full-width digits, a hyphen or space inside, and U+00A0 or U+FEFF padding. An address line keeps its Bengali digits as typed.
