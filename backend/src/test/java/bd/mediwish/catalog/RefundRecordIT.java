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
import java.time.Instant;
import java.time.LocalDate;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.TimeZone;
import java.util.UUID;

import static bd.mediwish.catalog.CodCollectionTestApi.NOTE;
import static bd.mediwish.catalog.DiscountTestApi.object;
import static bd.mediwish.catalog.RefundTestApi.APPROVED;
import static bd.mediwish.catalog.RefundTestApi.COMPLETED;
import static bd.mediwish.catalog.RefundTestApi.EXCESS;
import static bd.mediwish.catalog.RefundTestApi.LOG_TOTAL;
import static bd.mediwish.catalog.RefundTestApi.REASON;
import static bd.mediwish.catalog.RefundTestApi.REFUNDED;
import static bd.mediwish.catalog.RefundTestApi.REJECTION;
import static bd.mediwish.catalog.RefundTestApi.accountBody;
import static bd.mediwish.catalog.RefundTestApi.customerPayment;
import static bd.mediwish.catalog.RefundTestApi.dhakaToday;
import static bd.mediwish.catalog.RefundTestApi.expectCustomer;
import static bd.mediwish.catalog.RefundTestApi.figures;
import static bd.mediwish.catalog.RefundTestApi.money;
import static bd.mediwish.catalog.RefundTestApi.recordBody;
import static bd.mediwish.catalog.RefundTestApi.recordPath;
import static bd.mediwish.catalog.RefundTestApi.syntheticRefundReference;
import static bd.mediwish.catalog.RefundTestApi.trackedBody;
import static bd.mediwish.catalog.RefundTestApi.with;
import static bd.mediwish.catalog.RefundTestApi.withinDhakaDay;
import static bd.mediwish.catalog.RefundTestApi.without;
import static bd.mediwish.testsupport.ApiAssertions.assertError;
import static bd.mediwish.testsupport.ApiAssertions.assertOmits;
import static org.assertj.core.api.Assertions.assertThat;

/**
 * Ticket 36 IT-36-01 (AC1 to AC5, U1; implementation plan A2, A4 to A6, D1 to D12, C1 to C4, C9 to C12, C15, C17,
 * C20, C25) on real PostgreSQL: the manual Refund record on the I1 fixture (collected 1,040.00, approved 200.00). One
 * Refund per approval: recording completes the request and closes the unrecorded rest. Covers the accepted record and
 * its evidence, the customer account and guest views, the short record with its required note, amount, date, evidence
 * and note validation, no approved request, the money date apart from the entry time, a full refund, the Refunds to send
 * queue, the check order and the record floor at an excess. Every refusal writes nothing and is paired with an accepted
 * command. The JVM zone is pinned to UTC so a default-zone date bug cannot hide behind this machine's Asia/Dhaka zone
 * (e2e plan section 3). Written test-first: red until the feature exists.
 */
@Tag("integration")
@Tag("contract")
@DisplayName("IT-36-01 refund record (@cross-30-36, @cross-33-36, @cross-34-36, @cross-35-36, @cross-42-36)")
@TestInstance(TestInstance.Lifecycle.PER_CLASS)
class RefundRecordIT {
    private static final String TOTAL = LOG_TOTAL;
    private static final String SHORT_NOTE = "Customer accepted the smaller amount at the counter.";

    private TimeZone previousZone;
    private DiscountTestApi api;
    private CheckoutApi checkout;
    private NotificationTestApi notifications;
    private DispatchTestApi dispatch;
    private CodCollectionTestApi collections;
    private RefundTestApi refunds;
    private CatalogTestApi.Actor moderator;
    private CatalogTestApi.Actor admin;

    @BeforeAll
    void seed() throws Exception {
        previousZone = TimeZone.getDefault();
        TimeZone.setDefault(TimeZone.getTimeZone("UTC"));
        api = DiscountTestApi.start(3, ControlledNotificationProviders.class);
        checkout = new CheckoutApi(api);
        notifications = new NotificationTestApi(checkout);
        var review = new ManualReviewTestApi(checkout);
        dispatch = new DispatchTestApi(review);
        var outcomes = new DeliveryOutcomeTestApi(dispatch);
        collections = new CodCollectionTestApi(outcomes);
        refunds = new RefundTestApi(collections, outcomes);
        moderator = api.actor("MODERATOR");
        admin = checkout.admin();
    }

    @AfterAll
    void close() throws Exception {
        try {
            if (api != null) api.close();
        } finally {
            TimeZone.setDefault(previousZone);
        }
    }

