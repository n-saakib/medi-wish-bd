package bd.mediwish.catalog;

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
import java.time.Instant;
import java.time.temporal.ChronoUnit;
import java.util.ArrayList;
import java.util.HashMap;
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
import static bd.mediwish.catalog.DeliveryOutcomeTestApi.DELIVERED;
import static bd.mediwish.catalog.DeliveryOutcomeTestApi.RETURNED;
import static bd.mediwish.catalog.DiscountTestApi.items;
import static bd.mediwish.catalog.DiscountTestApi.object;
import static bd.mediwish.catalog.DispatchTestApi.Kind.PLAIN;
import static bd.mediwish.catalog.DispatchTestApi.OUT;
import static bd.mediwish.catalog.DispatchTestApi.READY;
import static bd.mediwish.catalog.PublicCartQuoteIT.encode;
import static bd.mediwish.testsupport.ApiAssertions.assertError;
import static bd.mediwish.testsupport.ApiAssertions.assertOmits;
import static bd.mediwish.testsupport.ApiAssertions.json;
import static org.assertj.core.api.Assertions.assertThat;

/**
 * Ticket 42 IT-42-01 (K1–K5, K9; AC1–AC3) on real PostgreSQL with Orders placed over HTTP: Moderator and Admin record
 * one collection on a Delivered Order (a, b); a second one (c), every other status (d) and a stale version (e) are
 * {@code 409} with nothing written; amounts are stored as entered and the excess follows (f); the note rule of OD5 (f2),
 * the time bounds (g) and the check order of C7 (h); void, then record again (i); Ticket 41 commands on a collected
 * Order stay refused (j, j2); every other projection keeps its key set (k).
 */
@Tag("integration")
@Tag("contract")
@DisplayName("IT-42-01 COD collection contract (@cross-34-42, @cross-40-42, @cross-41-42, @cross-30-42, "
        + "@cross-33-42, @cross-44-42)")
@TestInstance(TestInstance.Lifecycle.PER_CLASS)
class CodCollectionIT {
    private static final BigDecimal ONE = new BigDecimal("1.00");
    private static final BigDecimal FOUR = new BigDecimal("4.00");

    private DiscountTestApi api;
    private CheckoutApi checkout;
    private NotificationTestApi notifications;
    private ManualReviewTestApi review;
    private DispatchTestApi dispatch;
    private DeliveryOutcomeTestApi outcomes;
    private CodCollectionTestApi collections;
    private CatalogTestApi.Actor moderator;
    private CatalogTestApi.Actor admin;
    private Instant started;
    private Map<String, ManualReviewTestApi.Placed> byStatus;

    @BeforeAll
    void seed() throws Exception {
        api = DiscountTestApi.start(3, ControlledNotificationProviders.class);
        checkout = new CheckoutApi(api);
        notifications = new NotificationTestApi(checkout);
        review = new ManualReviewTestApi(checkout);
        dispatch = new DispatchTestApi(review);
        outcomes = new DeliveryOutcomeTestApi(dispatch);
        collections = new CodCollectionTestApi(outcomes);
        moderator = api.actor("MODERATOR");
        admin = checkout.admin();
        started = Instant.now().truncatedTo(ChronoUnit.MINUTES);
    }

    @AfterAll
    void close() throws Exception {
        if (api != null) api.close();
    }

    @BeforeEach
    void resetProviders() { ControlledNotificationProviders.reset(); }

    @AfterEach
    void drain() throws Exception { notifications.drain(); }

    // IT-42-01: a Record (Moderator)
    @Test
    void moderatorRecordsOneCollectionAndNothingElseChanges() throws Exception {
        var d1 = dispatch.deliveryPerson();
        String id = collections.deliveredOrder(PLAIN, null, moderator, d1).id();
        long version = review.version(id);
        BigDecimal payable = collections.payable(id);
        Instant at = collections.deliveredMinute(id);
        var before = unchanged(id);
        assertThat(expectPayment(collections.detail(moderator, id))).containsEntry("state", NOT_COLLECTED)
                .containsEntry("collected", "0.00");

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
        assertThat(unchanged(id)).as("status, history, assignee, snapshot, totals and outbox").isEqualTo(before);
    }

