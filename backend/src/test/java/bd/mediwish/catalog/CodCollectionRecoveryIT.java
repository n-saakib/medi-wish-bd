package bd.mediwish.catalog;

import bd.mediwish.health.DisconnectableTcpProxy;
import bd.mediwish.testsupport.TestApplication;
import org.junit.jupiter.api.AfterAll;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Tag;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.TestInstance;

import java.math.BigDecimal;
import java.net.http.HttpResponse;
import java.sql.Connection;
import java.time.Duration;
import java.util.List;
import java.util.Map;
import java.util.concurrent.Callable;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;

import static bd.mediwish.catalog.CodCollectionTestApi.NOTE;
import static bd.mediwish.catalog.CodCollectionTestApi.REASON;
import static bd.mediwish.catalog.CodCollectionTestApi.collectionPath;
import static bd.mediwish.catalog.CodCollectionTestApi.minuteText;
import static bd.mediwish.catalog.CodCollectionTestApi.recordBody;
import static bd.mediwish.catalog.CodCollectionTestApi.text;
import static bd.mediwish.catalog.DiscountTestApi.TODAY;
import static bd.mediwish.catalog.DispatchTestApi.Kind.PLAIN;
import static bd.mediwish.catalog.PublicCartQuoteIT.encode;
import static bd.mediwish.testsupport.ApiAssertions.assertError;
import static bd.mediwish.testsupport.ApiAssertions.assertOmits;
import static org.assertj.core.api.Assertions.assertThat;

/**
 * Ticket 42 IT-42-06 g–i (D9, D10; AC2) on real PostgreSQL: a database connection lost while a record waits for the
 * Order row lock writes nothing and the retry succeeds once (g); a failure at commit after the collection row, the
 * void update or the Order version bump rolls the whole command back and the retry succeeds once (h; triggers installed
 * after the fixtures); a recorded and a voided collection survive a restart unchanged and nothing is recorded again (i).
 */
@Tag("integration")
@Tag("recovery")
@DisplayName("IT-42-06 collection recovery")
@TestInstance(TestInstance.Lifecycle.PER_CLASS)
class CodCollectionRecoveryIT {
    private DiscountTestApi api;
    private NotificationTestApi notifications;
    private ManualReviewTestApi review;
    private DispatchTestApi dispatch;
    private DeliveryOutcomeTestApi outcomes;
    private CodCollectionTestApi collections;
    private CatalogTestApi.Actor moderator;
    private CatalogTestApi.Actor admin;

    @BeforeAll
    void seed() throws Exception {
        api = DiscountTestApi.start(15, ControlledNotificationProviders.class);
        var checkout = new CheckoutApi(api);
        notifications = new NotificationTestApi(checkout);
        review = new ManualReviewTestApi(checkout);
        dispatch = new DispatchTestApi(review);
        outcomes = new DeliveryOutcomeTestApi(dispatch);
        collections = new CodCollectionTestApi(outcomes);
        moderator = api.actor("MODERATOR");
        admin = checkout.admin();
    }

    @AfterAll
    void close() throws Exception {
        if (api != null) api.close();
    }

    @BeforeEach
    void resetProviders() { ControlledNotificationProviders.reset(); }

    @AfterEach
    void drain() throws Exception { notifications.drain(); }

    // IT-42-06: g
    @Test
    void aConnectionLostDuringTheRecordLockWaitWritesNothingAndTheRetrySucceedsOnce() throws Exception {
        var d1 = dispatch.deliveryPerson();
        String id = collections.deliveredOrder(PLAIN, null, moderator, d1).id();
        long version = review.version(id);
        BigDecimal payable = collections.payable(id);
        var before = collections.written(id);
        String path = collectionPath(id);
        String body = encode(recordBody(version, text(payable), minuteText(collections.deliveredMinute(id)), null));
        try (var proxy = new DisconnectableTcpProxy(api.database().host(), api.database().port());
             var proxied = TestApplication.start(CatalogTestApi.applicationProperties(
                     api.database().applicationProperties(proxy.port()), 15), MovableDiscountCalendar.class,
                     ControlledNotificationProviders.class)) {
            proxied.bean(MovableDiscountCalendar.Calendar.class).set(TODAY);
            var headers = Map.of("Authorization", "Bearer " + moderator.token(), "Content-Type", "application/json");
            HttpResponse<String> lost;
            try (Connection blocker = api.database().connect(); var executor = Executors.newSingleThreadExecutor()) {
                blocker.setAutoCommit(false);
                CodCollectionTestApi.lockOrder(blocker, id);
                int blockerPid = CodCollectionTestApi.pid(blocker);
                var pending = executor.submit(() -> proxied.send("POST", path, headers, body));
                try {
                    ConcurrentDiscountIT.awaitBlocked(api.database(), blockerPid, 1);
                    proxy.disconnect();
                } finally {
                    blocker.rollback();
                }
                lost = pending.get(30, TimeUnit.SECONDS);
            } finally {
                proxy.reconnect();
            }
            assertError(lost, 500, "INTERNAL_ERROR");
            assertOmits(lost, List.of(id, text(payable)));
            assertThat(collections.written(id)).as("nothing written").isEqualTo(before);

            long deadline = System.nanoTime() + Duration.ofSeconds(15).toNanos();
            HttpResponse<String> recovered;
            do {
                recovered = proxied.send("POST", path, headers, body);
                if (recovered.statusCode() == 200) break;
                Thread.sleep(100);
            } while (System.nanoTime() < deadline);
            assertThat(CodCollectionTestApi.detail(recovered)).containsEntry("version", (int) version + 1);
        }
        assertThat(collections.collectionRows(id)).hasSize(1);
        assertThat(review.version(id)).isEqualTo(version + 1);
    }