    @BeforeEach
    void resetProviders() { ControlledNotificationProviders.reset(); }

    @AfterEach
    void drain() throws Exception { notifications.drain(); }

    // IT-36-01a: the accepted record (C1, C3)
    @Test
    void recordingTheApprovedRefundCompletesItAndWritesTheEvidence() throws Exception {
        var d1 = dispatch.deliveryPerson();
        var k = notifications.customer(true).actor();
        var order = refunds.approvedRequest(k, moderator, d1, TOTAL, "200.00");
        String id = order.id();
        var money = refunds.collectedMoney(id);
        long version = refunds.version(id);
        var approval = RefundTestApi.refunds(refunds.staffDetail(moderator, id)).getFirst();
        var requestRow = refunds.refundRows(id).getFirst();
        String reference = syntheticRefundReference();

        withinDhakaDay(today -> {
            var response = refunds.recordRefund(moderator, id, recordBody(version, "200.00", today.toString(),
                    reference, null));
            assertThat(response.statusCode()).isEqualTo(200);
            assertThat(response.headers().allValues("Cache-Control")).containsExactly("no-store");
            assertThat(response.headers().firstValue("X-Request-ID")).isPresent();
            var shown = RefundTestApi.staffDetail(response);
            assertThat(shown).containsEntry("version", (int) version + 1);
            assertThat(figures(shown)).containsExactly("200.00", "0.00", "840.00", null, false);
            var entry = RefundTestApi.refunds(shown).getFirst();
            assertThat(entry).containsEntry("state", COMPLETED);
            for (String key : List.of("id", "source", "requestedAmount", "customerReason", "requestedAt",
                    "approvedAmount", "decisionReason", "decidedBy", "decidedAt")) {
                assertThat(entry.get(key)).as("the approval's %s is kept", key).isEqualTo(approval.get(key));
            }
            var record = object(entry.get("refund"));
            assertThat(record).containsEntry("amount", "200.00").containsEntry("refundedOn", today.toString())
                    .containsEntry("reference", reference).containsEntry("note", null)
                    .containsEntry("recordedBy", moderator.username());
            Instant recordedAt = Instant.parse((String) record.get("recordedAt"));

            assertThat(refunds.refundRecords(id)).singleElement().satisfies(row -> {
                assertThat(row.amount()).isEqualTo("200.00");
                assertThat(row.refundedOn()).isEqualTo(today);
                assertThat(row.reference()).isEqualTo(reference);
                assertThat(row.note()).isNull();
                assertThat(row.recordedBy()).isEqualTo(moderator.username());
                assertThat(row.recordedAt()).isEqualTo(recordedAt);
                assertThat(row.orderVersion()).isEqualTo(version + 1);
                assertThat(row.hasRequestId()).isTrue();
                assertThat(row.refundRequestId()).isEqualTo(requestRow.id());
            });
        });
        assertThat(refunds.version(id)).isEqualTo(version + 1);
        assertThat(refunds.refundRows(id)).singleElement().usingRecursiveComparison().ignoringFields("state")
                .isEqualTo(requestRow);
        assertThat(refunds.refundRows(id).getFirst().state()).isEqualTo(COMPLETED);
        assertThat(refunds.outboxRefundEvents(id)).containsExactly(
                new RefundTestApi.RefundEvent("REFUND_REQUESTED", requestRow.id()),
                new RefundTestApi.RefundEvent("REFUND_APPROVED", requestRow.id()),
                new RefundTestApi.RefundEvent("REFUND_COMPLETED", requestRow.id()));
        assertThat(refunds.collectedMoney(id)).as("collection, status and history unchanged").isEqualTo(money);
        assertThat(refunds.completedSum(id)).isEqualByComparingTo("200.00");
        assertThat(refunds.openRequests(id)).as("completion frees the Order").isZero();

        // Variant: an Admin records an approval the Moderator made.
        var other = refunds.approvedRequest(k, moderator, d1, TOTAL, "200.00");
        var shown = refunds.recordedRefund(admin, other.id(), "200.00", null);
        var entry = RefundTestApi.refunds(shown).getFirst();
        assertThat(entry).containsEntry("decidedBy", moderator.username());
        assertThat(object(entry.get("refund"))).containsEntry("recordedBy", admin.username());
    }

