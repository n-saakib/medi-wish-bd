package bd.mediwish.catalog;

import java.util.List;

/** File holder for the public search projection; the items are the Ticket 17 cards, unchanged. */
final class PublicSearchViews {
    private PublicSearchViews() {}
}

/** One page of search results; the query is never echoed. */
record PublicSearchPage(List<PublicProductCard> items, int page, int size, long totalItems) {
    PublicSearchPage { items = List.copyOf(items); }
}