    // IT-42-06: h
    @Test
    void aFailureAtCommitRollsTheWholeCommandBack() throws Exception {
        var d1 = dispatch.deliveryPerson();
        BigDecimal extra = new BigDecimal("4.00");
        // Ticket 35: a record above the total also inserts its excess request, so that insert fails the command too.
        for (String table : List.of("cod_collections", "orders", "refund_requests")) {
            String id = collections.deliveredOrder(PLAIN, null, moderator, d1).id();
            var at = collections.deliveredMinute(id);
            failThenRetry(id, table, table.equals("orders") ? "UPDATE" : "INSERT",
                    () -> collections.recordCollection(moderator, id, review.version(id),
                            collections.payable(id).add(extra), at, NOTE));
            assertThat(collections.activeRows(id)).hasSize(1);
            assertThat(api.database().query("SELECT source || ' ' || state || ' ' || requested_amount::text FROM "
                    + "refund_requests WHERE order_id = ?::uuid", row -> row.getString(1), id))
                    .as("%s: the retried record opened one excess request", table)
                    .containsExactly("COLLECTION_EXCESS PENDING_REVIEW 4.00");
        }
        for (String table : List.of("cod_collections", "orders")) {
            String id = collections.collectedOrder(PLAIN, null, moderator, d1).id();
            failThenRetry(id, table, "UPDATE", () -> collections.voidCollection(admin, id, review.version(id), REASON));
            assertThat(collections.activeRows(id)).isEmpty();
            assertThat(collections.collectionRows(id)).singleElement()
                    .satisfies(row -> assertThat(row.voidReason()).isEqualTo(REASON));
        }
    }

    // IT-42-06: i
    @Test
    void aRecordedAndAVoidedCollectionSurviveARestart() throws Exception {
        var d1 = dispatch.deliveryPerson();
        String recorded = collections.collectedOrder(PLAIN, null, moderator, d1).id();
        String voided = collections.collectedOrder(PLAIN, null, moderator, d1).id();
        assertThat(collections.voidCollection(admin, voided, review.version(voided), REASON).statusCode())
                .isEqualTo(200);
        var shown = List.of(collections.detail(moderator, recorded), collections.detail(moderator, voided));
        var rows = List.of(collections.collectionRows(recorded), collections.collectionRows(voided));
        var versions = List.of(review.version(recorded), review.version(voided));
        var total = collections.collectionTotal();

        api.restart(TODAY);
        var staff = api.actor("MODERATOR");

        assertThat(List.of(collections.detail(staff, recorded), collections.detail(staff, voided)))
                .isEqualTo(shown);
        assertThat(List.of(collections.collectionRows(recorded), collections.collectionRows(voided))).isEqualTo(rows);
        assertThat(List.of(review.version(recorded), review.version(voided))).isEqualTo(versions);
        assertThat(collections.collectionTotal()).as("nothing recorded again").isEqualTo(total);
    }

    /** The command fails at commit with a trigger on {@code table}, writes nothing, then succeeds once. */
    private void failThenRetry(String orderId, String table, String event, Callable<HttpResponse<String>> command)
            throws Exception {
        long version = review.version(orderId);
        var before = collections.written(orderId);
        String tracking = api.database().single("SELECT tracking_number FROM orders WHERE id = ?::uuid",
                String.class, orderId);
        try (var ignored = "INSERT".equals(event) ? notifications.withFailingTrigger(table)
                : notifications.withFailingUpdateTrigger(table)) {
            var failed = command.call();
            assertError(failed, 500, "INTERNAL_ERROR");
            assertOmits(failed, List.of(orderId, tracking, NOTE, REASON));
        }
        assertThat(collections.written(orderId)).as("%s %s: nothing written", table, event).isEqualTo(before);
        assertThat(review.version(orderId)).isEqualTo(version);
        assertThat(command.call().statusCode()).as("%s %s: the retry succeeds", table, event).isEqualTo(200);
        assertThat(review.version(orderId)).isEqualTo(version + 1);
    }
}