    // IT-36-01b: what the customer and the guest see (C2)
    @Test
    void theCustomerAndTheGuestSeeTheRefundAndNothingOfTheEvidence() throws Exception {
        var d1 = dispatch.deliveryPerson();
        var k = notifications.customer(true).actor();
        var account = refunds.approvedRequest(k, moderator, d1, TOTAL, "200.00");
        var guest = refunds.approvedRequest(null, moderator, d1, TOTAL, "200.00");

        expectCustomer(customerPayment(refunds.account(k, account.id())), TOTAL, "0.00", false, APPROVED, "200.00",
                REASON, null, null, null);
        expectCustomer(customerPayment(refunds.tracked(guest.cookie())), TOTAL, "0.00", false, APPROVED, "200.00",
                REASON, null, null, null);

        String reference = syntheticRefundReference();
        var recordedAt = new ArrayList<String>();
        withinDhakaDay(today -> {
            for (var order : List.of(account, guest)) {
                var shown = refunds.recordedRefund(moderator, order.id(), "200.00", today, reference, SHORT_NOTE);
                recordedAt.add((String) object(RefundTestApi.refunds(shown).getFirst().get("refund")).get("recordedAt"));
            }
            var accountResponse = checkout.detail(k, account.id());
            expectCustomer(customerPayment(accountBody(accountResponse)), TOTAL, "200.00", true, REFUNDED, "200.00",
                    REASON, null, null, today.toString());
            var guestResponse = checkout.trackedOrder(guest.cookie());
            expectCustomer(customerPayment(trackedBody(guestResponse)), TOTAL, "200.00", true, REFUNDED, "200.00",
                    REASON, null, null, today.toString());
            var secrets = List.of(reference, SHORT_NOTE, moderator.username(), recordedAt.get(0), recordedAt.get(1));
            assertOmits(accountResponse, secrets);
            assertOmits(guestResponse, secrets);
        });
    }

    // IT-36-01c: a short record needs its note (C4, Q1)
    @Test
    void aShortRecordClosesTheRestAndNeedsANote() throws Exception {
        var d1 = dispatch.deliveryPerson();
        var k = notifications.customer(false).actor();
        var order = refunds.approvedRequest(k, moderator, d1, TOTAL, "300.00");
        String id = order.id();
        var before = refunds.written(id);
        long version = refunds.version(id);
        String reference = syntheticRefundReference();
        LocalDate day = dhakaToday();
        String today = day.toString();

        var refused = refunds.recordRefund(moderator, id, recordBody(version, "250.00", today, reference, null));
        assertError(refused, 400, "INVALID_REQUEST");
        assertOmits(refused, List.of(reference));
        assertThat(refunds.written(id)).as("no note below the approval: nothing written").isEqualTo(before);
        assertThat(refunds.version(id)).isEqualTo(version);

        var shown = refunds.recordedRefund(moderator, id, "250.00", day, reference, SHORT_NOTE);
        var entry = RefundTestApi.refunds(shown).getFirst();
        assertThat(entry).containsEntry("state", COMPLETED).containsEntry("approvedAmount", "300.00");
        assertThat(object(entry.get("refund"))).containsEntry("amount", "250.00").containsEntry("note", SHORT_NOTE);
        assertThat(figures(shown)).containsExactly("250.00", "0.00", "790.00", null, false);
        assertThat(refunds.refundRecords(id)).singleElement().satisfies(row -> {
            assertThat(row.amount()).isEqualTo("250.00");
            assertThat(row.note()).isEqualTo(SHORT_NOTE);
        });
        expectCustomer(customerPayment(refunds.account(k, id)), TOTAL, "250.00", true, REFUNDED, "250.00", REASON,
                null, null, today);
        assertThat(refunds.openRequests(id)).isZero();

        long fresh = refunds.version(id);
        var again = refunds.written(id);
        assertError(refunds.recordRefund(moderator, id, recordBody(fresh, "50.00", today, reference, SHORT_NOTE)), 409,
                "STALE_UPDATE");
        assertThat(refunds.written(id)).isEqualTo(again);
    }

