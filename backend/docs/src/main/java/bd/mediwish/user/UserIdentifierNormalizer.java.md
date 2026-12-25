# `UserIdentifierNormalizer.java`

Source: [`src/main/java/bd/mediwish/user/UserIdentifierNormalizer.java`](../../../../../../../src/main/java/bd/mediwish/user/UserIdentifierNormalizer.java)

The one identifier-normalization policy shared by registration (`UserService`), profile edits (`ProfileRules`) and password sign-in (`AuthenticationService`).

| Member | Behavior |
| --- | --- |
| `username(value)` | Trims and lowercases with `Locale.ROOT`; `null` becomes an empty string. |
| `mobile(value)` | Trims and maps Bengali digits to Latin; `null` becomes an empty string. `IdentifierFormats` then requires 11 digits. |
| `email(value)` | `null` or blank becomes `null`; otherwise trims and lowercases with `Locale.ROOT`. |
| `normalize(rawIdentifier)` | Applies all three to one sign-in identifier and returns `NormalizedIdentifier(username, mobile, email)`. |
| `signInKey(rawIdentifier)` | Ticket 77 counting key for the sign-in limit, never used for lookup: `mobile()`, then lower-case and upper-case with `Locale.ROOT` (the order email lookup applies: Java lower-cases, PostgreSQL upper-cases), cut to 320 characters. Case, outer spaces and Bengali digits share a key, and so do letters that PostgreSQL's `upper(email)` may treat as equal, such as `ſ` and `s`, or `ß`, `ẞ` and `ss`. |

Keeping the seam in `bd.mediwish.user` stops the User feature from depending on the auth package for normalization. Covered by `UserIdentifierNormalizerTest` and `UserServiceTest`.

Ticket 65: `mobile(value)` also maps Bengali digits to Latin ([`BengaliDigits`](BengaliDigits.java.md)) after trimming, so registration, profile changes and the mobile candidate of a sign-in identifier give the same stored value in either script, and `findByMobile` and the uniqueness check see one account. `username(value)` and `email(value)` are never mapped, so a username is not rewritten and a Bengali-digit string is not turned into someone else's mobile. Covered by `UserIdentifierNormalizerTest` and `UserServiceTest`.
