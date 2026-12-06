package bd.mediwish.catalog;

import jakarta.persistence.EntityManagerFactory;
import org.hibernate.SessionFactory;
import org.hibernate.stat.Statistics;
import org.junit.jupiter.api.AfterAll;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.Tag;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.TestInstance;

import java.net.http.HttpResponse;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.Callable;

import static bd.mediwish.catalog.CheckoutApi.placed;
import static bd.mediwish.catalog.PublicCartQuoteIT.MAX_LINES;
import static bd.mediwish.catalog.PublicCartQuoteIT.line;
import static org.assertj.core.api.Assertions.assertThat;

/**
 * Ticket 25 P-1 (V6): a placement costs the same fixed number of SQL statements for 1 line and for 50 lines, in each
 * mode. Timings are printed for information only; Ticket 59 owns performance acceptance.
 */
@Tag("integration")
@Tag("performance")
@TestInstance(TestInstance.Lifecycle.PER_CLASS)
class CheckoutPerformanceIT {
    private DiscountTestApi api;
    private CheckoutApi checkout;
    private List<Map<String, Object>> fifty;
    private Statistics statistics;

    @BeforeAll
    void seed() throws Exception {
        api = DiscountTestApi.start();
        checkout = new CheckoutApi(api);
        fifty = new ArrayList<>();
        for (int i = 0; i < MAX_LINES; i++) fifty.add(line(checkout.product("3.00"), 1));
        statistics = api.application().bean(EntityManagerFactory.class).unwrap(SessionFactory.class).getStatistics();
        statistics.setStatisticsEnabled(true);
    }

    @AfterAll
    void close() throws Exception {
        if (api != null) api.close();
    }

    // P-1
    @Test
    void aGuestPlacementOfFiftyLinesCostsAsManyStatementsAsOne() throws Exception {
        var guest = checkout.guest();
        long[] counts = new long[3];
        int run = 0;
        for (var lines : List.of(fifty.subList(0, 1), fifty.subList(0, 1), fifty)) {          // warm-up, one, fifty
            var body = checkout.body(UUID.randomUUID(), lines);
            counts[run++] = statements(() -> checkout.placeGuest(guest, body), true);
        }
        assertThat(counts[2]).as("guest: fifty lines cost the same as one").isEqualTo(counts[1]);
    }

    // P-1
    @Test
    void anAccountPlacementOfFiftyLinesCostsAsManyStatementsAsOne() throws Exception {
        var customer = api.actor("CUSTOMER");
        long[] counts = new long[3];
        int run = 0;
        for (var lines : List.of(fifty.subList(0, 1), fifty.subList(0, 1), fifty)) {          // warm-up, one, fifty
            checkout.fillCart(customer, lines);
            var body = checkout.body(UUID.randomUUID(), lines);
            counts[run++] = statements(() -> checkout.placeAccount(customer, body), false);
        }
        assertThat(counts[2]).as("account: fifty lines cost the same as one").isEqualTo(counts[1]);
    }

    /** Statements prepared while one placement is answered {@code 201}; prints the count and time for information. */
    private long statements(Callable<HttpResponse<String>> placement, boolean guest) throws Exception {
        statistics.clear();
        long started = System.nanoTime();
        var response = placement.call();
        long millis = (System.nanoTime() - started) / 1_000_000;
        placed(response, 201, guest);
        long count = statistics.getPrepareStatementCount();
        System.out.printf("Ticket 25 P-1 %s placement: %d statements, %d ms%n", guest ? "guest" : "account", count, millis);
        return count;
    }
}