    // IT-36-01d: the amount (C9)
    @Test
    void theAmountIsBoundedByTheApprovalAndAtLeastOneCent() throws Exception {
        var d1 = dispatch.deliveryPerson();
        var k = notifications.customer(false).actor();
        String id = refunds.approvedRequest(k, moderator, d1, TOTAL, "200.00").id();
        var before = refunds.written(id);
        long version = refunds.version(id);
        String today = dhakaToday().toString();
        for (String amount : List.of("0.00", "0.001", "-1", "200.01", "1e3")) {
            var refused = refunds.recordRefund(moderator, id,
                    recordBody(version, amount, today, syntheticRefundReference(), SHORT_NOTE));
            assertError(refused, 400, "INVALID_REQUEST");
            assertOmits(refused, List.of(SHORT_NOTE));
            assertThat(refunds.written(id)).as("amount %s: nothing written", amount).isEqualTo(before);
        }
        var shown = refunds.recordedRefund(moderator, id, "200.00", null);
        assertThat(object(RefundTestApi.refunds(shown).getFirst().get("refund"))).containsEntry("amount", "200.00");

        // One cent with a note: the rest of the approval closes.
        String cent = refunds.approvedRequest(k, moderator, d1, TOTAL, "200.00").id();
        var closed = refunds.recordedRefund(moderator, cent, "0.01", SHORT_NOTE);
        assertThat(RefundTestApi.refunds(closed).getFirst()).containsEntry("state", COMPLETED)
                .containsEntry("approvedAmount", "200.00");
        assertThat(figures(closed)).containsExactly("0.01", "0.00", "1039.99", null, false);
        assertThat(refunds.openRequests(cent)).isZero();
    }

    // IT-36-01e: the money date (C10, D7)
    @Test
    void theMoneyDateIsBetweenTheCollectionDayAndToday() throws Exception {
        var d1 = dispatch.deliveryPerson();
        var k = notifications.customer(false).actor();

        // The collection's Dhaka date is accepted and the day before refused.
        String early = refunds.approvedRequest(k, moderator, d1, TOTAL, "200.00").id();
        refunds.moveCollectionBack(early, 3);
        LocalDate collected = refunds.collectionDhakaDate(early);
        assertThat(collected).isBefore(dhakaToday().minusDays(1));
        assertDate(early, collected.minusDays(1), 400);
        assertDate(early, collected, 200);

        // Today is accepted and tomorrow refused (the midnight guard reads the day around the commands).
        String late = refunds.approvedRequest(k, moderator, d1, TOTAL, "200.00").id();
        withinDhakaDay(today -> {
            assertDate(late, today.plusDays(1), 400);
            assertDate(late, today, 200);
        });

        // The lower bound is the Dhaka date: 18:30Z is already the next day in Dhaka.
        String edge = refunds.approvedRequest(k, moderator, d1, TOTAL, "200.00").id();
        refunds.moveCollectionBack(edge, 3);
        LocalDate day = dhakaToday().minusDays(3);
        assertThat(api.database().update("UPDATE cod_collections SET collected_at = ?::timestamptz, "
                + "recorded_at = ?::timestamptz WHERE order_id = ?::uuid", day + "T18:30:00Z", day + "T18:31:00Z", edge))
                .isOne();
        assertThat(refunds.collectionDhakaDate(edge)).isEqualTo(day.plusDays(1));
        assertDate(edge, day, 400);
        assertDate(edge, day.plusDays(1), 200);

        // Shapes that are not a calendar date in YYYY-MM-DD.
        String shapes = refunds.approvedRequest(k, moderator, d1, TOTAL, "200.00").id();
        var before = refunds.written(shapes);
        long version = refunds.version(shapes);
        String reference = syntheticRefundReference();
        for (Object value : new Object[]{"2026-02-30", "2026-12-14T00:00", " 2026-12-14", "2026-12-14 ", "14-12-2026",
                "2026/12/14", 20261214, true}) {
            var refused = refunds.recordRefund(moderator, shapes, recordBody(version, "200.00", value, reference, null));
            assertError(refused, 400, "INVALID_REQUEST");
            assertThat(refunds.written(shapes)).as("date %s: nothing written", value).isEqualTo(before);
        }
        assertError(refunds.recordRefund(moderator, shapes,
                without(recordBody(version, "200.00", "x", reference, null), "refundedOn")), 400, "INVALID_REQUEST");
        assertThat(refunds.written(shapes)).isEqualTo(before);
        refunds.recordedRefund(moderator, shapes, "200.00", null);
    }

