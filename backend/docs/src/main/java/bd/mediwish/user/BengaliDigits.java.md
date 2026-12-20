# `BengaliDigits.java`

Source: [`src/main/java/bd/mediwish/user/BengaliDigits.java`](../../../../../../../src/main/java/bd/mediwish/user/BengaliDigits.java)

## Purpose

The one shared mapper of Ticket 65 (plan 4.4) that lets typed numeric fields accept Bengali digits typed on a Bangla keyboard. `toLatin(text)` replaces exactly U+09E6 to U+09EF with `0` to `9`, one character for one, and returns `null` for `null`. Nothing else changes: other Bengali letters, the taka sign `U+09F3`, ZWJ and ZWNJ, Arabic-Indic, Devanagari and fullwidth digits are left as they are (and so are still refused by the existing validation), and the length and order are kept.

## Where it is applied (each just before the existing validation)

| Site | Field |
| --- | --- |
| [`UserIdentifierNormalizer`](UserIdentifierNormalizer.java.md) `mobile` | registration, profile and the mobile candidate of the sign-in identifier (the username and email candidates are untouched) |
| [`AddressRules`](../address/AddressRules.java.md) `validate` | address-book and checkout delivery mobile |
| [`GuestOrderSearchRequests`](../order/GuestOrderSearchRequests.java.md) `mobile` | staff guest-Order search mobile |
| [`TrackingNumbers`](../order/TrackingNumbers.java.md) `normalize` | guest lookup and staff guest search Tracking Number (other non-ASCII, such as `ſ`, is still refused) |
| [`Money`](../catalog/Money.java.md) `parse` | Product prices, FLAT Discount values, catalog-import money cells |
| [`DiscountRequests`](../catalog/DiscountRequests.java.md) `value` | the Discount value, before the FLAT/PERCENT split |
| [`StaffOrderRequests`](../order/StaffOrderRequests.java.md) `amount` | collection, refund-review and refund-record amounts |

## Never applied

Passwords (sign-in, registration, recovery, closure, profile, the guest password), recovery codes, usernames, emails, names, addresses, notes, references, **search text** (public product search, staff catalog queries, admin profile search; owner batch 2) and `NotificationStatusController`'s Tracking Number (no screen calls it). Quantities are JSON integers and cannot carry Bengali digits. Stored values and API contracts stay Latin; an account is found by the same mobile in either script (uniqueness is checked on the Latin value).

## Verification

`BengaliDigitsTest` (the mapper) and one test per site above, plus `BengaliDigitsIT` over HTTP and PostgreSQL.

## Parsers that already accept Bengali digits (recorded, deliberately unchanged)

Java's `Integer.parseInt` and `new BigDecimal(String)` accept any Unicode decimal digit, so four existing sites take Bengali digits without a prior ASCII check. The T1 review found them; T4 checked each against the typed-field rule and **left them as they are** (the typed-field list is not widened; none of them is a field the owner listed, and none can change a stored value):

| Site | Behavior | Decision |
| --- | --- | --- |
| `CatalogRequests.integer` (`page`, `size` query parameters) | `Integer.parseInt` accepts `১` as 1. Paging links the app builds are always Latin. | Unchanged; pinned by `CatalogRequestsTest`. |
| `CatalogImportRules` derived-number comparison (about line 308) | `new BigDecimal(text)` inside a `NumberFormatException` catch compares an import cell with the stored derived value, so a Bengali-digit cell compares equal to the same Latin number. The other import columns are unchanged. | Unchanged. |
| `CatalogImportRules.ignoredChange` (about line 362) | A Moderator's filled price cell is compared as a number with the stored price. The cell is never stored; the money itself is parsed by `Money.parse`, which now maps Bengali digits, so the comparison and the parse agree. | Unchanged, consistent with `Money.parse`. |
| `XlsxSheetReader` (about line 76) | `new BigDecimal(cell.getRawValue())` for numeric xlsx cells; the raw value of a real spreadsheet cell is Latin. | Unchanged; no effect in practice. |

Catalog-import money cells follow `Money.parse`; all other import columns are unchanged.