    // IT-42-01: b Record (Admin) with a note stored stripped
    @Test
    void adminRecordsWithANoteStoredStripped() throws Exception {
        var d1 = dispatch.deliveryPerson();
        String id = collections.deliveredOrder(PLAIN, null, moderator, d1).id();
        long version = review.version(id);
        BigDecimal payable = collections.payable(id);
        var before = unchanged(id);

        var shown = CodCollectionTestApi.detail(collections.recordCollection(admin, id, version, payable,
                collections.deliveredMinute(id), "  Cash counted at the store.\n "));
        assertThat(entries(shown)).singleElement().satisfies(entry -> assertThat(entry)
                .containsEntry("actor", admin.username()).containsEntry("note", "Cash counted at the store."));
        assertThat(collections.collectionRows(id)).singleElement().satisfies(row -> {
            assertThat(row.actor()).isEqualTo(admin.username());
            assertThat(row.note()).isEqualTo("Cash counted at the store.");
            assertThat(row.orderVersion()).isEqualTo(version + 1);
        });
        assertThat(unchanged(id)).isEqualTo(before);
    }

    // IT-42-01: c Second entry
    @Test
    void aSecondCollectionOnTheSameOrderIsStale() throws Exception {
        var d1 = dispatch.deliveryPerson();
        String id = collections.collectedOrder(PLAIN, null, moderator, d1).id();
        BigDecimal payable = collections.payable(id);
        Instant at = collections.deliveredMinute(id);
        var rows = collections.collectionRows(id);
        long version = review.version(id);
        refused(id, () -> collections.recordCollection(moderator, id, version, payable, at, null),
                () -> collections.recordCollection(admin, id, version, payable.add(FOUR), at, NOTE),
                () -> collections.recordCollection(admin, id, version - 1, payable, at, null));
        assertThat(collections.collectionRows(id)).as("one row, the values of the first record").isEqualTo(rows);
        assertThat(rows).hasSize(1);
    }

    // IT-42-01: d Wrong status
    @Test
    void everyStatusOtherThanDeliveredRefusesARecord() throws Exception {
        for (var entry : byStatus().entrySet()) {
            String id = entry.getValue().id();
            long version = review.version(id);
            refused(id, () -> collections.recordCollection(moderator, id, version, collections.payable(id), started,
                    null));
            assertThat(collections.collectionRows(id)).as(entry.getKey()).isEmpty();
            assertThat(expectPayment(collections.detail(moderator, id))).containsEntry("state", NOT_COLLECTED);
        }
    }

    // IT-42-01: e Stale version, then the current version
    @Test
    void oneVersionBelowIsStaleThenTheCurrentVersionIsAccepted() throws Exception {
        var d1 = dispatch.deliveryPerson();
        String id = collections.deliveredOrder(PLAIN, null, moderator, d1).id();
        long version = review.version(id);
        BigDecimal payable = collections.payable(id);
        Instant at = collections.deliveredMinute(id);
        refused(id, () -> collections.recordCollection(moderator, id, version - 1, payable, at, null));
        var shown = CodCollectionTestApi.detail(collections.recordCollection(moderator, id, version, payable, at, null));
        assertThat(shown).containsEntry("version", (int) version + 1);
    }

    // IT-42-01: f Amounts as entered (D5)
    @Test
    void amountsAreStoredAsEnteredAndTheExcessFollows() throws Exception {
        var d1 = dispatch.deliveryPerson();
        List<Function<BigDecimal, String>> amounts = List.of(
                payable -> text(payable.subtract(ONE)),            // short
                payable -> text(payable.add(FOUR)),                // over
                payable -> "7", payable -> "7.5", payable -> "0.01", payable -> "99999999999.99");
        for (var sentFor : amounts) {
            String id = collections.deliveredOrder(PLAIN, null, moderator, d1).id();
            BigDecimal payable = collections.payable(id);
            String sent = sentFor.apply(payable);
            BigDecimal stored = new BigDecimal(sent).setScale(2);
            long version = review.version(id);
            var shown = CodCollectionTestApi.detail(collections.recordCollection(moderator, id, version, sent,
                    collections.deliveredMinute(id), NOTE));
            BigDecimal excess = stored.subtract(payable).max(BigDecimal.ZERO);
            var payment = expectPayment(shown);
            assertThat(payment).containsEntry("state", COLLECTED).containsEntry("collected", text(stored))
                    .containsEntry("excess", text(excess));
            assertThat(collections.collectionRows(id)).singleElement().satisfies(row -> {
                assertThat(row.amount()).as("stored at scale 2: " + sent).isEqualTo(text(stored));
                assertThat(row.note()).isEqualTo(NOTE);
            });
            // Ticket 35 (D14, W21): a record above the total opens one excess request of the excess, without an intent.
            excessRequest(id, payment, excess.signum() > 0 ? excess : null);
        }
    }