    // IT-36-01f: reference and note (C11, Q2)
    @Test
    void theEvidenceIsValidatedAndStoredStrippedAndLiteral() throws Exception {
        var d1 = dispatch.deliveryPerson();
        var k = notifications.customer(false).actor();
        String id = refunds.approvedRequest(k, moderator, d1, TOTAL, "200.00").id();
        var before = refunds.written(id);
        long version = refunds.version(id);
        String today = dhakaToday().toString();
        String ok = syntheticRefundReference();
        var valid = recordBody(version, "200.00", today, ok, null);

        var references = new ArrayList<Object>(List.of("", "   ", "r".repeat(101), "line\nbreak", "line\rbreak",
                "tab\tseparated", "nul\u0000char", 7));
        for (Object reference : references) {
            assertError(refunds.recordRefund(moderator, id, with(valid, "reference", reference)), 400,
                    "INVALID_REQUEST");
        }
        // A lone surrogate survives only as a JSON escape; a Java string would reach the server as "a?b".
        assertError(refunds.raw(moderator, recordPath(id), "application/json", rawBody(version, "\"ref\\uD800x\"",
                "null")), 400, "INVALID_REQUEST");
        assertError(refunds.recordRefund(moderator, id, without(valid, "reference")), 400, "INVALID_REQUEST");
        for (Object note : new Object[]{"n".repeat(501), "   ", "line\rbreak", "nul\u0000char", 7}) {
            assertError(refunds.recordRefund(moderator, id, with(valid, "note", note)), 400, "INVALID_REQUEST");
        }
        assertError(refunds.raw(moderator, recordPath(id), "application/json", rawBody(version, "\"" + ok + "\"",
                "\"note\\uD800x\"")), 400, "INVALID_REQUEST");
        assertError(refunds.recordRefund(moderator, id, without(valid, "note")), 400, "INVALID_REQUEST");
        assertThat(refunds.written(id)).as("every refusal wrote nothing").isEqualTo(before);
        refunds.recordedRefund(moderator, id, "200.00", null);                              // note null: accepted

        // 100 units after strip; stored stripped.
        String hundred = "r".repeat(100);
        String stripped = refunds.approvedRequest(k, moderator, d1, TOTAL, "200.00").id();
        refunds.recordedRefund(moderator, stripped, "200.00", dhakaToday(), "  " + hundred + "  ", null);
        assertThat(refunds.refundRecords(stripped).getFirst().reference()).isEqualTo(hundred);

        // Markup is stored and returned literally.
        String markup = "<b>ref</b> & \"q\" " + UUID.randomUUID().toString().substring(0, 6);
        String noteMarkup = "<i>Seal</i> & \"intact\"";
        String literal = refunds.approvedRequest(k, moderator, d1, TOTAL, "200.00").id();
        var shown = refunds.recordedRefund(moderator, literal, "150.00", dhakaToday(), markup, noteMarkup);
        assertThat(object(RefundTestApi.refunds(shown).getFirst().get("refund"))).containsEntry("reference", markup)
                .containsEntry("note", noteMarkup);
        assertThat(refunds.refundRecords(literal).getFirst().reference()).isEqualTo(markup);
        assertThat(refunds.refundRecords(literal).getFirst().note()).isEqualTo(noteMarkup);

        // A note of 500 units and one with a line feed (full approved amount, so the note is optional).
        String longNote = refunds.approvedRequest(k, moderator, d1, TOTAL, "200.00").id();
        refunds.recordedRefund(moderator, longNote, "200.00", dhakaToday(), syntheticRefundReference(), "n".repeat(500));
        assertThat(refunds.refundRecords(longNote).getFirst().note()).hasSize(500);
        String multiline = refunds.approvedRequest(k, moderator, d1, TOTAL, "200.00").id();
        refunds.recordedRefund(moderator, multiline, "200.00", dhakaToday(), syntheticRefundReference(),
                "first line\nsecond line");
        assertThat(refunds.refundRecords(multiline).getFirst().note()).isEqualTo("first line\nsecond line");
    }

