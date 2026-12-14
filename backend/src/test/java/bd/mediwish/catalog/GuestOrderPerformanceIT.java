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
import java.util.concurrent.Callable;

import static bd.mediwish.catalog.DiscountTestApi.items;
import static bd.mediwish.catalog.GuestOrderTrackingIT.mobile;
import static bd.mediwish.catalog.GuestOrderTrackingIT.open;
import static bd.mediwish.catalog.GuestOrderTrackingIT.placeGuest;
import static bd.mediwish.catalog.GuestOrderTrackingIT.tracked;
import static bd.mediwish.catalog.PublicCartQuoteIT.MAX_LINES;
import static bd.mediwish.catalog.PublicCartQuoteIT.line;
import static org.assertj.core.api.Assertions.assertThat;

/**
 * Ticket 30 P-1: reading the tracked Order costs the same SQL statements for 1 and 50 lines, and a lookup reads no line
 * at all. Timings are printed for information only (Ticket 59 owns performance acceptance); the limiter's memory at its
 * cap is an estimate in the evidence file, not a test.
 */
@Tag("integration")
@Tag("performance")
@TestInstance(TestInstance.Lifecycle.PER_CLASS)
class GuestOrderPerformanceIT {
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
    void aReadCostsTheSameStatementsWhateverItsLinesAndALookupReadsNoLine() throws Exception {
        var one = placeGuest(checkout, fifty.subList(0, 1), mobile());
        var many = placeGuest(checkout, fifty, mobile());
        String oneCookie = open(checkout, one.trackingNumber(), one.password());
        String manyCookie = open(checkout, many.trackingNumber(), many.password());
        assertThat(items(tracked(checkout.trackedOrder(manyCookie)), "lines")).hasSize(MAX_LINES);

        statements("warm-up", () -> checkout.trackedOrder(oneCookie));
        long readOne = statements("read of 1 line", () -> checkout.trackedOrder(oneCookie));
        long readFifty = statements("read of 50 lines", () -> checkout.trackedOrder(manyCookie));
        assertThat(readFifty).as("fifty lines cost as one").isEqualTo(readOne);

        long lookupOne = statements("lookup of 1 line", () -> checkout.lookupGuest(one.trackingNumber(), one.password()));
        long lookupFifty = statements("lookup of 50 lines",
                () -> checkout.lookupGuest(many.trackingNumber(), many.password()));
        assertThat(lookupOne).as("a lookup reads only the credential").isEqualTo(1);
        assertThat(lookupFifty).isEqualTo(1);
        // Ticket 38 adds the cutoff read; Ticket 35's customer payment adds the active collection and the latest
        // visible refund request reads. Ticket 39 adds no statement to a customer read.
        assertThat(readOne).as("a read adds the lines, cutoff, collection and refund queries").isEqualTo(5);
    }

    /** Statements prepared while one request is answered; prints the count and time for information. */
    private long statements(String label, Callable<HttpResponse<String>> call) throws Exception {
        statistics.clear();
        long started = System.nanoTime();
        var response = call.call();
        long millis = (System.nanoTime() - started) / 1_000_000;
        assertThat(response.statusCode()).as(label).isIn(200, 204);
        long count = statistics.getPrepareStatementCount();
        System.out.printf("Ticket 30 P-1 %s: %d statements, %d ms%n", label, count, millis);
        return count;
    }
}
