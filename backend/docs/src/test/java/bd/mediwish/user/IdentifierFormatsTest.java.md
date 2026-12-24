# `IdentifierFormatsTest.java`

Source: [`IdentifierFormatsTest.java`](../../../../../../../src/test/java/bd/mediwish/user/IdentifierFormatsTest.java)

Tests the shared P12 registration/profile grammar. A username, a mobile and an email can never share a value. Usernames are 3 to 20 characters of the allowed set with at least one letter; mobiles are exactly 11 ASCII digits; emails follow the dot-atom subset with a 64-character local part, 63-character labels and 254 characters in all (255 with every part valid is refused). An apostrophe and `+` are accepted; a quoted local part, a comment and a non-ASCII letter are refused. Two `@`, a space, an empty local part or domain and a trailing dot are refused. These examples protect frontend/backend parity and reject invalid identifiers before persistence.