    // IT-36-01g: no APPROVED request (C12)
    @Test
    void withoutAnApprovedRequestTheRecordIsStale() throws Exception {
        var d1 = dispatch.deliveryPerson();
        var k = notifications.customer(false).actor();
        var none = refunds.collected(k, moderator, d1).id();
        var pending = refunds.pendingRequest(k, moderator, d1).id();
        var rejected = refunds.pendingRequest(k, moderator, d1).id();
        refunds.rejected(moderator, rejected, REJECTION);
        var completed = refunds.approvedRequest(k, moderator, d1, TOTAL, "200.00").id();
        refunds.recordedRefund(moderator, completed, "200.00", null);
        var withdrawn = collections.deliveredOrder(DispatchTestApi.Kind.PLAIN, k, moderator, d1).id();
        refunds.record(moderator, withdrawn, collections.payable(withdrawn).add(new BigDecimal("4.00")), NOTE);
        refunds.voided(moderator, withdrawn);
        assertThat(refunds.refundRows(withdrawn).getFirst().state()).isEqualTo(RefundTestApi.WITHDRAWN);

        for (String id : List.of(none, pending, rejected, completed, withdrawn)) {
            var before = refunds.written(id);
            long version = refunds.version(id);
            assertError(refunds.recordRefund(moderator, id, recordBody(version, "1.00", dhakaToday().toString(),
                    syntheticRefundReference(), SHORT_NOTE)), 409, "STALE_UPDATE");
            assertThat(refunds.written(id)).as("nothing written").isEqualTo(before);
            assertThat(refunds.version(id)).isEqualTo(version);
        }
        var control = refunds.approvedRequest(k, moderator, d1, TOTAL, "200.00").id();
        refunds.recordedRefund(moderator, control, "200.00", null);                          // positive control
    }

    // IT-36-01h: the money date is not the entry time (C15)
    @Test
    void theMoneyDateIsKeptApartFromTheEntryTime() throws Exception {
        var d1 = dispatch.deliveryPerson();
        var k = notifications.customer(false).actor();
        var order = refunds.approvedRequest(k, moderator, d1, TOTAL, "200.00");
        String id = order.id();
        refunds.moveCollectionBack(id, 3);
        withinDhakaDay(today -> {
            LocalDate moneyDate = today.minusDays(2);
            var shown = refunds.recordedRefund(moderator, id, "200.00", moneyDate, syntheticRefundReference(), null);
            var record = object(RefundTestApi.refunds(shown).getFirst().get("refund"));
            assertThat(record).containsEntry("refundedOn", moneyDate.toString());
            Instant recordedAt = Instant.parse((String) record.get("recordedAt"));
            assertThat(RefundTestApi.dhakaDate(recordedAt)).as("entered today").isEqualTo(today);
            assertThat(refunds.refundRecords(id).getFirst().refundedOn()).isEqualTo(moneyDate);
            assertThat(refunds.refundRecords(id).getFirst().recordedAt()).isEqualTo(recordedAt);
            expectCustomer(customerPayment(refunds.account(k, id)), TOTAL, "200.00", true, REFUNDED, "200.00", REASON,
                    null, null, moneyDate.toString());
        });
    }

    // IT-36-01i: the second cycle and a full refund (C5, C17)
    @Test
    void refundingEverythingLeavesNothingToAskFor() throws Exception {
        var d1 = dispatch.deliveryPerson();
        var k = notifications.customer(false).actor();
        var order = refunds.approvedRequest(k, moderator, d1, TOTAL, "200.00");
        String id = order.id();
        refunds.recordedRefund(moderator, id, "200.00", null);

        accountBody(refunds.submit(k, id, REASON));
        assertThat(refunds.refundRows(id).getLast().requestedAmount()).isEqualTo("840.00");
        refunds.approved(moderator, id, "300.00");
        refunds.recordedRefund(moderator, id, "250.00", SHORT_NOTE);
        assertThat(refunds.completedSum(id)).isEqualByComparingTo("450.00");

        accountBody(refunds.submit(k, id, REASON));
        assertThat(refunds.refundRows(id).getLast().requestedAmount()).isEqualTo("590.00");
        refunds.approved(moderator, id, "590.00");
        var shown = refunds.recordedRefund(moderator, id, "590.00", null);
        assertThat(figures(shown)).containsExactly("1040.00", "0.00", "0.00", null, false);
        assertThat(refunds.completedSum(id)).isEqualByComparingTo(TOTAL);
        assertThat(refunds.refundRecords(id)).hasSize(3);
        expectCustomer(customerPayment(refunds.account(k, id)), TOTAL, "1040.00", false, REFUNDED, "590.00", REASON,
                null, null, refunds.refundRecords(id).getLast().refundedOn().toString());

        var before = refunds.written(id);
        assertError(refunds.submit(k, id, REASON), 409, "STALE_UPDATE");
        assertThat(refunds.written(id)).as("a crafted submit after a full refund writes nothing").isEqualTo(before);
    }