    // IT-42-01: f2 The note rule (D7, OD5)
    @Test
    void aDifferingAmountNeedsANoteAndAnEqualAmountDoesNot() throws Exception {
        var d1 = dispatch.deliveryPerson();
        String id = collections.deliveredOrder(PLAIN, null, moderator, d1).id();
        BigDecimal payable = collections.payable(id);
        Instant at = collections.deliveredMinute(id);
        long version = review.version(id);
        var before = collections.written(id);
        for (BigDecimal sent : List.of(payable.subtract(ONE), payable.add(FOUR))) {
            var answer = collections.recordCollection(moderator, id, version, sent, at, null);
            assertError(answer, 400, "INVALID_REQUEST");
            assertOmits(answer, List.of(text(sent)));
            assertThat(collections.written(id)).as("nothing written").isEqualTo(before);
            assertThat(review.version(id)).isEqualTo(version);
        }
        assertThat(CodCollectionTestApi.detail(collections.recordCollection(moderator, id, version,
                payable.subtract(ONE), at, NOTE))).containsEntry("version", (int) version + 1);

        // Equality is scale-insensitive: a payable of 300.00 written as "300" needs no note.
        String integer = collections.deliveredOrderOfTotal("300.00", null, moderator, d1).id();
        long iv = review.version(integer);
        var shown = CodCollectionTestApi.detail(collections.recordCollection(moderator, integer, iv, "300",
                collections.deliveredMinute(integer), null));
        assertThat(expectPayment(shown)).containsEntry("payable", "300.00").containsEntry("collected", "300.00")
                .containsEntry("excess", "0.00");
        assertThat(collections.collectionRows(integer)).singleElement()
                .satisfies(row -> assertThat(row.amount()).isEqualTo("300.00"));

        // The payable amount with a note is accepted too.
        String noted = collections.deliveredOrder(PLAIN, null, moderator, d1).id();
        collections.recorded(moderator, noted, null, NOTE);
        assertThat(collections.collectionRows(noted)).singleElement()
                .satisfies(row -> assertThat(row.note()).isEqualTo(NOTE));
    }

    // IT-42-01: g Time bounds (C10)
    @Test
    void theCollectionTimeIsBoundedByThePickupMinuteAndNow() throws Exception {
        var d1 = dispatch.deliveryPerson();
        String id = collections.deliveredOrder(PLAIN, null, moderator, d1).id();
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
        assertThat(shown).containsEntry("version", (int) version + 1);
        assertThat(collections.collectionRows(id)).singleElement()
                .satisfies(row -> assertThat(row.collectedAt()).isEqualTo(floor));
    }

    // IT-42-01: h Check order (C7)
    @Test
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
        assertThat(withoutRequestId(unknownOrder)).as("as the Ticket 34 detail 404").isEqualTo(withoutRequestId(detail404));

