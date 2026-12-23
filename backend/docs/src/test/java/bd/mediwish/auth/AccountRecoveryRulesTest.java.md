# `AccountRecoveryRulesTest.java`

Source: [`src/test/java/bd/mediwish/auth/AccountRecoveryRulesTest.java`](../../../../../../../src/test/java/bd/mediwish/auth/AccountRecoveryRulesTest.java)

Pure unit tests of `AccountRecoveryRules` (no Spring, no database).

| Test | Plan id | Proves |
| --- | --- | --- |
| decision matrix | U1-01 | Non-Admin actor denied; own account `SELF`; Moderator, Delivery Person, Admin (which the Super Admin holds) targets `NOT_CUSTOMER`; a Customer `ELIGIBLE`. |
| alphabet and display | U1-02 | New codes are 12 Crockford symbols and `display`/`normalize` round-trip. |
| typed codes | U1-02 | Case, spaces, dashes and `O`/`I`/`L` aliases are folded; null, blank, wrong length, `U`, other symbols and full-width digits return `null`. |
| verifier | — | The stored verifier is the 64-hex SHA-256 and `matches` accepts only the right code. |
| expiry boundary | U1-04 | Usable one tick before `codeExpiresAt`, not at it. |
| fifth wrong code | U1-05 | Four wrong codes stay usable; the fifth ends the code. |
