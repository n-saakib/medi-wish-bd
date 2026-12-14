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
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.List;
import java.util.concurrent.Callable;

import static bd.mediwish.catalog.CancellationRequestTestApi.CUSTOMER_REQUEST;
import static bd.mediwish.catalog.CancellationRequestTestApi.MAX_NOTES;
import static bd.mediwish.catalog.CancellationRequestTestApi.NON_STAFF_FORBIDDEN_KEYS;
import static bd.mediwish.catalog.CancellationRequestTestApi.REQUESTED;
import static bd.mediwish.catalog.CancellationRequestTestApi.syntheticCoordinationNote;
import static bd.mediwish.catalog.CancellationRequestTestApi.syntheticRequestNote;
import static bd.mediwish.catalog.DiscountTestApi.items;
import static bd.mediwish.catalog.DiscountTestApi.object;
import static bd.mediwish.catalog.DispatchTestApi.OUT;
import static bd.mediwish.catalog.DispatchTestApi.deliveryPage;
import static org.assertj.core.api.Assertions.assertThat;

/**
 * Ticket 43 IT-43-09 (K14; no SLA, Ticket 59 owns load): whole-request prepared-statement counts, as
 * {@code DeliveryOutcomePerformanceIT} and {@code CodCollectionPerformanceIT}, and the staff detail payload bound.
 * The request and note commands cost the same whatever the Order and however many notes it holds; the queue page, the
 * delivery page of 20 Out items and the customer and guest detail cost the same with and without a request (the flag
 * is read in the same statement, D9 to D11); the staff detail costs exactly one statement more with a request and the
 * same for 0, 1 and 20 notes (D10); Returned costs one statement more from Out than from Failed (D7); the customer,
 * guest and delivery answers hold no note, actor or request id; a detail with a 500-unit request note and 20 notes of
 * 500 units is answered under the staff {@code maxDetailBytes} (512 KiB, {@code frontend/src/lib/staffOrders.ts}).
 */
@Tag("integration")
@Tag("performance")
@DisplayName("IT-43-09 cancellation request statement counts and payloads")
@TestInstance(TestInstance.Lifecycle.PER_CLASS)
class CancellationRequestPerformanceIT {
    /** The staff detail's byte bound in {@code frontend/src/lib/staffOrders.ts} ({@code maxDetailBytes}). */
    private static final int MAX_DETAIL_BYTES = 512 * 1024;

    private DiscountTestApi api;
    private CheckoutApi checkout;
    private NotificationTestApi notifications;
    private ManualReviewTestApi review;
    private DispatchTestApi dispatch;
    private DeliveryOutcomeTestApi outcomes;
    private CancellationTestApi cancels;
    private CancellationRequestTestApi requests;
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
        cancels = new CancellationTestApi(outcomes);
        requests = new CancellationRequestTestApi(cancels);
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

    // IT-43-09: the request and note commands
    @Test
    @DisplayName("IT-43-09a The request and note commands cost the same on any Order and for any number of notes")
    void theRequestAndNoteCommandsAreConstant() throws Exception {
        var d1 = dispatch.deliveryPerson();
        var first = requests.outOrder(null, moderator, d1);
        var second = requests.outOrder(api.actor("CUSTOMER"), moderator, d1);
        var failed = requests.failedOrder(null, moderator, d1);

        long out = statements("request on Out", () -> requests.request(moderator, first.id(),
                review.version(first.id()), CUSTOMER_REQUEST, syntheticRequestNote()));
        long other = statements("request on another Out", () -> requests.request(moderator, second.id(),
                review.version(second.id()), CUSTOMER_REQUEST, syntheticRequestNote()));
        long onFailed = statements("request on Failed", () -> requests.request(moderator, failed.id(),
                review.version(failed.id()), CancellationRequestTestApi.STORE_CAUSED, syntheticRequestNote()));
        assertThat(other).as("a request costs the same on any Out Order").isEqualTo(out);
        assertThat(onFailed).as("and on a Failed Order").isEqualTo(out);

        long firstNote = statements("note 1 of 20", () -> requests.note(moderator, first.id(),
                review.version(first.id()), syntheticCoordinationNote()));
        for (int i = 1; i < MAX_NOTES - 1; i++) requests.noted(moderator, first.id(), syntheticCoordinationNote());
        long lastNote = statements("note 20 of 20", () -> requests.note(moderator, first.id(),
                review.version(first.id()), syntheticCoordinationNote()));
        assertThat(requests.noteRows(first.id())).hasSize(MAX_NOTES);
        assertThat(lastNote).as("the 20th note costs as the 1st").isEqualTo(firstNote);
        long secondNote = statements("first note on another Order", () -> requests.note(moderator, second.id(),
                review.version(second.id()), syntheticCoordinationNote()));
        assertThat(secondNote).isEqualTo(firstNote);
    }