    // IT-36-01j: the Refunds to send queue (C20, A3, D17)
    @Test
    void theRefundsToSendQueueListsUnrecordedApprovalsOldestFirst() throws Exception {
        var d1 = dispatch.deliveryPerson();
        var k = notifications.customer(false).actor();
        var first = refunds.approvedRequest(k, moderator, d1, TOTAL, "200.00");
        var second = refunds.approvedRequest(null, moderator, d1, TOTAL, "100.00");
        var pending = refunds.pendingRequest(k, moderator, d1);
        var done = refunds.approvedRequest(k, moderator, d1, TOTAL, "50.00");
        refunds.recordedRefund(moderator, done.id(), "50.00", null);
        var rejected = refunds.pendingRequest(k, moderator, d1);
        refunds.rejected(moderator, rejected.id(), REJECTION);

        int[] one = refunds.findToSend(moderator, first.id());
        int[] two = refunds.findToSend(moderator, second.id());
        assertThat(one).as("first approval listed").isNotNull();
        assertThat(two).as("second approval listed").isNotNull();
        assertThat(one[0] < two[0] || (one[0] == two[0] && one[1] < two[1])).as("oldest approval first").isTrue();
        for (var other : List.of(pending.id(), done.id(), rejected.id())) {
            assertThat(refunds.findToSend(moderator, other)).as("not an unrecorded approval").isNull();
        }
        StaffOrderIT.queue(refunds.sendTab(moderator, 0));
        StaffOrderIT.queue(refunds.sendTab(admin, 0));

        refunds.recordedRefund(moderator, first.id(), "200.00", null);
        assertThat(refunds.findToSend(moderator, first.id())).as("leaves once recorded").isNull();
        assertThat(refunds.findToSend(moderator, second.id())).isNotNull();

        for (String query : List.of("?refund=APPROVED&status=DELIVERED", "?refund=APPROVED&review=PENDING",
                "?refund=APPROVED&collection=DUE", "?refund=APPROVED&messages=FAILED", "?refund=COMPLETED",
                "?refund=")) {
            assertError(checkout.staffQueue(moderator, query), 400, "INVALID_REQUEST");
        }
    }

    // IT-36-01k: the check order (A6)
    @Test
    void theChecksRunInContractOrder() throws Exception {
        var d1 = dispatch.deliveryPerson();
        var k = notifications.customer(false).actor();
        String id = refunds.approvedRequest(k, moderator, d1, TOTAL, "200.00").id();
        var before = refunds.written(id);
        long version = refunds.version(id);
        String today = dhakaToday().toString();
        String reference = syntheticRefundReference();
        var valid = recordBody(version, "200.00", today, reference, null);

        assertError(refunds.recordRefund(moderator, "not-a-uuid", Map.of("junk", 1)), 404, "NOT_FOUND");
        assertError(refunds.recordRefund(moderator, UUID.randomUUID(), valid), 404, "NOT_FOUND");
        assertError(refunds.recordRefund(moderator, id, with(valid, "state", "COMPLETED")), 400, "INVALID_REQUEST");
        assertError(refunds.recordRefund(moderator, id, with(with(valid, "version", version - 1), "state", "x")), 400,
                "INVALID_REQUEST");                                                   // the body is checked before the lock
        assertError(refunds.raw(moderator, recordPath(id), "text/plain", "{}"), 415, "INVALID_REQUEST");
        assertError(refunds.recordRefund(moderator, id, recordBody(version - 1, "200.01", today, reference, null)), 409,
                "STALE_UPDATE");
        assertError(refunds.recordRefund(moderator, id, recordBody(version - 1, "200.00",
                dhakaToday().plusDays(1).toString(), reference, null)), 409, "STALE_UPDATE");
        assertThat(refunds.written(id)).as("every refusal wrote nothing").isEqualTo(before);
        refunds.recordedRefund(moderator, id, "200.00", null);                              // positive control
    }

