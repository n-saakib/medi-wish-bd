# `GuestOrderSearchService.java`

Source: [`src/main/java/bd/mediwish/order/GuestOrderSearchService.java`](../../../../../../../src/main/java/bd/mediwish/order/GuestOrderSearchService.java)

Ticket 44 search: one `readOnly`, `REPEATABLE_READ` transaction runs the count, then one page of `PAGE_SIZE = 20` with a `long` offset. At or past the count the page query is skipped and the answer is `items: []` with the real `totalItems` (2 statements per search, 1 past the end; D8). Orders placed between two pages may shift rows; each answer's total is honest for its own snapshot.

Covered by `GuestOrderSearchServiceTest` and `GuestOrderSearchIT`.
