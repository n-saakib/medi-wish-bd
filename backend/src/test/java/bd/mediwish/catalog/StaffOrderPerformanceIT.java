package bd.mediwish.catalog;

import jakarta.persistence.EntityManagerFactory;
import org.hibernate.SessionFactory;
import org.hibernate.stat.Statistics;
import org.assertj.core.api.SoftAssertions;
import org.junit.jupiter.api.AfterAll;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.MethodOrderer;
import org.junit.jupiter.api.Order;
import org.junit.jupiter.api.Tag;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.TestInstance;
import org.junit.jupiter.api.TestMethodOrder;

import java.net.http.HttpResponse;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.Callable;

import static bd.mediwish.catalog.CheckoutApi.placed;
import static bd.mediwish.catalog.CheckoutApi.trackingNumber;
import static bd.mediwish.catalog.DiscountTestApi.items;
import static bd.mediwish.catalog.PublicCartQuoteIT.MAX_LINES;
import static bd.mediwish.catalog.PublicCartQuoteIT.line;
import static bd.mediwish.catalog.StaffOrderIT.detail;
import static bd.mediwish.catalog.StaffOrderIT.queue;
import static org.assertj.core.api.Assertions.assertThat;

/**
 * Whole-request prepared-statement counts (they include the per-request authentication reads); timings belong to
 * Ticket 59. Ticket 34 IT-34-06: a staff queue page costs the same for 1 and 20 items, a detail the same for 1 and 50
 * lines, and a confirm costs its detail plus 4 statements for an account Order with an email (lock, update, audit,
 * outbox) and plus 3 for a guest Order. Ticket 33 P-1: a history page and a detail cost the same for any number of
 * Orders and lines. Ticket 25 P-1: a placement of 50 lines costs as many statements as one line, guest and account.
 * The cases are ordered because the staff queue of one item needs a schema with one Order.
 */
@Tag("integration")
@Tag("performance")
@TestInstance(TestInstance.Lifecycle.PER_CLASS)
@TestMethodOrder(MethodOrderer.OrderAnnotation.class)
class StaffOrderPerformanceIT {
    private DiscountTestApi api;
    private CheckoutApi checkout;
    private List<Map<String, Object>> fifty;
    private CatalogTestApi.Actor moderator;
    private Statistics statistics;

    @BeforeAll
    void seed() throws Exception {
        api = DiscountTestApi.start();
        checkout = new CheckoutApi(api);
        moderator = api.actor("MODERATOR");
        fifty = new ArrayList<>();
        for (int i = 0; i < MAX_LINES; i++) fifty.add(line(checkout.product("3.00"), 1));
        statistics = api.application().bean(EntityManagerFactory.class).unwrap(SessionFactory.class).getStatistics();
        statistics.setStatisticsEnabled(true);
    }

    @AfterAll
    void close() throws Exception {
        if (api != null) api.close();
    }

    // IT-34-06 (first: the queue of one item needs a schema with one Order)
    @Test
    @Order(1)
    void queueDetailAndConfirmCostAFixedNumberOfStatements() throws Exception {
        var customer = api.actor("CUSTOMER");
        String oneLine = place(customer, fifty.subList(0, 1));
        assertThat(queue(checkout.staffQueue(moderator, "")).get("totalItems")).isEqualTo(1);
        statements("warm-up", 200, () -> checkout.staffQueue(moderator, ""));
        long one = statements("queue of 1", 200, () -> checkout.staffQueue(moderator, ""));

        String fiftyLines = place(customer, fifty);
        for (int i = 2; i < 25; i++) place(customer, fifty.subList(0, 1));
        assertThat(items(queue(checkout.staffQueue(moderator, "")), "items")).hasSize(20);
        long twenty = statements("queue of 25 (page 0)", 200, () -> checkout.staffQueue(moderator, ""));
        long placed = statements("Placed tab (page 1)", 200, () -> checkout.staffQueue(moderator, "?status=PLACED&page=1"));
        long past = statements("queue past the end", 200, () -> checkout.staffQueue(moderator, "?page=9"));
        assertThat(twenty).as("a page of 20 costs as a page of 1").isEqualTo(one);
        assertThat(placed).isEqualTo(one);
        assertThat(past).as("past the end skips the page query").isEqualTo(one - 1);

        String small = orderId(oneLine);
        String large = orderId(fiftyLines);
        long detailOne = statements("detail of 1 line", 200, () -> checkout.staffDetail(moderator, small));
        long detailFifty = statements("detail of 50 lines", 200, () -> checkout.staffDetail(moderator, large));
        assertThat(items(detail(checkout.staffDetail(moderator, large)), "lines")).hasSize(MAX_LINES);
        assertThat(detailFifty).as("fifty lines cost as one").isEqualTo(detailOne);
        String unknown = UUID.randomUUID().toString();
        long missing = statements("detail not found", 404, () -> checkout.staffDetail(moderator, unknown));
        // Ticket 37 adds the reviews read, Ticket 40 the assignments read, Ticket 42 the collections read, Ticket 39
        // the REVISIONS and REVISION_CHANGES reads and Ticket 35 the refund requests read, which a missing Order skips
        // too.
        assertThat(missing).as("not found skips the lines, history, reviews, assignments, collections, revisions and "
                + "refunds queries").isEqualTo(detailOne - 8);

        long account = statements("confirm, account with email", 200,
                () -> checkout.staffConfirm(moderator, large, Map.of("version", 0)));
        assertThat(account).as("lock, update, audit, outbox, then the detail").isEqualTo(detailOne + 4);
        var lines = fifty.subList(0, 1);
        String guest = orderId(trackingNumber(placed(checkout.placeGuest(checkout.guest(), CheckoutApi.body(
                UUID.randomUUID(), lines, CheckoutApi.address(), checkout.expectedTotal(lines))), 201, true)));
        long guestConfirm = statements("confirm, guest", 200,
                () -> checkout.staffConfirm(moderator, guest, Map.of("version", 0)));
        assertThat(guestConfirm).as("no outbox row for a guest").isEqualTo(detailOne + 3);
        long stale = statements("confirm refused (stale)", 409,
                () -> checkout.staffConfirm(moderator, guest, Map.of("version", 0)));
        System.out.printf("Ticket 34 IT-34-06 refused confirm: %d statements%n", stale);
    }