    // IT-43-09: the staff queue and the delivery page
    @Test
    @DisplayName("IT-43-09b The queue page and the delivery page of 20 Out items cost the same with and without a "
            + "request")
    void theQueueAndTheDeliveryPageCostTheSameWithAndWithoutRequests() throws Exception {
        var d1 = dispatch.deliveryPerson();
        var orders = new ArrayList<ManualReviewTestApi.Placed>();
        for (int i = 0; i < 20; i++) orders.add(requests.outOrder(null, moderator, d1));
        String delivery = "?status=" + OUT;
        statements("warm-up queue", () -> checkout.staffQueue(moderator, ""));
        statements("warm-up delivery", () -> dispatch.deliveryOrders(d1.session(), delivery));
        long queueWithout = statements("queue page, no request", () -> checkout.staffQueue(moderator, ""));
        long deliveryWithout = statements("delivery page of 20, no request",
                () -> dispatch.deliveryOrders(d1.session(), delivery));
        assertThat(items(deliveryPage(dispatch.deliveryOrders(d1.session(), delivery)), "items")).hasSize(20)
                .allSatisfy(item -> assertThat(item).containsEntry("cancellationRequested", false));

        for (var order : orders) requests.requestedOrder(moderator, order, CUSTOMER_REQUEST);

        long queueWith = statements("queue page, 20 requests", () -> checkout.staffQueue(moderator, ""));
        long deliveryWith = statements("delivery page of 20, 20 requests",
                () -> dispatch.deliveryOrders(d1.session(), delivery));
        assertThat(queueWith).as("the queue flag is read in the page statement").isEqualTo(queueWithout);
        assertThat(deliveryWith).as("the delivery flag is read in the page statement").isEqualTo(deliveryWithout);
        var page = deliveryPage(dispatch.deliveryOrders(d1.session(), delivery));
        assertThat(items(page, "items")).hasSize(20)
                .allSatisfy(item -> assertThat(item).containsEntry("cancellationRequested", true));
        assertThat(DispatchTestApi.keys(page)).as("the delivery page holds no note, actor or request id")
                .doesNotContainAnyElementsOf(NON_STAFF_FORBIDDEN_KEYS);
        for (var order : orders) {
            assertThat(requests.queueItem(moderator, "", order.id())).as("queue item of %s", order.tracking())
                    .containsEntry("cancellationRequested", true);
        }
    }

    // IT-43-09: the customer and guest detail
    @Test
    @DisplayName("IT-43-09c The customer and guest detail cost the same with and without a request and hold no note")
    void theCustomerAndGuestDetailCostTheSameWithAndWithoutARequest() throws Exception {
        var d1 = dispatch.deliveryPerson();
        var k = api.actor("CUSTOMER");
        var account = requests.outOrder(k, moderator, d1);
        var guest = requests.outOrder(null, moderator, d1);
        String cookie = cancels.open(guest);
        statements("warm-up account", () -> checkout.detail(k, account.id()));
        statements("warm-up guest", () -> checkout.trackedOrder(cookie));
        long accountWithout = statements("account detail, no request", () -> checkout.detail(k, account.id()));
        long guestWithout = statements("guest detail, no request", () -> checkout.trackedOrder(cookie));

        requests.requestedOrder(moderator, account, CUSTOMER_REQUEST);
        requests.requestedOrder(moderator, guest, CUSTOMER_REQUEST);
        requests.noted(moderator, account.id(), syntheticCoordinationNote());

        long accountWith = statements("account detail, request", () -> checkout.detail(k, account.id()));
        long guestWith = statements("guest detail, request", () -> checkout.trackedOrder(cookie));
        assertThat(accountWith).as("the account flag is read in the detail statement").isEqualTo(accountWithout);
        assertThat(guestWith).as("the guest flag is read in the detail statement").isEqualTo(guestWithout);
        for (var raw : List.of(checkout.detail(k, account.id()), checkout.trackedOrder(cookie))) {
            var view = DispatchTestApi.keys(bd.mediwish.testsupport.ApiAssertions.json(raw));
            assertThat(view).as("no note, actor or request id").doesNotContainAnyElementsOf(NON_STAFF_FORBIDDEN_KEYS);
        }
        assertThat(CancellationTestApi.accountDetail(checkout.detail(k, account.id())))
                .containsEntry("cancellation", REQUESTED);
        assertThat(CancellationTestApi.tracked(checkout.trackedOrder(cookie))).containsEntry("cancellation", REQUESTED);
    }

