# `DiscountRequests.java`

Strict JSON-body decoding for create, update and end. Rejects unknown members, malformed UUID/date/value representations and missing versions through the existing bounded catalog error contract. The shared CatalogRequests helpers remain package-visible.

Ticket 65: the Discount `value` maps Bengali digits to Latin before the FLAT/PERCENTAGE split, so a FLAT `১০৪০.৫০` goes through `Money.parse` as `1040.50` and a PERCENTAGE `১০` through `[1-9][0-9]?` as 10; `০`, `১০০`, `১.৫` and a Bengali letter are refused exactly as with Latin digits. Covered by `DiscountRequestsTest`.
