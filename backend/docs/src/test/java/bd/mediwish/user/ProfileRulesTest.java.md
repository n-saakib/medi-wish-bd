# `ProfileRulesTest.java`

Source: [`ProfileRulesTest.java`](../../../../../../../src/test/java/bd/mediwish/user/ProfileRulesTest.java)

Tests name whitespace normalization, optional email normalization, a required mobile that is trimmed and exactly eleven ASCII digits, and the date-of-birth boundary using the Dhaka calendar date. One table proves each invalid field is refused under its own name: mobile shapes (including full-width digits, a hyphen and non-breaking or zero-width padding), email, date of birth, version, and control characters (including BEL and NUL) or line separators in the name. A mobile typed in Bengali digits is returned in Latin ones; ten or twelve are refused.

The space-heavy boundary regression accepts A plus 98 spaces plus B (100 trimmed units), collapses it to A B, and rejects the corresponding 101- and 102-unit names before collapse, and 101 letters. Outer spaces do not count toward the trimmed limit.

Ticket 05 pins the untrimmed optional current password, its 128/129-character boundary and safe ProfileEdit diagnostics. Ticket 47 (U-B7): over every account state only `ACTIVE` is editable.
