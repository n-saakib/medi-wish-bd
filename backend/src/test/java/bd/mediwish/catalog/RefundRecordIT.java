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
import java.time.Instant;
import java.time.LocalDate;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.TimeZone;
import java.util.UUID;

import static bd.mediwish.catalog.CodCollectionTestApi.NOTE;
import static bd.mediwish.catalog.DiscountTestApi.object;
import static bd.mediwish.catalog.RefundTestApi.APPROVED;
import static bd.mediwish.catalog.RefundTestApi.COMPLETED;
import static bd.mediwish.catalog.RefundTestApi.LOG_EXCESS;
import static bd.mediwish.catalog.RefundTestApi.LOG_TOTAL;
import static bd.mediwish.catalog.RefundTestApi.REASON;
import static bd.mediwish.catalog.RefundTestApi.REFUNDED;
import static bd.mediwish.catalog.RefundTestApi.REJECTION;
import static bd.mediwish.catalog.RefundTestApi.accountBody;
import static bd.mediwish.catalog.RefundTestApi.customerPayment;
import static bd.mediwish.catalog.RefundTestApi.dhakaToday;
import static bd.mediwish.catalog.RefundTestApi.expectCustomer;
import static bd.mediwish.catalog.RefundTestApi.figures;
import static bd.mediwish.catalog.RefundTestApi.logSecret;
import static bd.mediwish.catalog.RefundTestApi.money;
import static bd.mediwish.catalog.RefundTestApi.recordBody;
import static bd.mediwish.catalog.RefundTestApi.recordPath;
import static bd.mediwish.catalog.RefundTestApi.submitBody;
import static bd.mediwish.catalog.RefundTestApi.syntheticRefundReference;
import static bd.mediwish.catalog.RefundTestApi.trackedBody;
import static bd.mediwish.catalog.RefundTestApi.with;
import static bd.mediwish.catalog.RefundTestApi.withinDhakaDay;
import static bd.mediwish.catalog.RefundTestApi.without;
import static bd.mediwish.testsupport.ApiAssertions.assertError;
import static bd.mediwish.testsupport.ApiAssertions.assertOmits;
import static bd.mediwish.testsupport.ApiAssertions.json;
import static org.assertj.core.api.Assertions.assertThat;

/**
 * Ticket 36 (AC1 to AC6, U1; implementation plan A2, A4 to A6, D1 to D12, C1 to C5, C9 to C25, Q1 to Q4) on real
 * PostgreSQL: the manual Refund record on the fixture collected 1,040.00. One Refund per approval: recording completes
 * the request and closes the unrecorded rest. Covers the accepted record and its evidence (also after both staff lost
 * their role), the customer account and guest views, the short record with its required note, amount, date, evidence and
 * note validation, no approved request, the Refunds to send queue, the check order, the own-Order refusal and the one log
 * check of the refund commands. Every refusal writes nothing and is paired with an accepted command. The repeated
 * record and refunding the whole collection in several cycles are in {@link RefundRecordRegressionIT}, the record floor
 * at an excess in {@link RefundExcessIT}, the denied-path matrix in {@link RouteAccessIT}. The JVM zone is pinned to UTC so a default-zone date bug cannot hide behind this machine's
 * Asia/Dhaka zone.
 */
@Tag("integration")
@DisplayName("IT-36-01 refund record (@cross-03-36, @cross-08-36, @cross-30-36, @cross-33-36, @cross-34-36, "
        + "@cross-35-36, @cross-42-36, @cross-45-35)")