    // Ticket 33 P-1
    @Test
    @Order(2)
    void aPageAndADetailCostTheSameStatementsWhateverTheirSize() throws Exception {
        var small = api.actor("CUSTOMER");
        var large = api.actor("CUSTOMER");
        String oneLine = place(small, fifty.subList(0, 1));
        String fiftyLines = place(large, fifty);
        for (int i = 1; i < 25; i++) place(large, fifty.subList(0, 1));
        assertThat(items(OrderHistoryIT.page(checkout.history(large, "")), "items")).hasSize(20);

        statements("warm-up", 200, () -> checkout.history(small, ""));
        long one = statements("list of 1", 200, () -> checkout.history(small, ""));
        long twentyFive = statements("list of 25 (page 0)", 200, () -> checkout.history(large, ""));
        long last = statements("list of 25 (page 1)", 200, () -> checkout.history(large, "?page=1"));
        long past = statements("list past the end", 200, () -> checkout.history(large, "?page=9"));
        assertThat(twentyFive).as("a page of 20 of 25 costs as a page of 1").isEqualTo(one);
        assertThat(last).isEqualTo(one);
        assertThat(past).as("past the end skips the page query").isEqualTo(one - 1);

        long detailOne = statements("detail of 1 line", 200, () -> checkout.detail(small, orderId(oneLine)));
        long detailFifty = statements("detail of 50 lines", 200, () -> checkout.detail(large, orderId(fiftyLines)));
        assertThat(items(OrderHistoryIT.detail(checkout.detail(large, orderId(fiftyLines))), "lines")).hasSize(MAX_LINES);
        assertThat(detailFifty).as("fifty lines cost as one").isEqualTo(detailOne);
        String unknown = UUID.randomUUID().toString();
        long missing = statements("detail not found", 404, () -> checkout.detail(small, unknown));
        // Ticket 38 adds the cutoff read and Ticket 35 the active collection and the latest visible refund request
        // reads (the customer payment), which a missing Order skips too. Ticket 39 adds no statement to a customer read.
        assertThat(missing).as("not found skips the lines, cutoff, collection and refund queries")
                .isEqualTo(detailOne - 4);
    }

    // Ticket 25 P-1 (V6)
    @Test
    @Order(3)
    void aPlacementOfFiftyLinesCostsAsManyStatementsAsOne() throws Exception {
        var guest = checkout.guest();
        var customer = api.actor("CUSTOMER");
        var softly = new SoftAssertions();
        for (boolean asGuest : new boolean[]{true, false}) {
            String mode = asGuest ? "guest" : "account";
            long[] counts = new long[3];
            int run = 0;
            for (var lines : List.of(fifty.subList(0, 1), fifty.subList(0, 1), fifty)) {      // warm-up, one, fifty
                if (!asGuest) checkout.fillCart(customer, lines);
                var body = checkout.body(UUID.randomUUID(), lines);
                counts[run++] = statements(mode + " placement", 201, () -> {
                    var response = asGuest ? checkout.placeGuest(guest, body) : checkout.placeAccount(customer, body);
                    placed(response, 201, asGuest);
                    return response;
                });
            }
            softly.assertThat(counts[2]).as("%s: fifty lines cost the same as one", mode).isEqualTo(counts[1]);
        }
        softly.assertAll();
    }

    private String place(CatalogTestApi.Actor actor, List<Map<String, Object>> lines) throws Exception {
        checkout.fillCart(actor, lines);
        return trackingNumber(placed(checkout.placeAccount(actor, checkout.body(UUID.randomUUID(), lines)), 201,
                false));
    }

    private String orderId(String tracking) throws Exception {
        return api.database().single("SELECT id::text FROM orders WHERE tracking_number = ?", String.class, tracking);
    }

    /** Statements prepared while one request is answered with exactly {@code status}. */
    private long statements(String label, int status, Callable<HttpResponse<String>> request) throws Exception {
        statistics.clear();
        var response = request.call();
        long count = statistics.getPrepareStatementCount();
        assertThat(response.statusCode()).as(label).isEqualTo(status);
        return count;
    }
}
