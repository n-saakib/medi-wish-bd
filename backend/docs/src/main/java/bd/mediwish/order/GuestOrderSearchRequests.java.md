# `GuestOrderSearchRequests.java`

Source: [`src/main/java/bd/mediwish/order/GuestOrderSearchRequests.java`](../../../../../../../src/main/java/bd/mediwish/order/GuestOrderSearchRequests.java)

Ticket 44 input parsing for the search body `{mobile?, trackingNumber?, page?}` (D3 to D5). Any other key, a non-object body, a non-string or blank or over-32-character filter, and a `page` outside 0 to 999,999,999 (or not an integer) is `InvalidRequestException` (`400`). Absent or JSON `null` means no filter; repeated keys take Jackson's last value (observed, pinned by a test, not a guarantee).

- `search(body)`: returns `Search(mobile, trackingNumber, page)` with each present filter in its stored form.
- `mobile(raw)`: ASCII only; spaces and `-` removed; one leading `+` dropped; `880` followed by 10 digits becomes `0` plus those digits; the result must pass `IdentifierFormats.isMobile` (11 digits), so `.`, `()`, letters and other lengths are refused.
- Tracking Number: `TrackingNumbers.normalize` (trim, upper-case, ASCII only, format); exact match only.

Nothing typed is echoed in an error. Covered by `GuestOrderSearchRequestsTest`.

Ticket 65: `mobile(typed)` maps Bengali digits to Latin before its own non-ASCII refusal, so `০১৭১১০০০০০০` searches as `01711000000`; every other non-ASCII character, and a Bengali number of the wrong length, is still `400`. `TrackingNumbers.normalize` does the same for the Tracking Number filter.