@ExtendWith(OutputCaptureExtension.class)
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

    // IT-36-01a, IT-36-02a, IT-36-03a: an approval alone is no Refund; its record completes it (C1, C3, C6)
    @Test
    @Tag("contract")
    @Tag("regression")
    void recordingTheApprovedRefundCompletesItAndWritesTheEvidence() throws Exception {
        var d1 = dispatch.deliveryPerson();
        var k = notifications.customer(false).actor();
        var order = refunds.approvedRequest(k, moderator, d1, TOTAL, "200.00");
        String id = order.id();
        var money = refunds.collectedMoney(id);
        long version = refunds.version(id);
        var approvedDetail = refunds.staffDetail(moderator, id);
        var approval = RefundTestApi.refunds(approvedDetail).getFirst();
        var requestRow = refunds.refundRows(id).getFirst();
        String reference = syntheticRefundReference();

        assertThat(figures(approvedDetail)).as("approval alone").containsExactly("0.00", "200.00", "840.00", "0.01",
                false);
        assertThat(approval).as("approval alone").containsEntry("state", APPROVED).containsEntry("refund", null);
        expectCustomer(customerPayment(refunds.account(k, id)), TOTAL, "0.00", false, APPROVED, "200.00", REASON,
                null, null, null);
        assertThat(refunds.completedSum(id)).as("approval alone").isEqualByComparingTo("0");
        assertThat(refunds.refundRecords(id)).as("approval alone").isEmpty();
        assertThat(refunds.events(id, "REFUND_COMPLETED")).as("approval alone").isZero();

        withinDhakaDay(today -> {
            var body = recordBody(version, "200.00", today.toString(), reference, null);
            var response = refunds.recordRefund(moderator, id, body);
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

            var rows = refunds.refundRecords(id);
            assertThat(rows).singleElement().satisfies(row -> {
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
        assertThat(refunds.version(id)).as("one bump").isEqualTo(version + 1);
        assertThat(refunds.events(id, "REFUND_COMPLETED")).as("one notice").isOne();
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

        anApprovalStaysPayableAndNamedAfterBothStaffLoseTheirRole(k, d1);
    }

    /** The approver, then the recorder, is made a Customer: the approval is still paid and both stay named. */
    private void anApprovalStaysPayableAndNamedAfterBothStaffLoseTheirRole(CatalogTestApi.Actor k,
                                                                          DispatchTestApi.Person d1) throws Exception {
        var approver = dispatch.person("MODERATOR");
        var recorder = dispatch.person("MODERATOR");
        var pending = refunds.pendingRequest(k, moderator, d1, TOTAL);
        String id = pending.id();
        refunds.approve(pending, approver.session(), "200.00");
        dispatch.changeRole(admin, approver.id(), "CUSTOMER");

        refunds.recordedRefund(recorder.session(), id, "200.00", null);
        var before = refunds.staffDetail(moderator, id);
        dispatch.changeRole(admin, recorder.id(), "CUSTOMER");

        var after = refunds.staffDetail(moderator, id);
        var entry = RefundTestApi.refunds(after).getFirst();
        assertThat(entry).as("the approver stays named").containsEntry("decidedBy", approver.username());
        assertThat(object(entry.get("refund"))).as("the recorder stays named")
                .containsEntry("recordedBy", recorder.username());
        assertThat(figures(after)).as("figures after the recorder lost the role").isEqualTo(figures(before));
        notifications.drain();
        var sent = notifications.delivery(pending.order().tracking(), "REFUND_COMPLETED", "SMS");
        assertThat(List.of(sent.state(), sent.attempts())).as("the notice is sent once").containsExactly("SENT", 1);
    }

    // IT-36-01b, IT-36-04: what the customer and the guest see of a Refund (C2)
    @Test
    @Tag("contract")
    @Tag("security")
    void theCustomerAndTheGuestSeeTheRefundAndNothingOfTheEvidence() throws Exception {
        var d1 = dispatch.deliveryPerson();
        var k = notifications.customer(true).actor();
        var account = refunds.approvedRequest(k, moderator, d1, TOTAL, "200.00");
        var guest = refunds.approvedRequest(null, moderator, d1, TOTAL, "200.00");
        String binding = api.database().single("SELECT guest_binding_hash FROM orders WHERE id = ?::uuid",
                String.class, guest.id());
        String verifier = api.database().single("SELECT guest_password_verifier FROM orders WHERE id = ?::uuid",
                String.class, guest.id());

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
            for (var response : List.of(accountResponse, guestResponse)) {
                // The evidence keys occur nowhere in a customer body; the full list applies to payment only.
                for (String key : List.of("reference", "note", "recordedBy", "recordedAt")) {
                    assertThat(response.body()).as("no \"%s\" key", key).doesNotContain("\"" + key + "\"");
                }
            }
            assertOmits(guestResponse, List.of(binding, verifier, guest.order().guestPassword()));
        });
        assertOmits(checkout.staffDetail(moderator, guest.id()), List.of(binding, verifier,
                guest.order().guestPassword()));

        // The guest's refunded figure is the sum of two Refunds.
        trackedBody(refunds.submitGuest(guest.cookie(), REASON));
        refunds.approved(moderator, guest.id(), "100.00");
        refunds.recordedRefund(moderator, guest.id(), "100.00", null);
        assertThat(customerPayment(refunds.tracked(guest.cookie()))).containsEntry("refunded", "300.00");
    }

    // IT-36-01c, d: the amount lies between one cent and the approval; a short record needs its note (C4, C9, Q1)
    @Test
    @Tag("contract")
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

        for (String[] row : new String[][] {{"0.00", SHORT_NOTE}, {"300.01", SHORT_NOTE}, {"250.00", null},
                {"150.00", null}}) {
            var refused = refunds.recordRefund(moderator, id, recordBody(version, row[0], today, reference, row[1]));
            assertError(refused, 400, "INVALID_REQUEST");
            assertOmits(refused, List.of(reference, SHORT_NOTE));
            assertThat(refunds.written(id)).as("amount %s, note %s: nothing written", row[0], row[1] != null)
                    .isEqualTo(before);
            assertThat(refunds.version(id)).isEqualTo(version);
        }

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

        // One cent with a note: the rest of the approval closes.
        String cent = refunds.approvedRequest(k, moderator, d1, TOTAL, "200.00").id();
        var closed = refunds.recordedRefund(moderator, cent, "0.01", SHORT_NOTE);
        assertThat(RefundTestApi.refunds(closed).getFirst()).containsEntry("state", COMPLETED)
                .containsEntry("approvedAmount", "200.00");
        assertThat(figures(closed)).containsExactly("0.01", "0.00", "1039.99", null, false);
        assertThat(refunds.openRequests(cent)).isZero();
    }

    // IT-36-01e, h: the money date (C10, C15, D7); it is not the entry time
    @Test
    @Tag("contract")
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

        // One shape that is no calendar date; the others are in StaffOrderRequestsTest.
        String shape = refunds.approvedRequest(k, moderator, d1, TOTAL, "200.00").id();
        var before = refunds.written(shape);
        assertError(refunds.recordRefund(moderator, shape, recordBody(refunds.version(shape), "200.00", "2026-02-30",
                syntheticRefundReference(), null)), 400, "INVALID_REQUEST");
        assertThat(refunds.written(shape)).isEqualTo(before);

        // A Refund entered later keeps its real day apart from the entry time, in the row and in both views.
        String later = refunds.approvedRequest(k, moderator, d1, TOTAL, "200.00").id();
        refunds.moveCollectionBack(later, 3);
        withinDhakaDay(today -> {
            LocalDate moneyDate = today.minusDays(2);
            var shown = refunds.recordedRefund(moderator, later, "200.00", moneyDate, syntheticRefundReference(), null);
            var record = object(RefundTestApi.refunds(shown).getFirst().get("refund"));
            assertThat(record).containsEntry("refundedOn", moneyDate.toString());
            Instant recordedAt = Instant.parse((String) record.get("recordedAt"));
            assertThat(RefundTestApi.dhakaDate(recordedAt)).as("entered today").isEqualTo(today);
            assertThat(refunds.refundRecords(later).getFirst().refundedOn()).isEqualTo(moneyDate);
            assertThat(refunds.refundRecords(later).getFirst().recordedAt()).isEqualTo(recordedAt);
            expectCustomer(customerPayment(refunds.account(k, later)), TOTAL, "200.00", true, REFUNDED, "200.00",
                    REASON, null, null, moneyDate.toString());
        });
    }

    // IT-36-01f, IT-36-04: reference and note, and each kind of wrong body (A2, C11, Q2)
    @Test
    @Tag("contract")
    @Tag("security")
    void theEvidenceIsValidatedAndStoredStrippedAndLiteral() throws Exception {
        var d1 = dispatch.deliveryPerson();
        var k = notifications.customer(false).actor();
        String id = refunds.approvedRequest(k, moderator, d1, TOTAL, "200.00").id();
        var before = refunds.written(id);
        long version = refunds.version(id);
        String today = dhakaToday().toString();
        String ok = syntheticRefundReference();
        var valid = recordBody(version, "200.00", today, ok, SHORT_NOTE);

        var bodies = new ArrayList<Object>();
        for (Object reference : new Object[]{"", "   ", "r".repeat(101), "line\nbreak", "line\rbreak",
                "tab\tseparated", "nul\u0000char", 7}) {
            bodies.add(with(valid, "reference", reference));
        }
        for (Object note : new Object[]{"n".repeat(501), "   ", "line\rbreak", "nul\u0000char", 7}) {
            bodies.add(with(valid, "note", note));
        }
        // Missing, additional and wrongly typed fields; the other shapes are in StaffOrderRequestsTest.
        bodies.add(without(valid, "reference"));
        bodies.add(without(valid, "note"));
        bodies.add(with(valid, "state", "COMPLETED"));
        bodies.add(with(valid, "version", "1"));
        // A lone surrogate survives only as a JSON escape; a Java string would reach the server as "a?b".
        bodies.add(rawBody(version, "\"ref\\uD800x\"", "null"));
        bodies.add(rawBody(version, "\"" + ok + "\"", "\"note\\uD800x\""));
        for (int row = 0; row < bodies.size(); row++) {
            var refused = bodies.get(row) instanceof String raw
                    ? refunds.raw(moderator, recordPath(id), "application/json", raw)
                    : refunds.recordRefund(moderator, id, bodies.get(row));
            assertError(refused, 400, "INVALID_REQUEST");
            assertOmits(refused, List.of(ok, SHORT_NOTE));
        }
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
    @Tag("contract")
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

    // IT-36-01j: the Refunds to send queue (C20, A3, D17)
    @Test
    @Tag("contract")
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

    // IT-36-01k, IT-36-04: the check order (A6); a refused record writes nothing, so no notice either
    @Test
    @Tag("contract")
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
        var notFound = List.of(refunds.recordRefund(moderator, UUID.randomUUID(), valid),
                refunds.recordRefund(moderator, "not-a-uuid", valid));
        for (var response : notFound) assertError(response, 404, "NOT_FOUND");
        assertThat(withoutRequestId(notFound.get(1))).as("one 404 body").isEqualTo(withoutRequestId(notFound.get(0)));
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

    // IT-36-04: the own-Order refusal (Q3) with the wrong-role body
    @Test
    @Tag("security")
    void recordingYourOwnOrderIsRefusedWithTheWrongRoleBody() throws Exception {
        var d1 = dispatch.deliveryPerson();
        var k = notifications.customer(false).actor();
        for (var self : List.of(api.actor("MODERATOR"), api.actor("ADMIN"))) {
            var other = "ADMIN".equals(self.role()) ? moderator : admin;
            var pending = refunds.pendingRequest(self, other, d1, TOTAL);
            var order = pending.order();
            refunds.approve(pending, other, "200.00");
            String id = pending.id();
            var wrongRole = refunds.recordRefund(k, id, validBody(id));
            assertError(wrongRole, 403, "ACCESS_DENIED");
            var before = refunds.written(id);
            long version = refunds.version(id);
            assertThat(figures(refunds.staffDetail(self, id)).get(4)).as("ownOrder for the placer").isEqualTo(true);
            for (long sent : new long[]{version, version - 1}) {
                var refused = refunds.recordRefund(self, id, recordBody(sent, "200.00", dhakaToday().toString(),
                        syntheticRefundReference(), null));
                assertError(refused, 403, "ACCESS_DENIED");
                assertThat(withoutRequestId(refused)).isEqualTo(withoutRequestId(wrongRole));
                assertOmits(refused, List.of(id, order.tracking(), self.username()));
            }
            assertThat(refunds.written(id)).as("nothing written").isEqualTo(before);
            refunds.recordedRefund(api.actor("MODERATOR"), id, "200.00", null);          // another Moderator records
        }
    }

    // IT-35-05, IT-36-04, IT-35-04a: the only log check of the refund commands (C24, C26), at log-secret amounts
    @Test
    @Tag("security")
    void logsHoldNoAmountEvidenceDateTrackingNumberContactOrToken(CapturedOutput output) throws Exception {
        var d1 = dispatch.deliveryPerson();
        var customer = notifications.customer(true);
        var k = customer.actor();
        String customerReason = "Synthetic refund reason 7731";
        String staffReason = "Synthetic decision reason 8842";
        String excessNote = "Synthetic excess note 6613";
        String recordNote = "Synthetic short note 5521";
        BigDecimal approved = new BigDecimal("386.17");
        BigDecimal recorded = new BigDecimal("271.35");
        String reference = syntheticRefundReference();

        var account = refunds.deliveredOfTotal(TOTAL, k, moderator, d1);
        BigDecimal payable = collections.payable(account.id());
        refunds.record(moderator, account.id(), null, null);
        var excess = refunds.deliveredOfTotal(TOTAL, null, moderator, d1);
        BigDecimal sent = payable.add(new BigDecimal(LOG_EXCESS));
        refunds.record(moderator, excess.id(), sent, excessNote);
        var guest = refunds.deliveredOfTotal(TOTAL, null, moderator, d1);
        refunds.record(moderator, guest.id(), null, null);
        String cookie = refunds.guestCookie(guest);
        var self = api.actor("MODERATOR");                                    // C32: a self-review on the fixture
        var own = refunds.deliveredOfTotal(TOTAL, self, moderator, d1);
        refunds.record(moderator, own.id(), null, null);
        LocalDate moneyDate = dhakaToday().minusDays(2);
        var secrets = new ArrayList<>(List.of(customerReason, staffReason, excessNote, recordNote,
                CodCollectionTestApi.REASON, reference, moneyDate.toString(), account.tracking(), excess.tracking(),
                guest.tracking(), own.tracking(), own.id(), self.username(), self.token(), logSecret(payable),
                logSecret(sent), logSecret(new BigDecimal(LOG_EXCESS)), logSecret(approved), logSecret(recorded),
                customer.mobile(), customer.email(), customer.password(), k.token(), moderator.token(), admin.token(),
                d1.session().token(), guest.guestPassword(), cookie));

        // Submits, refusals, decisions and a self-review.
        assertError(refunds.submit(k, account.id(), submitBody(customerReason + "\u0007")), 400, "INVALID_REQUEST");
        accountBody(refunds.submit(k, account.id(), customerReason));
        trackedBody(refunds.submitGuest(cookie, customerReason));
        long version = refunds.version(account.id());
        assertError(refunds.approve(d1.session(), account.id(), version, money(approved), staffReason), 403,
                "ACCESS_DENIED");
        assertError(refunds.approve(moderator, account.id(), version - 1, money(approved), staffReason), 409,
                "STALE_UPDATE");
        assertError(refunds.approve(moderator, account.id(), version, money(payable.add(BigDecimal.ONE)), staffReason),
                400, "INVALID_REQUEST");
        refunds.staffDetail(refunds.approve(moderator, account.id(), version, money(approved), staffReason));
        refunds.staffDetail(refunds.reject(admin, guest.id(), refunds.version(guest.id()), staffReason));
        refunds.staffDetail(refunds.approve(moderator, excess.id(), refunds.version(excess.id()), LOG_EXCESS,
                staffReason));
        accountBody(refunds.submit(self, own.id(), customerReason));
        var selfReview = refunds.reject(self, own.id(), refunds.version(own.id()), staffReason);
        assertError(selfReview, 403, "ACCESS_DENIED");
        assertOmits(selfReview, List.of(own.id(), own.tracking(), self.username()));

        // The records, their replay and their refusals; the guest asks again after its rejection.
        trackedBody(refunds.submitGuest(cookie, customerReason));
        refunds.staffDetail(refunds.approve(moderator, guest.id(), refunds.version(guest.id()), money(approved),
                staffReason));
        for (String id : List.of(account.id(), guest.id(), excess.id())) refunds.moveCollectionBack(id, 3);
        version = refunds.version(account.id());
        var body = recordBody(version, money(recorded), moneyDate.toString(), reference, recordNote);
        assertError(refunds.recordRefund(d1.session(), account.id(), body), 403, "ACCESS_DENIED");
        assertError(refunds.recordRefund(moderator, account.id(), with(body, "amount", "386.18")), 400,
                "INVALID_REQUEST");
        assertError(refunds.recordRefund(moderator, account.id(), without(body, "note")), 400, "INVALID_REQUEST");
        assertError(refunds.recordRefund(moderator, account.id(), with(body, "version", version - 1)), 409,
                "STALE_UPDATE");
        assertThat(refunds.recordRefund(moderator, account.id(), body).statusCode()).isEqualTo(200);
        assertError(refunds.recordRefund(moderator, account.id(), body), 409, "STALE_UPDATE");
        refunds.recordedRefund(admin, guest.id(), money(recorded), moneyDate, reference, recordNote);
        refunds.recordedRefund(moderator, excess.id(), LOG_EXCESS, moneyDate, reference, null);

        // A void and a new collection with excess.
        var again = refunds.deliveredOfTotal(TOTAL, k, moderator, d1);
        secrets.add(again.tracking());
        refunds.record(moderator, again.id(), sent, excessNote);
        refunds.voided(moderator, again.id());
        refunds.record(moderator, again.id(), sent, excessNote);
        notifications.drain();

        assertThat(output.getAll()).contains("\"message\":\"HTTP response status=");
        ApiAssertions.assertOmits("captured output", output.getAll(), secrets);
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

    private Map<String, Object> validBody(String orderId) throws Exception {
        return recordBody(refunds.version(orderId), "200.00", dhakaToday().toString(), syntheticRefundReference(), null);
    }

    private static Map<String, Object> withoutRequestId(HttpResponse<String> response) {
        var body = new LinkedHashMap<>(json(response));
        body.remove("requestId");
        return body;
    }

    /** A record body sent as raw JSON, so that a lone surrogate reaches the server as an escape. */
    private String rawBody(long version, String referenceJson, String noteJson) {
        return "{\"version\":" + version + ",\"amount\":\"200.00\",\"refundedOn\":\"" + dhakaToday()
                + "\",\"reference\":" + referenceJson + ",\"note\":" + noteJson + "}";
    }
}