    // IT-36-01l: a Refund of excess cash (C1, C2, D5)
    @Test
    void anExcessApprovalIsRecordableOnlyInFull() throws Exception {
        var d1 = dispatch.deliveryPerson();
        var k = notifications.customer(false).actor();
        var order = refunds.deliveredOfTotal(TOTAL, k, moderator, d1);
        String id = order.id();
        BigDecimal sent = collections.payable(id).add(new BigDecimal("60.00"));
        refunds.record(moderator, id, sent, NOTE);
        assertThat(refunds.refundRows(id)).singleElement().satisfies(row -> assertThat(row.source()).isEqualTo(EXCESS));
        var approved = refunds.approved(moderator, id, "60.00");
        assertThat(figures(approved).get(3)).as("the record floor while approved").isEqualTo("60.00");

        var before = refunds.written(id);
        assertError(refunds.recordRefund(moderator, id, recordBody(refunds.version(id), "59.99",
                dhakaToday().toString(), syntheticRefundReference(), SHORT_NOTE)), 400, "INVALID_REQUEST");
        assertThat(refunds.written(id)).isEqualTo(before);
        var shown = refunds.recordedRefund(moderator, id, "60.00", null);
        var entry = RefundTestApi.refunds(shown).getFirst();
        assertThat(entry).containsEntry("state", COMPLETED).containsEntry("source", EXCESS);
        assertThat(figures(shown)).containsExactly("60.00", "0.00", "1040.00", null, false);
        expectCustomer(customerPayment(refunds.account(k, id)), money(sent), "60.00", true, REFUNDED, "60.00", null,
                null, null, refunds.refundRecords(id).getLast().refundedOn().toString());

        // A later request of the customer has no floor: the excess is returned.
        accountBody(refunds.submit(k, id, REASON));
        assertThat(figures(refunds.staffDetail(moderator, id)).get(3)).isEqualTo("0.01");
        assertThat(refunds.refundRows(id).getLast().requestedAmount()).isEqualTo("1040.00");

        // The guest sees the same.
        var guest = refunds.deliveredOfTotal(TOTAL, null, moderator, d1);
        BigDecimal guestSent = collections.payable(guest.id()).add(new BigDecimal("60.00"));
        refunds.record(moderator, guest.id(), guestSent, NOTE);
        refunds.approved(moderator, guest.id(), "60.00");
        refunds.recordedRefund(moderator, guest.id(), "60.00", null);
        expectCustomer(customerPayment(refunds.tracked(refunds.guestCookie(guest))), money(guestSent), "60.00", true,
                REFUNDED, "60.00", null, null, null,
                refunds.refundRecords(guest.id()).getLast().refundedOn().toString());
    }

    // IT-36-01m: the floor is capped at the approval (D5, f10 shape)
    @Test
    void anApprovalBelowTheExcessIsRecordableInFullOnly() throws Exception {
        var d1 = dispatch.deliveryPerson();
        var k = notifications.customer(false).actor();
        var order = refunds.deliveredOfTotal(TOTAL, k, moderator, d1);
        String id = order.id();
        refunds.record(moderator, id, collections.payable(id).add(new BigDecimal("4.00")), NOTE);
        refunds.rejected(moderator, id, REJECTION);
        accountBody(refunds.submit(k, id, REASON));
        var approved = refunds.approved(moderator, id, "1.00");
        assertThat(figures(approved).get(3)).as("min(unreturned excess, approval)").isEqualTo("1.00");

        var before = refunds.written(id);
        assertError(refunds.recordRefund(moderator, id, recordBody(refunds.version(id), "0.99",
                dhakaToday().toString(), syntheticRefundReference(), SHORT_NOTE)), 400, "INVALID_REQUEST");
        assertThat(refunds.written(id)).isEqualTo(before);
        var shown = refunds.recordedRefund(moderator, id, "1.00", null);
        var entry = RefundTestApi.refunds(shown).getFirst();
        assertThat(entry).containsEntry("state", COMPLETED).containsEntry("approvedAmount", "1.00");
        assertThat(object(entry.get("refund"))).containsEntry("amount", "1.00").containsEntry("note", null);
        assertThat(figures(shown).get(3)).isNull();
    }

    /** One record dated {@code date} on its own approved Order: the answer's status, the Order untouched on 400. */
    private void assertDate(String id, LocalDate date, int status) throws Exception {
        var before = refunds.written(id);
        long version = refunds.version(id);
        var response = refunds.recordRefund(moderator, id, recordBody(version, "200.00", date.toString(),
                syntheticRefundReference(), null));
        if (status == 200) {
            assertThat(RefundTestApi.staffDetail(response)).containsEntry("version", (int) version + 1);
            assertThat(refunds.refundRecords(id).getFirst().refundedOn()).isEqualTo(date);
        } else {
            assertError(response, status, "INVALID_REQUEST");
            assertThat(refunds.written(id)).as("date %s: nothing written", date).isEqualTo(before);
        }
    }

    /** A record body sent as raw JSON, so that a lone surrogate reaches the server as an escape. */
    private String rawBody(long version, String referenceJson, String noteJson) {
        return "{\"version\":" + version + ",\"amount\":\"200.00\",\"refundedOn\":\"" + dhakaToday()
                + "\",\"reference\":" + referenceJson + ",\"note\":" + noteJson + "}";
    }
}
