package bd.mediwish.catalog;

import bd.mediwish.testsupport.ApiAssertions;
import org.junit.jupiter.api.AfterAll;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Tag;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.TestInstance;
import org.junit.jupiter.api.extension.ExtendWith;
import org.springframework.boot.test.system.CapturedOutput;
import org.springframework.boot.test.system.OutputCaptureExtension;

import java.math.BigDecimal;
import java.net.http.HttpResponse;
import java.sql.SQLException;
import java.time.Instant;
import java.time.temporal.ChronoUnit;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.Callable;
import java.util.function.Function;

import static bd.mediwish.catalog.CodCollectionTestApi.COLLECTED;
import static bd.mediwish.catalog.CodCollectionTestApi.COLLECTION_WORDS;
import static bd.mediwish.catalog.CodCollectionTestApi.NOTE;
import static bd.mediwish.catalog.CodCollectionTestApi.NOT_COLLECTED;
import static bd.mediwish.catalog.CodCollectionTestApi.REASON;
import static bd.mediwish.catalog.CodCollectionTestApi.collectionPath;
import static bd.mediwish.catalog.CodCollectionTestApi.entries;
import static bd.mediwish.catalog.CodCollectionTestApi.expectPayment;
import static bd.mediwish.catalog.CodCollectionTestApi.minuteText;
import static bd.mediwish.catalog.CodCollectionTestApi.recordBody;
import static bd.mediwish.catalog.CodCollectionTestApi.text;
import static bd.mediwish.catalog.CodCollectionTestApi.voidBody;
import static bd.mediwish.catalog.DeliveryOutcomeTestApi.DELIVERED;
import static bd.mediwish.catalog.DeliveryOutcomeTestApi.RETURNED;
import static bd.mediwish.catalog.DiscountTestApi.items;
import static bd.mediwish.catalog.DiscountTestApi.object;
import static bd.mediwish.catalog.DispatchTestApi.Kind.APPROVED;
import static bd.mediwish.catalog.DispatchTestApi.Kind.PLAIN;
import static bd.mediwish.catalog.DispatchTestApi.OUT;
import static bd.mediwish.catalog.PublicCartQuoteIT.encode;
import static bd.mediwish.testsupport.ApiAssertions.assertError;
import static bd.mediwish.testsupport.ApiAssertions.assertOmits;
import static bd.mediwish.testsupport.ApiAssertions.json;
import static org.assertj.core.api.Assertions.assertThat;

/**
 * Ticket 42 COD collections (AC1–AC3, AC6) on real PostgreSQL with Orders placed over HTTP: one active record on a
 * Delivered Order that changes nothing else, void and record again with the Ticket 35 excess request, amounts and the
 * note rule, time bounds and check order, the customer, guest and search views, the revised payable (IT-39-04h) and
 * clean logs. The Cash to record queue and statement counts are in {@code CodCollectionQueueIT}, collections after a
 * restart in {@code DeliveryOutcomeConcurrencyIT}, races and failures in {@code CodCollectionConcurrencyIT}.
 */
@Tag("integration")
@DisplayName("IT-42-01 COD collection contract (@cross-25-42, @cross-26-42, @cross-30-42, @cross-33-42, "
        + "@cross-34-42, @cross-37-42, @cross-39-42, @cross-40-42, @cross-41-42, @cross-44-42)")
@ExtendWith(OutputCaptureExtension.class)
@TestInstance(TestInstance.Lifecycle.PER_CLASS)
class CodCollectionIT {
    private static final BigDecimal ONE = new BigDecimal("1.00");
    private static final BigDecimal FOUR = new BigDecimal("4.00");
    private static final String MARKUP = "<img src=x onerror=alert(1)> & \"quoted\"";
    /** 500 UTF-16 units: an astral character counts as two. */
    private static final String LONGEST = "📦" + "n".repeat(498);

    private DiscountTestApi api;
    private CheckoutApi checkout;
    private NotificationTestApi notifications;
    private ManualReviewTestApi review;
    private DispatchTestApi dispatch;
    private DeliveryOutcomeTestApi outcomes;
    private CodCollectionTestApi collections;
    private OrderRevisionTestApi revisions;
    private CatalogTestApi.Actor moderator;
    private CatalogTestApi.Actor admin;

