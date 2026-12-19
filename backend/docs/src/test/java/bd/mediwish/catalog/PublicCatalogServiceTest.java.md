# `PublicCatalogServiceTest.java`

Mockito unit coverage for repository order and public category mapping, unknown/inactive category short-circuits, fixed 24-item pagination and last-page rejection, empty categories, one batched main-image and price read, missing-price omission, equipment projection, inactive-category details and image URL/order mapping. It also checks that absent Product reads become the bounded catalog not-found exception. These tests do not replace the real-PostgreSQL query and transaction proof.

Ticket 18 cases U1-01 to U1-08 (U1-04 was merged into U1-03) cover `discountedProducts` with a mocked `DiscountCalendar`: no candidates (no image read), candidates without an applied Discount excluded, order by saving percentage rather than absolute saving, exact comparison without rounding (values that tie at 2 or 4 places, named so a rounded tie would invert the order), ties by case-insensitive name then id text, equal percentages with different amounts falling to the name (U1-14), the cap of 5 with one image read for exactly those 5, and card mapping (image or null, non-null discount) with a single calendar read. Helpers `named`, `applied` and `plain` build Products with chosen name/id and effective prices with or without an applied Discount (`plain` uses saving `0.00`, as `PriceCalculator` does).

Fixture helpers compute mock-derived IDs and price maps before starting Mockito stubs, keeping each stub independent.

Ticket 49: the service constructor takes a `MostSoldRanking`, so the test passes a Mockito mock of it; no existing case reads it.
