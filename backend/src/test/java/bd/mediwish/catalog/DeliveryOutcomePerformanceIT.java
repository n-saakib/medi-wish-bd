package bd.mediwish.catalog;

import jakarta.persistence.EntityManagerFactory;
import org.hibernate.SessionFactory;
import org.hibernate.stat.Statistics;
import org.junit.jupiter.api.AfterAll;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Tag;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.TestInstance;

import java.net.http.HttpResponse;
import java.util.concurrent.Callable;

import static bd.mediwish.catalog.DeliveryOutcomeTestApi.NOTE;
import static bd.mediwish.catalog.DiscountTestApi.items;
import static bd.mediwish.catalog.DispatchTestApi.Kind.PLAIN;
import static bd.mediwish.catalog.DispatchTestApi.OUT;
import static bd.mediwish.catalog.DispatchTestApi.deliveryPage;
import static org.assertj.core.api.Assertions.assertThat;

/**
 * Ticket 41 IT-41-07 (AC6; no SLA): whole-request prepared-statement counts, as {@code DispatchPerformanceIT}. The
 * Out delivery list with {@code previousAttempt} costs the same for one never-failed item and for 20 retried items,
 * each with a failed attempt (the latest attempt is read in the list statement, not per item).
 */
@Tag("integration")
@Tag("performance")
@DisplayName("IT-41-07 outcome statement counts")
@TestInstance(TestInstance.Lifecycle.PER_CLASS)
class DeliveryOutcomePerformanceIT {
    private DiscountTestApi api;
    private CheckoutApi checkout;
    private NotificationTestApi notifications;
    private ManualReviewTestApi review;
    private DispatchTestApi dispatch;
    private DeliveryOutcomeTestApi outcomes;
    private CatalogTestApi.Actor moderator;
    private Statistics statistics;

    @BeforeAll
    void seed() throws Exception {
        api = DiscountTestApi.start(3, ControlledNotificationProviders.class);
        checkout = new CheckoutApi(api);
        notifications = new NotificationTestApi(checkout);
        review = new ManualReviewTestApi(checkout);
        dispatch = new DispatchTestApi(review);
        outcomes = new DeliveryOutcomeTestApi(dispatch);
        moderator = api.actor("MODERATOR");
        statistics = api.application().bean(EntityManagerFactory.class).unwrap(SessionFactory.class).getStatistics();
        statistics.setStatisticsEnabled(true);
    }

    @AfterAll
    void close() throws Exception {
        if (api != null) api.close();
    }

    @BeforeEach
    void resetProviders() { ControlledNotificationProviders.reset(); }

    @AfterEach
    void drain() throws Exception { notifications.drain(); }

    // IT-41-07: the delivery list with previousAttempt
    @Test
    void theOutListCostsTheSameForOneItemAndTwentyRetriedItems() throws Exception {
        var single = dispatch.deliveryPerson();
        var busy = dispatch.deliveryPerson();
        outcomes.outOrder(PLAIN, null, moderator, single);
        for (int i = 0; i < 20; i++) {
            String id = outcomes.failedOrder(PLAIN, null, moderator, busy).id();
            outcomes.retried(moderator, id, busy);
        }
        String query = "?status=" + OUT;
        assertThat(items(deliveryPage(dispatch.deliveryOrders(single.session(), query)), "items")).singleElement()
                .satisfies(item -> assertThat(item).containsEntry("previousAttempt", null));
        assertThat(items(deliveryPage(dispatch.deliveryOrders(busy.session(), query)), "items")).hasSize(20)
                .allSatisfy(item -> assertThat(DiscountTestApi.object(item.get("previousAttempt")))
                        .containsEntry("note", NOTE));
        long one = statements("Out list of 1", () -> dispatch.deliveryOrders(single.session(), query));
        long twenty = statements("Out list of 20 retried", () -> dispatch.deliveryOrders(busy.session(), query));
        assertThat(twenty).as("a page of 20 retried items costs as a page of 1").isEqualTo(one);
    }

    /** Statements prepared while one request is answered {@code 200}; prints the count and time. */
    private long statements(String label, Callable<HttpResponse<String>> request) throws Exception {
        statistics.clear();
        long started = System.nanoTime();
        var response = request.call();
        long millis = (System.nanoTime() - started) / 1_000_000;
        assertThat(response.statusCode()).as(label).isEqualTo(200);
        long count = statistics.getPrepareStatementCount();
        System.out.printf("Ticket 41 IT-41-07 %s: %d statements, %d ms%n", label, count, millis);
        return count;
    }
}