    @BeforeAll
    void seed() throws Exception {
        api = DiscountTestApi.start(3, ControlledNotificationProviders.class);
        checkout = new CheckoutApi(api);
        notifications = new NotificationTestApi(checkout);
        review = new ManualReviewTestApi(checkout);
        dispatch = new DispatchTestApi(review);
        outcomes = new DeliveryOutcomeTestApi(dispatch);
        collections = new CodCollectionTestApi(outcomes);
        revisions = new OrderRevisionTestApi(new CancellationTestApi(outcomes));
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

    // IT-42-01 a, k; IT-42-02 a, e, f, g; IT-42-04 e: one record on an approved guest Order
    @Test
    @Tag("contract")
    @Tag("regression")
    void moderatorRecordsOneCollectionAndNothingElseChanges() throws Exception {
        var d1 = dispatch.deliveryPerson();
        var order = collections.deliveredOrder(APPROVED, null, moderator, d1);
        assertThat(order.guest()).isTrue();
        String id = order.id();
        notifications.drain();
        ControlledNotificationProviders.reset();
        long version = review.version(id);
        BigDecimal payable = collections.payable(id);
        Instant at = collections.deliveredMinute(id);
        var before = unchanged(id);
        var catalog = outcomes.catalogFingerprint();
        // The staff status filter has no DELIVERED value (Ticket 41, C5 unchanged), so the item is read from All.
        var queueBefore = review.queueItem(moderator, "", id);
        var uncollected = collections.detail(moderator, id);
        assertThat(expectPayment(uncollected)).containsEntry("state", NOT_COLLECTED).containsEntry("collected", "0.00");
        assertThat(entries(uncollected)).isEmpty();
        assertThat(collections.collectedForUpdate(id)).isEqualByComparingTo("0");

        var shown = CodCollectionTestApi.detail(collections.recordCollection(moderator, id, version, payable, at, null));
        assertThat(shown).containsEntry("status", DELIVERED).containsEntry("version", (int) version + 1);
        assertThat(expectPayment(shown)).containsEntry("state", COLLECTED).containsEntry("payable", text(payable))
                .containsEntry("collected", text(payable)).containsEntry("excess", "0.00");
        var row = collections.collectionRows(id).getFirst();
        assertThat(collections.collectionRows(id)).hasSize(1);
        assertThat(row.amount()).isEqualTo(text(payable));
        assertThat(row.actor()).isEqualTo(moderator.username());
        assertThat(row.hasRequestId()).isTrue();
        assertThat(row.orderVersion()).isEqualTo(version + 1);
        assertThat(row.collectedAt()).isEqualTo(at);
        assertThat(row.recordedAt()).isAfterOrEqualTo(row.collectedAt());
        assertThat(row.note()).isNull();
        assertThat(row.voided()).isFalse();
        assertThat(entries(shown)).singleElement().satisfies(entry -> {
            assertThat(entry).containsEntry("amount", text(payable)).containsEntry("actor", moderator.username())
                    .containsEntry("note", null).containsEntry("voidedAt", null);
            assertThat(Instant.parse((String) entry.get("collectedAt"))).isEqualTo(at);
            assertThat(Instant.parse((String) entry.get("recordedAt"))).isEqualTo(row.recordedAt());
        });
        assertThat(unchanged(id)).as("status, history, assignee, review, snapshot, totals and outbox")
                .isEqualTo(before);
        assertThat(outcomes.catalogFingerprint()).as("catalog and stock").isEqualTo(catalog);
        var queueAfter = review.queueItem(moderator, "", id);
        assertThat(queueAfter).as("the queue item is unchanged by a collection").isEqualTo(queueBefore);
        assertThat(queueAfter.keySet()).containsExactly("id", "trackingNumber", "placedAt", "orderType", "status",
                "cancellationRequested", "review", "paymentMethod", "total");
        assertThat(DispatchTestApi.keys(queueAfter)).doesNotContainAnyElementsOf(COLLECTION_WORDS);
        excessRequest(id, expectPayment(shown), null);
        assertThat(collections.collectedForUpdate(id)).isEqualByComparingTo(payable);
        notifications.drain();
        assertThat(ControlledNotificationProviders.calls()).as("no notice").isEmpty();
    }

    // IT-42-01 c, e; IT-42-04 c: repeats and replays
    @Test
    @Tag("contract")
    @Tag("regression")
    void repeatedAndReplayedRecordsNeverRaiseTheCollectedTotal() throws Exception {
        var d1 = dispatch.deliveryPerson();
        String id = collections.deliveredOrder(PLAIN, null, moderator, d1).id();
        BigDecimal payable = collections.payable(id);
        Instant at = collections.deliveredMinute(id);
        long version = review.version(id);
        var before = collections.collectionTotal();

        refused(id, () -> collections.recordCollection(moderator, id, version - 1, payable, at, null));
        var shown = CodCollectionTestApi.detail(collections.recordCollection(moderator, id, version, payable, at, null));
        assertThat(shown).containsEntry("version", (int) version + 1);
        var rows = collections.collectionRows(id);
        refused(id, () -> collections.recordCollection(moderator, id, version, payable, at, null),
                () -> collections.recordCollection(admin, id, version, payable.add(FOUR), at, NOTE),
                () -> collections.recordCollection(admin, id, version + 1, payable.add(BigDecimal.TEN), at, NOTE));
        assertThat(collections.collectionRows(id)).as("one row, the values of the first record").isEqualTo(rows)
                .hasSize(1);
        assertThat(collections.collectionTotal().amount()).isEqualByComparingTo(before.amount().add(payable));
        assertThat(collections.collectionTotal().count()).isEqualTo(before.count() + 1);
        assertThat(collections.collectedForUpdate(id)).isEqualByComparingTo(payable);

        assertThat(collections.voidCollection(admin, id, review.version(id), REASON).statusCode()).isEqualTo(200);
        assertThat(collections.recordCollection(moderator, id, review.version(id), payable, at, null).statusCode())
                .isEqualTo(200);
        assertThat(collections.collectionTotal().amount()).as("a void and a new record: still one amount")
                .isEqualByComparingTo(before.amount().add(payable));
        assertThat(collections.collectionRows(id)).hasSize(2);
        assertThat(collections.activeRows(id)).hasSize(1);
    }

    // IT-42-01 i; IT-42-02 h; IT-42-04 e; IT-42-05 (void body): void, then record again
    @Test
    @Tag("contract")
    @Tag("regression")
    @Tag("security")
    void aVoidedCollectionNoLongerCountsAndANewOneCanBeRecorded() throws Exception {
        var d1 = dispatch.deliveryPerson();
        String id = collections.deliveredOrder(PLAIN, null, moderator, d1).id();
        notifications.drain();
        ControlledNotificationProviders.reset();
        BigDecimal payable = collections.payable(id);
        BigDecimal tenfold = payable.multiply(BigDecimal.TEN);
        String over = text(tenfold.subtract(payable));
        var outbox = review.outboxEvents(id);
        var catalog = outcomes.catalogFingerprint();
        var snapshot = outcomes.dispatchedSnapshot(id);
        var totals = collections.totals(id);

        var recorded = collections.recorded(moderator, id, tenfold, NOTE);
        assertThat(expectPayment(recorded)).containsEntry("excess", over);
        excessRequest(id, expectPayment(recorded), tenfold.subtract(payable));
        assertThat(collections.collectedForUpdate(id)).isEqualByComparingTo(tenfold);
        var first = collections.collectionRows(id).getFirst();

        long version = review.version(id);
        refused(id, () -> collections.voidCollection(moderator, id, version - 1, REASON));
        var written = collections.written(id);
        assertError(collections.voidCollection(moderator, id, version, LONGEST + "n"), 400, "INVALID_REQUEST");
        assertThat(collections.written(id)).as("nothing written").isEqualTo(written);
        assertThat(review.version(id)).isEqualTo(version);
        String never = collections.deliveredOrder(PLAIN, null, moderator, d1).id();
        refused(never, () -> collections.voidCollection(moderator, never, review.version(never), REASON));

        String padded = "  " + LONGEST + "\n";
        var voided = CodCollectionTestApi.detail(collections.voidCollection(admin, id, version, padded));
        assertThat(voided).containsEntry("version", (int) version + 1).containsEntry("status", DELIVERED);
        assertThat(expectPayment(voided)).containsEntry("state", NOT_COLLECTED).containsEntry("collected", "0.00")
                .containsEntry("excess", "0.00").containsEntry("openRefund", "0.00")
                .containsEntry("refundable", "0.00");
        assertThat(entries(voided)).singleElement().satisfies(entry -> assertThat(entry)
                .containsEntry("voidedBy", admin.username()).containsEntry("voidReason", LONGEST)
                .containsEntry("actor", moderator.username()));
        var voidedRow = collections.collectionRows(id).getFirst();
        assertThat(voidedRow.voided()).isTrue();
        assertThat(voidedRow.voidedBy()).isEqualTo(admin.username());
        assertThat(voidedRow.voidReason()).isEqualTo(LONGEST);
        assertThat(voidedRow.voidOrderVersion()).isEqualTo(version + 1);
        assertThat(voidedRow.amount()).isEqualTo(text(tenfold));
        assertThat(voidedRow.collectedAt()).isEqualTo(first.collectedAt());
        assertThat(voidedRow.note()).isEqualTo(NOTE);
        assertThat(collections.activeRows(id)).isEmpty();
        assertThat(requestRows(id)).as("the void withdraws the excess request")
                .containsExactly("COLLECTION_EXCESS WITHDRAWN " + over);
        assertThat(collections.collectedForUpdate(id)).isEqualByComparingTo("0");

        long afterVoid = review.version(id);
        refused(id, () -> collections.voidCollection(admin, id, version, padded),
                () -> collections.voidCollection(moderator, id, afterVoid, REASON));

        BigDecimal right = payable.add(FOUR);
        var again = CodCollectionTestApi.detail(collections.recordCollection(moderator, id, afterVoid, right,
                collections.deliveredMinute(id), NOTE));
        assertThat(again).containsEntry("version", (int) afterVoid + 1);
        var payment = expectPayment(again);
        assertThat(payment).containsEntry("state", COLLECTED).containsEntry("collected", text(right))
                .containsEntry("excess", "4.00").containsEntry("refunded", "0.00").containsEntry("openRefund", "4.00")
                .containsEntry("refundable", text(payable));
        assertThat(requestRows(id)).as("the new record opens a new excess request")
                .containsExactly("COLLECTION_EXCESS WITHDRAWN " + over, "COLLECTION_EXCESS PENDING_REVIEW 4.00");
        assertThat(items(payment, "refunds")).filteredOn(entry -> "PENDING_REVIEW".equals(entry.get("state")))
                .singleElement().satisfies(entry -> assertThat(entry).containsEntry("source", "COLLECTION_EXCESS")
                        .containsEntry("requestedAmount", "4.00").containsEntry("customerReason", null));
        assertThat(entries(again)).hasSize(2);
        var rows = collections.collectionRows(id);
        assertThat(rows.getFirst()).as("the voided row is unchanged").isEqualTo(voidedRow);
        assertThat(rows.getLast().voided()).isFalse();
        assertThat(rows.getLast().orderVersion()).isEqualTo(afterVoid + 1);
        assertThat(collections.activeRows(id)).hasSize(1);
        assertThat(collections.collectedForUpdate(id)).isEqualByComparingTo(right);

        notifications.drain();
        assertThat(review.outboxEvents(id)).as("no outbox row").isEqualTo(outbox);
        assertThat(ControlledNotificationProviders.calls()).as("no notice").isEmpty();
        assertThat(outcomes.catalogFingerprint()).as("catalog and stock").isEqualTo(catalog);
        assertThat(outcomes.dispatchedSnapshot(id)).isEqualTo(snapshot);
        assertThat(collections.totals(id)).as("order totals and lines").isEqualTo(totals);
        assertThat(api.database().query("SELECT table_name FROM information_schema.tables WHERE table_schema = ? "
                + "ORDER BY 1", row -> row.getString(1), api.database().schema()))
                .as("no obligation or payment-attempt table")
                .noneMatch(name -> name.contains("obligation") || name.contains("payment_attempt"));
    }

    // IT-42-01 d, k; IT-42-02 c, d: every other status is refused (all eight are in CodCollectionRulesTest)
    @Test
    @Tag("contract")
    @Tag("regression")
    void everyStatusOtherThanDeliveredRefusesARecord() throws Exception {
        var d1 = dispatch.deliveryPerson();
        String out = outcomes.outOrder(PLAIN, null, moderator, d1).id();
        String returned = outcomes.failedOrder(PLAIN, null, moderator, d1).id();
        assertThat(outcomes.returned(moderator, returned, review.version(returned)).statusCode()).isEqualTo(200);
        String never = dispatch.confirmed(PLAIN, null, moderator).id();      // never dispatched: no pickup time
        for (var entry : Map.of(out, OUT, returned, RETURNED, never, "CONFIRMED").entrySet()) {
            String id = entry.getKey();
            assertThat(collections.status(id)).isEqualTo(entry.getValue());
            long version = review.version(id);
            refused(id, () -> collections.recordCollection(moderator, id, version, collections.payable(id),
                    Instant.now(), null));
            assertThat(collections.collectionRows(id)).as(entry.getValue()).isEmpty();
            var shown = collections.detail(moderator, id);
            assertThat(expectPayment(shown)).containsEntry("state", NOT_COLLECTED).containsEntry("collected", "0.00")
                    .containsEntry("excess", "0.00");
            assertThat(entries(shown)).isEmpty();
            assertThat(collections.detail(admin, id)).as("Admin and Moderator read the same").isEqualTo(shown);
            assertThat(collections.collectedForUpdate(id)).isEqualByComparingTo("0");
        }
    }

    /** One record to accept: the amount sent, who records it, the note sent and the note stored. */
    private record Cash(Function<BigDecimal, String> amount, CatalogTestApi.Actor actor, String note, String stored) {}

    // IT-42-01 b, f, f2; IT-42-05 (record body, note rule): amounts as entered (D5, D7, OD5)
    @Test
    @Tag("contract")
    @Tag("security")
    void amountsAreStoredAsEnteredAndTheExcessFollows() throws Exception {
        var d1 = dispatch.deliveryPerson();
        String padded = "  Cash counted at the store.\n ";
        var differing = List.of(
                new Cash(payable -> text(payable.subtract(ONE)), moderator, LONGEST, LONGEST),
                new Cash(payable -> text(payable.add(FOUR)), admin, padded, padded.strip()),
                new Cash(payable -> "7.5", moderator, NOTE, NOTE),
                new Cash(payable -> "0.01", moderator, NOTE, NOTE),
                new Cash(payable -> "99999999999.99", moderator, NOTE, NOTE));
        for (var cash : differing) {
            String id = collections.deliveredOrder(PLAIN, null, moderator, d1).id();
            String sent = cash.amount().apply(collections.payable(id));
            long version = review.version(id);
            var before = collections.written(id);
            var answer = collections.recordCollection(cash.actor(), id, version, sent,
                    collections.deliveredMinute(id), null);
            assertError(answer, 400, "INVALID_REQUEST");
            assertOmits(answer, List.of(sent));
            assertThat(collections.written(id)).as("nothing written: %s without a note", sent).isEqualTo(before);
            assertThat(review.version(id)).isEqualTo(version);
            accepted(id, sent, cash);
        }

        // Equality is scale-insensitive: a payable of 300.00 written as "300" needs no note.
        String integer = collections.deliveredOrderOfTotal("300.00", null, moderator, d1).id();
        assertThat(collections.payable(integer)).isEqualByComparingTo("300.00");
        accepted(integer, "300", new Cash(payable -> "300", moderator, null, null));

        // The payable amount with a note is accepted too.
        String noted = collections.deliveredOrder(PLAIN, null, moderator, d1).id();
        accepted(noted, text(collections.payable(noted)), new Cash(CodCollectionTestApi::text, moderator, NOTE, NOTE));
    }

    /** The record of {@code sent} is accepted: stored at scale 2, the excess and its request follow, nothing else. */
    private void accepted(String id, String sent, Cash cash) throws Exception {
        BigDecimal payable = collections.payable(id);
        BigDecimal stored = new BigDecimal(sent).setScale(2);
        BigDecimal excess = stored.subtract(payable).max(BigDecimal.ZERO);
        long version = review.version(id);
        var before = unchanged(id);
        var shown = CodCollectionTestApi.detail(collections.recordCollection(cash.actor(), id, version, sent,
                collections.deliveredMinute(id), cash.note()));
        assertThat(shown).containsEntry("version", (int) version + 1);
        var payment = expectPayment(shown);
        assertThat(payment).containsEntry("state", COLLECTED).containsEntry("payable", text(payable))
                .containsEntry("collected", text(stored)).containsEntry("excess", text(excess));
        assertThat(entries(shown)).singleElement().satisfies(item -> assertThat(item)
                .containsEntry("actor", cash.actor().username()).containsEntry("note", cash.stored()));
        assertThat(collections.collectionRows(id)).singleElement().satisfies(row -> {
            assertThat(row.amount()).as("stored at scale 2: " + sent).isEqualTo(text(stored));
            assertThat(row.note()).isEqualTo(cash.stored());
            assertThat(row.actor()).isEqualTo(cash.actor().username());
            assertThat(row.orderVersion()).isEqualTo(version + 1);
        });
        // Ticket 35 (D14, W21): a record above the total opens one excess request of the excess, without an intent.
        excessRequest(id, payment, excess.signum() > 0 ? excess : null);
        assertThat(unchanged(id)).isEqualTo(before);
    }

    // IT-42-01 g, IT-42-02 b: time bounds (C10) on an Order delivered on the second attempt
    @Test
    @Tag("contract")
    @Tag("regression")
    void theCollectionTimeIsBoundedByThePickupMinuteAndNow() throws Exception {
        var d1 = dispatch.deliveryPerson();
        String id = outcomes.failedOrder(PLAIN, null, moderator, d1).id();
        Instant pickedUp = dispatch.dispatchedAt(id);
        outcomes.retried(moderator, id, d1);
        // StaffOrderRepository MARK_RETRY sets Out and the assignee without touching dispatched_at, so the earliest
        // accepted collection time stays the first pickup minute.
        assertThat(dispatch.dispatchedAt(id)).as("a retry keeps the first pickup time").isEqualTo(pickedUp);
        assertThat(outcomes.delivered(d1.session(), id, review.version(id)).statusCode()).isEqualTo(200);
        assertThat(expectPayment(collections.detail(moderator, id))).containsEntry("state", NOT_COLLECTED);
        var history = outcomes.statusEvents(id);
        assertThat(history).extracting(DeliveryOutcomeTestApi.StatusEvent::transition).endsWith(
                "OUT_FOR_DELIVERY>FAILED_DELIVERY", "FAILED_DELIVERY>OUT_FOR_DELIVERY", "OUT_FOR_DELIVERY>DELIVERED");

        long version = review.version(id);
        BigDecimal payable = collections.payable(id);
        Instant floor = collections.pickupMinute(id);
        var before = collections.written(id);
        for (Instant refused : List.of(floor.minusSeconds(1), Instant.now().plus(10, ChronoUnit.MINUTES))) {
            var answer = collections.recordCollection(moderator, id,
                    recordBody(version, text(payable), refused.truncatedTo(ChronoUnit.SECONDS).toString(), null));
            assertError(answer, 400, "INVALID_REQUEST");
            assertThat(collections.written(id)).as("nothing written").isEqualTo(before);
        }
        var shown = CodCollectionTestApi.detail(collections.recordCollection(moderator, id, version, payable, floor,
                null));
        assertThat(shown).containsEntry("version", (int) version + 1).containsEntry("status", DELIVERED);
        assertThat(expectPayment(shown)).containsEntry("state", COLLECTED).containsEntry("collected", text(payable));
        assertThat(collections.collectionRows(id)).singleElement()
                .satisfies(row -> assertThat(row.collectedAt()).isEqualTo(floor));
        assertThat(outcomes.statusEvents(id)).as("a collection writes no status row").isEqualTo(history);
        assertThat(dispatch.dispatchedAt(id)).isEqualTo(pickedUp);
        assertThat(collections.collectedForUpdate(id)).isEqualByComparingTo(payable);
    }

    // IT-42-01: h Check order (C7)
    @Test
    @Tag("contract")
    @Tag("security")
    void theChecksRunInTheOrderOfTheContract() throws Exception {
        var d1 = dispatch.deliveryPerson();
        String id = collections.deliveredOrder(PLAIN, null, moderator, d1).id();
        long version = review.version(id);
        BigDecimal payable = collections.payable(id);
        Instant at = collections.deliveredMinute(id);
        String unknown = UUID.randomUUID().toString();
        String valid = encode(recordBody(version, text(payable), minuteText(at), null));
        String wrongShape = "{\"version\":\"x\",\"unexpected\":true}";
        String json = "application/json";
        var before = collections.written(id);

        assertError(collections.raw(moderator, collectionPath("not-a-uuid"), "text/plain", valid), 415,
                "INVALID_REQUEST");
        assertError(collections.raw(moderator, collectionPath("not-a-uuid"), json, "{\"version\":"), 400,
                "INVALID_REQUEST");
        assertError(collections.raw(moderator, collectionPath("not-a-uuid"), json, wrongShape), 404, "NOT_FOUND");
        assertError(collections.raw(moderator, collectionPath(unknown), json, wrongShape), 400, "INVALID_REQUEST");
        assertError(collections.recordCollection(moderator, unknown,
                recordBody(version, "1.234", minuteText(at), null)), 400, "INVALID_REQUEST");
        var unknownOrder = collections.recordCollection(moderator, unknown, valid);
        assertError(unknownOrder, 404, "NOT_FOUND");
        var detail404 = checkout.staffDetail(moderator, UUID.randomUUID());
        assertThat(withoutRequestId(unknownOrder)).as("as the Ticket 34 detail 404")
                .isEqualTo(withoutRequestId(detail404));
        var unknownVoid = collections.voidCollection(moderator, unknown, voidBody(version, REASON));
        assertError(unknownVoid, 404, "NOT_FOUND");
        assertThat(withoutRequestId(unknownVoid)).as("void of an unknown Order").isEqualTo(withoutRequestId(detail404));

        // State and version beat the time and note rules.
        refused(id, () -> collections.recordCollection(moderator, id, recordBody(version - 1, text(payable),
                        minuteText(Instant.now().plus(10, ChronoUnit.MINUTES)), null)),
                () -> collections.recordCollection(moderator, id, recordBody(version - 1, text(payable),
                        minuteText(collections.pickupMinute(id).minus(2, ChronoUnit.MINUTES)), null)),
                () -> collections.recordCollection(moderator, id, version - 1, payable.add(FOUR), at, null));
        assertThat(collections.written(id)).isEqualTo(before);
        assertThat(collections.detail(moderator, id)).containsEntry("version", (int) version);
    }

    // IT-42-01: k Account, guest and staff guest search (@cross-30-42, @cross-33-42, @cross-44-42). Ticket 35 (W21):
    // the account detail and the tracked Order now show payment.paid, and an excess request after a record above the
    // total; apart from payment every view is unchanged.
    // IT-42-05: markup in a note or reason is stored literally and shown to staff only.
    @Test
    @Tag("contract")
    @Tag("security")
    void customerGuestAndSearchViewsAreUnchangedByACollection() throws Exception {
        var d1 = dispatch.deliveryPerson();
        var customer = notifications.customer(false).actor();
        var account = collections.deliveredOrder(PLAIN, customer, moderator, d1);
        var guest = collections.deliveredOrder(PLAIN, null, moderator, d1);
        Map<String, String> before = customerBodies(customer, account, guest);
        var unpaid = new LinkedHashMap<String, Object>();
        unpaid.put("paid", null);
        unpaid.put("refunded", "0.00");
        unpaid.put("canRequestRefund", false);
        unpaid.put("refund", null);
        assertThat(payment(checkout.detail(customer, account.id()))).isEqualTo(unpaid);
        assertThat(payment(review.customerView(guest))).isEqualTo(unpaid);

        collections.recorded(moderator, account.id(), null, MARKUP);
        BigDecimal guestPaid = collections.payable(guest.id()).add(FOUR);
        collections.recorded(admin, guest.id(), guestPaid, MARKUP);

        Map<String, String> after = customerBodies(customer, account, guest);
        assertThat(after).as("customer, guest and search views apart from payment").isEqualTo(before);
        var paid = new LinkedHashMap<String, Object>();
        paid.put("paid", text(collections.payable(account.id())));
        paid.put("refunded", "0.00");
        paid.put("canRequestRefund", true);
        paid.put("refund", null);
        assertThat(payment(checkout.detail(customer, account.id()))).as("paid at the total").isEqualTo(paid);
        var guestPayment = payment(review.customerView(guest));
        assertThat(guestPayment).containsEntry("paid", text(guestPaid)).containsEntry("canRequestRefund", false);
        var excess = object(guestPayment.get("refund"));
        assertThat(excess.get("requestedAt")).isInstanceOf(String.class);
        var expected = new LinkedHashMap<String, Object>();
        expected.put("state", "REQUESTED");
        expected.put("amount", null);
        expected.put("reason", null);
        expected.put("decisionReason", null);
        expected.put("requestedAt", excess.get("requestedAt"));
        expected.put("earlierRejectionReason", null);
        expected.put("refundedOn", null);
        assertThat(excess).as("the excess request, shown as requested with no reason").isEqualTo(expected);
        var raw = new ArrayList<>(List.of(checkout.detail(customer, account.id()).body(),
                review.customerView(guest).body()));

        assertThat(collections.voidCollection(admin, guest.id(), review.version(guest.id()), MARKUP).statusCode())
                .isEqualTo(200);
        assertThat(entries(collections.detail(moderator, account.id()))).singleElement()
                .satisfies(entry -> assertThat(entry).containsEntry("note", MARKUP));
        assertThat(entries(collections.detail(moderator, guest.id()))).singleElement()
                .satisfies(entry -> assertThat(entry).containsEntry("note", MARKUP)
                        .containsEntry("voidReason", MARKUP));
        assertThat(collections.collectionRows(guest.id())).singleElement().satisfies(row -> {
            assertThat(row.note()).isEqualTo(MARKUP);
            assertThat(row.voidReason()).isEqualTo(MARKUP);
        });
        Map<String, String> voided = customerBodies(customer, account, guest);
        assertThat(voided).as("customer, guest and search views after the void").isEqualTo(before);
        assertThat(payment(review.customerView(guest)).get("paid")).isNull();
        raw.add(checkout.detail(customer, account.id()).body());
        raw.add(review.customerView(guest).body());
        for (var bodies : List.of(before.values(), after.values(), voided.values(), raw)) {
            for (String body : bodies) {
                for (String word : COLLECTION_WORDS) {
                    assertThat(body).as("no %s in a customer view", word).doesNotContain(word);
                }
                assertThat(body).as("no note, reason or staff name")
                        .doesNotContain("onerror", moderator.username(), admin.username());
            }
        }
    }

    // IT-39-04h: the collection uses the revised payable (@cross-39-42; AC3 adapted to COD)
    @Test
    @Tag("regression")
    void collectionUsesRevisedPayable() throws Exception {
        var d1 = dispatch.deliveryPerson();
        var products = revisions.revisionProducts();
        var order = revisions.threePackOrder(products, api.actor("CUSTOMER"));
        String id = order.id();
        revisions.revised(moderator, id, OrderRevisionTestApi.to(revisions.lineOf(id, products.pack()), 2));
        revisions.ready(moderator, order, d1, false);
        dispatch.pickedUp(d1, id);
        assertThat(outcomes.delivered(d1.session(), id, review.version(id)).statusCode()).isEqualTo(200);
        BigDecimal revised = revisions.payable(id);
        BigDecimal original = api.database().single("SELECT original_total FROM orders WHERE id = ?::uuid",
                BigDecimal.class, id);
        assertThat(revised).isLessThan(original);
        assertThat(expectPayment(revisions.staffView(moderator, id))).containsEntry("state", NOT_COLLECTED)
                .containsEntry("payable", OrderRevisionTestApi.text(revised));

        long version = review.version(id);
        var at = collections.deliveredMinute(id);
        var rows = collections.collectionRows(id);
        assertError(collections.recordCollection(moderator, id, version, original, at, null), 400, "INVALID_REQUEST");
        assertThat(collections.collectionRows(id)).as("the old total needs a note and is refused").isEqualTo(rows);
        var recorded = OrderRevisionTestApi.staffDetail(collections.recordCollection(moderator, id, version, revised,
                at, null));
        assertThat(expectPayment(recorded)).containsEntry("state", "COLLECTED")
                .containsEntry("collected", OrderRevisionTestApi.text(revised)).containsEntry("excess", "0.00")
                .containsEntry("payable", OrderRevisionTestApi.text(revised));
        assertThat(collections.activeRows(id)).hasSize(1);
    }

    // IT-42-05: logs
    @Test
    @Tag("security")
    void logsHoldNoAmountNoteReasonRecipientContentsTrackingNumberOrToken(CapturedOutput output) throws Exception {
        var d1 = dispatch.deliveryPerson();
        var customer = notifications.customer(true);
        var order = collections.deliveredOrder(PLAIN, customer.actor(), moderator, d1);
        var staff = review.detail(moderator, order.id());
        String note = "Synthetic log probe note 4471";
        String reason = "Synthetic log probe reason 5582";
        BigDecimal sent = collections.payable(order.id()).add(new BigDecimal("4271.35"));
        var secrets = new ArrayList<String>(List.of(order.tracking(), customer.mobile(), customer.email(), note, reason,
                text(sent), d1.session().token(), moderator.token(), admin.token()));
        object(staff.get("delivery")).values().forEach(value -> secrets.add((String) value));
        DiscountTestApi.items(staff, "lines").forEach(line -> secrets.add((String) line.get("name")));
        long version = review.version(order.id());
        var at = collections.deliveredMinute(order.id());

        assertError(collections.recordCollection(d1.session(), order.id(), version, sent, at, note), 403, "ACCESS_DENIED");
        assertError(collections.recordCollection(moderator, order.id(), version, sent, at, null), 400, "INVALID_REQUEST");
        assertError(collections.recordCollection(moderator, order.id(), version, sent, at, note + "\u0007"), 400,
                "INVALID_REQUEST");
        assertError(collections.recordCollection(moderator, order.id(), version - 1, sent, at, note), 409,
                "STALE_UPDATE");
        assertThat(collections.recordCollection(moderator, order.id(), version, sent, at, note).statusCode())
                .isEqualTo(200);
        assertError(collections.voidCollection(moderator, order.id(), version, reason), 409, "STALE_UPDATE");
        assertThat(collections.voidCollection(admin, order.id(), review.version(order.id()), reason).statusCode())
                .isEqualTo(200);
        review.detail(moderator, order.id());
        notifications.drain();

        assertThat(output.getAll()).contains("\"message\":\"HTTP response status=");
        ApiAssertions.assertOmits("captured output", output.getAll(), secrets);
    }

    /**
     * Ticket 35 (W21): the Order's request rows and the staff payment's refund figures after a record of an active
     * collection: one pending excess request of {@code excess}, with no outbox intent, or ({@code null}) none.
     */
    private void excessRequest(String id, Map<String, Object> payment, BigDecimal excess) throws Exception {
        BigDecimal collected = new BigDecimal((String) payment.get("collected"));
        var requests = requestRows(id);
        var intents = review.outboxEvents(id).stream().filter(type -> type.startsWith("REFUND_")).toList();
        assertThat(intents).as("an excess request has no intent").isEmpty();
        if (excess == null) {
            assertThat(requests).as("no request at or below the total").isEmpty();
            assertThat(items(payment, "refunds")).isEmpty();
            assertThat(payment).containsEntry("openRefund", "0.00").containsEntry("refundable", text(collected));
            return;
        }
        assertThat(requests).containsExactly("COLLECTION_EXCESS PENDING_REVIEW " + text(excess));
        assertThat(items(payment, "refunds")).singleElement().satisfies(entry -> assertThat(entry)
                .containsEntry("source", "COLLECTION_EXCESS").containsEntry("state", "PENDING_REVIEW")
                .containsEntry("requestedAmount", text(excess)).containsEntry("customerReason", null));
        assertThat(payment).containsEntry("refunded", "0.00").containsEntry("openRefund", text(excess))
                .containsEntry("refundable", text(collected.subtract(excess)));
    }

    /** Ticket 35: the Order's refund request rows as {@code source state amount}, oldest first. */
    private List<String> requestRows(String orderId) throws SQLException {
        return api.database().query("SELECT source || ' ' || state || ' ' || requested_amount::text FROM "
                + "refund_requests WHERE order_id = ?::uuid ORDER BY order_version", row -> row.getString(1), orderId);
    }

    private static Map<String, Object> payment(HttpResponse<String> response) {
        return object(json(response).get("payment"));
    }

    /**
     * IT-42-01: k, the three customer-facing reads of both Orders as text, each with its exact key set checked; Ticket
     * 35: the account detail and the tracked Order without {@code payment}, which a collection changes.
     */
    private Map<String, String> customerBodies(CatalogTestApi.Actor customer, ManualReviewTestApi.Placed account,
                                               ManualReviewTestApi.Placed guest) throws Exception {
        var bodies = new HashMap<String, String>();
        var history = checkout.history(customer, "");
        OrderHistoryIT.page(history);
        bodies.put("history", history.body());
        var detail = checkout.detail(customer, account.id());
        var detailBody = new java.util.LinkedHashMap<>(OrderHistoryIT.detail(detail));
        detailBody.remove("payment");
        bodies.put("detail", detailBody.toString());
        var tracked = review.customerView(guest);
        var trackedBody = new java.util.LinkedHashMap<>(GuestOrderTrackingIT.tracked(tracked));
        trackedBody.remove("payment");
        bodies.put("tracked", trackedBody.toString());
        var search = checkout.staffGuestSearch(moderator, Map.of("trackingNumber", guest.tracking()));
        assertThat(search.statusCode()).isEqualTo(200);
        assertThat(items(json(search), "items")).singleElement().satisfies(item -> assertThat(item.keySet())
                .containsExactly("id", "trackingNumber", "placedAt", "recipientName", "mobile", "status", "total"));
        bodies.put("search", search.body());
        return bodies;
    }

    /** Status, history, assignee, snapshot, totals, review and outbox rows: what a collection must not change. */
    private List<Object> unchanged(String id) throws Exception {
        var shown = collections.detail(moderator, id);
        return List.of(collections.status(id), review.statusChanges(id), outcomes.dispatchedSnapshot(id),
                review.outboxEvents(id), dispatch.assignmentRows(id), dispatch.assignee(id), review.reviewRows(id),
                collections.totals(id), items(shown, "history"), shown.get("lines"), shown.get("summary"));
    }

    /** Each command answers {@code 409 STALE_UPDATE}; nothing is written and the version is unchanged. */
    @SafeVarargs
    private void refused(String id, Callable<HttpResponse<String>>... commands) throws Exception {
        long version = review.version(id);
        var before = collections.written(id);
        for (var command : commands) {
            assertError(command.call(), 409, "STALE_UPDATE");
            assertThat(collections.written(id)).as("nothing written").isEqualTo(before);
            assertThat(review.version(id)).isEqualTo(version);
        }
    }

    private static Map<String, Object> withoutRequestId(HttpResponse<String> response) {
        var body = new HashMap<>(json(response));
        body.remove("requestId");
        return body;
    }
}
