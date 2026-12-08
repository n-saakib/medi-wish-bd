package bd.mediwish.order;

import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Isolation;
import org.springframework.transaction.annotation.Transactional;

import java.util.List;

/**
 * Ticket 44 staff guest-Order search: a count and a page in one read-only snapshot, so the total and the rows agree.
 * Past the end the page query is skipped.
 */
@Service
class GuestOrderSearchService {
    static final int PAGE_SIZE = 20;

    private final GuestOrderSearchRepository orders;

    GuestOrderSearchService(GuestOrderSearchRepository orders) {
        this.orders = orders;
    }

    @Transactional(readOnly = true, isolation = Isolation.REPEATABLE_READ)
    GuestOrderSearchViews.Page search(GuestOrderSearchRequests.Search search) {
        long total = orders.count(search.mobile(), search.trackingNumber());
        long offset = (long) search.page() * PAGE_SIZE;
        var items = offset >= total ? List.<GuestOrderSearchViews.Item>of()
                : orders.page(search.mobile(), search.trackingNumber(), offset, PAGE_SIZE);
        return new GuestOrderSearchViews.Page(items, search.page(), PAGE_SIZE, total);
    }
}