    // IT-43-09: the staff detail
    @Test
    @DisplayName("IT-43-09d The staff detail costs one statement more with a request, the same for 0, 1 and 20 "
            + "notes")
    void theStaffDetailCostsOneStatementMoreWithARequestAndTheSameForAnyNumberOfNotes() throws Exception {
        var d1 = dispatch.deliveryPerson();
        var plain = requests.outOrder(null, moderator, d1);
        var order = requests.outOrder(null, moderator, d1);
        statements("warm-up", () -> checkout.staffDetail(moderator, order.id()));
        long none = statements("detail, no request", () -> checkout.staffDetail(moderator, order.id()));
        long other = statements("detail of another Order, no request",
                () -> checkout.staffDetail(moderator, plain.id()));
        assertThat(other).as("an Order without a request costs the same as any other").isEqualTo(none);

        requests.requestedOrder(moderator, order, CUSTOMER_REQUEST);
        long request = statements("detail, request, 0 notes", () -> checkout.staffDetail(moderator, order.id()));
        requests.noted(moderator, order.id(), syntheticCoordinationNote());
        long one = statements("detail, request, 1 note", () -> checkout.staffDetail(moderator, order.id()));
        for (int i = 1; i < MAX_NOTES; i++) requests.noted(moderator, order.id(), syntheticCoordinationNote());
        assertThat(requests.noteRows(order.id())).hasSize(MAX_NOTES);
        long twenty = statements("detail, request, 20 notes", () -> checkout.staffDetail(moderator, order.id()));

        assertThat(request).as("a request adds exactly the notes statement").isEqualTo(none + 1);
        assertThat(one).as("one note costs as none").isEqualTo(request);
        assertThat(twenty).as("20 notes cost as none").isEqualTo(request);
    }

    // IT-43-09: Returned
    @Test
    @DisplayName("IT-43-09e Returned costs one statement more from Out than from Failed")
    void returnedCostsOneStatementMoreOnlyFromOut() throws Exception {
        var d1 = dispatch.deliveryPerson();
        var failed = requests.failedOrder(null, moderator, d1);
        var out = requests.outOrder(null, moderator, d1);
        // Both answers are staff details of an Order with a request (one notes read each): only D7's read differs.
        requests.requestedOrder(moderator, failed, CUSTOMER_REQUEST);
        requests.requestedOrder(moderator, out, CUSTOMER_REQUEST);
        long fromFailed = statements("Returned from Failed with a request", () -> outcomes.returned(moderator, failed.id(),
                review.version(failed.id())));
        long fromOut = statements("Returned from Out with a request", () -> outcomes.returned(moderator, out.id(),
                review.version(out.id())));
        assertThat(fromOut).as("only the request read is added").isEqualTo(fromFailed + 1);
    }

    // IT-43-09: payload bounds
    @Test
    @DisplayName("IT-43-09f A staff detail with a 500-unit request note and 20 notes of 500 units stays under 512 KiB")
    void theLargestStaffDetailStaysUnderTheClientBound() throws Exception {
        var d1 = dispatch.deliveryPerson();
        var order = requests.outOrder(null, moderator, d1);
        long version = review.version(order.id());
        assertThat(requests.request(moderator, order.id(), version, CUSTOMER_REQUEST, text(0)).statusCode())
                .isEqualTo(200);
        for (int i = 1; i <= MAX_NOTES; i++) {
            assertThat(requests.note(moderator, order.id(), review.version(order.id()), text(i)).statusCode())
                    .as("note %d", i).isEqualTo(200);
        }
        var response = checkout.staffDetail(moderator, order.id());
        var detail = requests.staffDetail(response);
        assertThat(items(object(detail.get("cancellationRequest")), "notes")).hasSize(MAX_NOTES);
        int bytes = response.body().getBytes(StandardCharsets.UTF_8).length;
        System.out.printf("Ticket 43 IT-43-09 largest staff detail: %d bytes%n", bytes);
        assertThat(bytes).as("staff detail bytes").isLessThan(MAX_DETAIL_BYTES);
    }

    /** A 500-unit note, distinct per {@code n}. */
    private static String text(int n) { return "c".repeat(495) + "%05d".formatted(n); }

    /** Statements prepared while one request is answered {@code 200}; prints the count and time. */
    private long statements(String label, Callable<HttpResponse<String>> request) throws Exception {
        statistics.clear();
        long started = System.nanoTime();
        var response = request.call();
        long millis = (System.nanoTime() - started) / 1_000_000;
        assertThat(response.statusCode()).as(label).isEqualTo(200);
        long count = statistics.getPrepareStatementCount();
        System.out.printf("Ticket 43 IT-43-09 %s: %d statements, %d ms%n", label, count, millis);
        return count;
    }
}