        // State and version beat the time and note rules.
        refused(id, () -> collections.recordCollection(moderator, id, recordBody(version - 1, text(payable),
                        minuteText(Instant.now().plus(10, ChronoUnit.MINUTES)), null)),
                () -> collections.recordCollection(moderator, id, recordBody(version - 1, text(payable),
                        minuteText(collections.pickupMinute(id).minus(2, ChronoUnit.MINUTES)), null)),
                () -> collections.recordCollection(moderator, id, version - 1, payable.add(FOUR), at, null));
        assertThat(collections.written(id)).isEqualTo(before);
        assertThat(collections.detail(moderator, id)).containsEntry("version", (int) version);
    }

    // IT-42-01: i Void, then record again (K5)
    @Test
    void aVoidedCollectionNoLongerCountsAndANewOneCanBeRecorded() throws Exception {
        var d1 = dispatch.deliveryPerson();
        String id = collections.collectedOrder(PLAIN, null, moderator, d1).id();
        BigDecimal payable = collections.payable(id);
        long version = review.version(id);
        var before = collections.written(id);
        String never = collections.deliveredOrder(PLAIN, null, moderator, d1).id();
        refused(never, () -> collections.voidCollection(moderator, never, review.version(never), REASON));
        refused(id, () -> collections.voidCollection(moderator, id, version - 1, REASON));
        assertThat(collections.written(id)).isEqualTo(before);

        var voided = CodCollectionTestApi.detail(collections.voidCollection(admin, id, version, "  " + REASON + "\n"));
        assertThat(voided).containsEntry("version", (int) version + 1).containsEntry("status", DELIVERED);
        assertThat(expectPayment(voided)).containsEntry("state", NOT_COLLECTED).containsEntry("collected", "0.00")
                .containsEntry("excess", "0.00");
        assertThat(entries(voided)).singleElement().satisfies(entry -> assertThat(entry)
                .containsEntry("voidedBy", admin.username()).containsEntry("voidReason", REASON)
                .containsEntry("actor", moderator.username()));
        var voidedRow = collections.collectionRows(id).getFirst();
        assertThat(voidedRow.voided()).isTrue();
        assertThat(voidedRow.voidedBy()).isEqualTo(admin.username());
        assertThat(voidedRow.voidReason()).isEqualTo(REASON);
        assertThat(voidedRow.voidOrderVersion()).isEqualTo(version + 1);
        assertThat(voidedRow.amount()).isEqualTo(text(payable));
        assertThat(collections.activeRows(id)).isEmpty();

        long afterVoid = review.version(id);
        refused(id, () -> collections.voidCollection(moderator, id, afterVoid, REASON));

        var again = CodCollectionTestApi.detail(collections.recordCollection(moderator, id, afterVoid,
                payable.add(FOUR), collections.deliveredMinute(id), NOTE));
        assertThat(again).containsEntry("version", (int) afterVoid + 1);
        assertThat(expectPayment(again)).containsEntry("state", COLLECTED)
                .containsEntry("collected", text(payable.add(FOUR))).containsEntry("excess", "4.00");
        excessRequest(id, expectPayment(again), FOUR);
        assertThat(entries(again)).hasSize(2);
        var rows = collections.collectionRows(id);
        assertThat(rows.getFirst()).as("the voided row is unchanged").isEqualTo(voidedRow);
        assertThat(rows.getLast().voided()).isFalse();
        assertThat(rows.getLast().orderVersion()).isEqualTo(afterVoid + 1);
        assertThat(collections.activeRows(id)).hasSize(1);
    }

    // IT-42-01: j Ticket 41 commands on a collected Order
    @Test
    void ticket41CommandsOnACollectedOrderAreStale() throws Exception {
        var d1 = dispatch.deliveryPerson();
        var d2 = dispatch.deliveryPerson();
        String id = collections.collectedOrder(PLAIN, null, moderator, d1).id();
        long version = review.version(id);
        refused(id, () -> outcomes.delivered(d1.session(), id, version),
                () -> outcomes.failed(d1.session(), id, version, DeliveryOutcomeTestApi.NOTE),
                () -> outcomes.retry(moderator, id, version, d2.id()),
                () -> outcomes.returned(admin, id, version));
        assertThat(collections.activeRows(id)).hasSize(1);
        assertThat(collections.status(id)).isEqualTo(DELIVERED);

        // IT-42-01: j2 Not the assignee
        var before = collections.written(id);
        assertError(outcomes.delivered(d2.session(), id, version), 404, "NOT_FOUND");
        assertThat(collections.written(id)).isEqualTo(before);
    }

    // IT-42-01: k Staff projections of every status
    @Test
    void everyStaffDetailCarriesTheWidenedPaymentAndStaffReadsAreIdentical() throws Exception {
        var d1 = dispatch.deliveryPerson();
        var delivered = collections.deliveredOrder(PLAIN, null, moderator, d1).id();
        var ids = new ArrayList<>(List.of(delivered));
        for (String status : List.of(OUT, RETURNED, "CANCELLED")) ids.add(byStatus().get(status).id());
        for (String id : ids) {
            var shown = collections.detail(moderator, id);
            assertThat(expectPayment(shown)).containsEntry("state", NOT_COLLECTED).containsEntry("collected", "0.00")
                    .containsEntry("excess", "0.00");
            assertThat(entries(shown)).isEmpty();
            assertThat(collections.detail(admin, id)).as("Admin and Moderator read the same").isEqualTo(shown);
        }
    }

    // IT-42-01: k Queue item and delivery item
    @Test
    void theQueueItemAndTheDeliveryItemCarryNoCollection() throws Exception {
        var d1 = dispatch.deliveryPerson();
        String id = collections.deliveredOrder(PLAIN, null, moderator, d1).id();
        var other = outcomes.outOrder(PLAIN, null, moderator, d1);
        var ready = dispatch.readyOrder(PLAIN, null, moderator, d1);
        // The staff status filter has no DELIVERED value (Ticket 41, C5 unchanged), so the item is read from All.
        var queueBefore = review.queueItem(moderator, "", id);
        collections.recorded(moderator, id, null, null);

        var queueAfter = review.queueItem(moderator, "", id);
        assertThat(queueAfter).as("the queue item is unchanged by a collection").isEqualTo(queueBefore);
        assertThat(queueAfter.keySet()).containsExactly("id", "trackingNumber", "placedAt", "orderType", "status",
                "cancellationRequested", "review", "paymentMethod", "total");
        assertThat(DispatchTestApi.keys(queueAfter)).doesNotContainAnyElementsOf(COLLECTION_WORDS);

        assertThat(dispatch.listed(d1.session(), OUT)).contains(other.id()).doesNotContain(id);
        assertThat(dispatch.listed(d1.session(), READY)).contains(ready.id()).doesNotContain(id);
        var item = dispatch.item(d1.session(), OUT, other.id());
        DispatchTestApi.expectDeliveryItem(item);
        assertThat(item).containsEntry("cashToCollect", text(collections.payable(other.id())));
        assertThat(DispatchTestApi.keys(item)).doesNotContainAnyElementsOf(COLLECTION_WORDS);
    }

    // IT-42-01: k Account, guest and staff guest search (@cross-30-42, @cross-33-42, @cross-44-42). Ticket 35 (W21):
    // the account detail and the tracked Order now show payment.paid, and an excess request after a record above the
    // total; apart from payment every view is unchanged.
    @Test
    void customerGuestAndSearchViewsAreUnchangedByACollection() throws Exception {
        var d1 = dispatch.deliveryPerson();
        var customer = notifications.customer(false).actor();
        var account = collections.deliveredOrder(PLAIN, customer, moderator, d1);
        var guest = collections.deliveredOrder(PLAIN, null, moderator, d1);
        Map<String, String> before = customerBodies(customer, account, guest);
        var unpaid = new java.util.LinkedHashMap<String, Object>();
        unpaid.put("paid", null);
        unpaid.put("refunded", "0.00");
        unpaid.put("canRequestRefund", false);
        unpaid.put("refund", null);
        assertThat(payment(checkout.detail(customer, account.id()))).isEqualTo(unpaid);
        assertThat(payment(review.customerView(guest))).isEqualTo(unpaid);

        collections.recorded(moderator, account.id(), null, null);
        BigDecimal guestPaid = collections.payable(guest.id()).add(FOUR);
        collections.recorded(admin, guest.id(), guestPaid, NOTE);

        Map<String, String> after = customerBodies(customer, account, guest);
        assertThat(after).as("customer, guest and search views apart from payment").isEqualTo(before);
        var paid = new java.util.LinkedHashMap<String, Object>();
        paid.put("paid", text(collections.payable(account.id())));
        paid.put("refunded", "0.00");
        paid.put("canRequestRefund", true);
        paid.put("refund", null);
        assertThat(payment(checkout.detail(customer, account.id()))).as("paid at the total").isEqualTo(paid);
        var guestPayment = payment(review.customerView(guest));
        assertThat(guestPayment).containsEntry("paid", text(guestPaid)).containsEntry("canRequestRefund", false);
        var excess = object(guestPayment.get("refund"));
        assertThat(excess.get("requestedAt")).isInstanceOf(String.class);
        var expected = new java.util.LinkedHashMap<String, Object>();
        expected.put("state", "REQUESTED");
        expected.put("amount", null);
        expected.put("reason", null);
        expected.put("decisionReason", null);
        expected.put("requestedAt", excess.get("requestedAt"));
        expected.put("earlierRejectionReason", null);
        expected.put("refundedOn", null);
        assertThat(excess).as("the excess request, shown as requested with no reason").isEqualTo(expected);
        var raw = List.of(checkout.detail(customer, account.id()).body(), review.customerView(guest).body());
        for (var bodies : List.of(before.values(), after.values(), raw)) {
            for (String body : bodies) {
                for (String word : COLLECTION_WORDS) {
                    assertThat(body).as("no %s in a customer view", word).doesNotContain(word);
                }
            }
        }
    }

    /**
     * Ticket 35 (W21): the Order's request rows and the staff payment's refund figures after a record of an active
     * collection: one pending excess request of {@code excess}, with no outbox intent, or ({@code null}) none.
     */
    private void excessRequest(String id, Map<String, Object> payment, BigDecimal excess) throws Exception {
        BigDecimal collected = new BigDecimal((String) payment.get("collected"));
        var requests = api.database().query("SELECT source || ' ' || state || ' ' || requested_amount::text FROM "
                + "refund_requests WHERE order_id = ?::uuid ORDER BY order_version", row -> row.getString(1), id);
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

    /** One Order in each status other than Delivered, built once: only refused commands and reads touch them. */
    private Map<String, ManualReviewTestApi.Placed> byStatus() throws Exception {
        if (byStatus == null) byStatus = collections.ordersByStatus(moderator, dispatch.deliveryPerson());
        return byStatus;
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
