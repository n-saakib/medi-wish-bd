package bd.mediwish.order;

import org.junit.jupiter.api.Test;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.json.JsonMapper;

import java.math.BigDecimal;
import java.time.Instant;
import java.util.ArrayList;
import java.util.List;
import java.util.Set;
import java.util.UUID;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.function.BooleanSupplier;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

/**
 * Ticket 34 U-B3: derived Order type, review and payment, money and time formats, history order, and the exact JSON
 * key sets of contract 4.2 and 4.3 with no customer identity. Ticket 37 U-B4: review from the recorded decisions for
 * the current contents revision. Ticket 35 U-B4 and 36 U-B4: the refund figures, {@code minApproval} (the excess check
 * asked only when it can matter) and {@code ownOrder} (A7). Ticket 38 U-B7 and 41 U-B5: history entries. Ticket 39
 * U-B7: revisions. Ticket 42 U-B4: the payment figures from the active collection. Ticket 43 U-B5: the cancellation
 * request and its notes. The redacting text forms hold no entered note, reason, amount or username.
 */
class StaffOrderViewsTest {
    private static final JsonMapper JSON = JsonMapper.builder().build();
    private static final UUID ID = UUID.fromString("3f0e3c1a-6b0e-4a51-9c39-2f0b8d1f7a10");
    private static final Instant PLACED = Instant.parse("2026-12-08T04:42:10.123456Z");
    private static final Instant CONFIRMED = Instant.parse("2026-12-08T05:10:02.000001Z");
    private static final Instant DECIDED = Instant.parse("2026-12-08T06:01:00.000001Z");
    private static final StaffOrderViews.Payment UNCOLLECTED = new StaffOrderViews.Payment("COD", "NOT_COLLECTED",
            "67.25", "0.00", "0.00", List.of(), "0.00", "0.00", "0.00", null, false, List.of());
    private static final Set<String> FORBIDDEN = Set.of("customerUserId", "userId", "username", "email",
            "savedAddresses", "guestBindingHash", "guestPasswordVerifier", "placementId", "requestFingerprint",
            "pricedOn", "itemId", "discountId", "discountKind", "discountValue", "mrp", "sellingPrice");

    // Ticket 34 U-B3
    @Test
    void theQueueItemDerivesTypeAndReviewAndFormatsMoneyAndTime() {
        var guest = StaffOrderViews.QueueItem.of(ID, "MW-7K3Q-92XD", PLACED, true, "PLACED", false,
                ReviewState.PENDING, "COD", new BigDecimal("67.25"));
        assertThat(guest).isEqualTo(new StaffOrderViews.QueueItem(ID, "MW-7K3Q-92XD", "2026-12-08T04:42:10.123456Z",
                "GUEST", "PLACED", false, "PENDING", "COD", "67.25"));
        var account = StaffOrderViews.QueueItem.of(ID, "MW-7K3Q-92XD", PLACED, false, "CONFIRMED", false,
                ReviewState.NOT_REQUIRED, "COD", new BigDecimal("100"));
        assertThat(account.orderType()).isEqualTo("ACCOUNT");
        assertThat(account.review()).isEqualTo("NOT_REQUIRED");
        assertThat(account.total()).isEqualTo("100.00");
        assertThatThrownBy(() -> StaffOrderViews.QueueItem.of(ID, "MW-7K3Q-92XD", PLACED, false, "PLACED",
                false, ReviewState.NOT_REQUIRED, "COD", new BigDecimal("1.005"))).isInstanceOf(ArithmeticException.class);
        for (var state : ReviewState.values()) {
            assertThat(StaffOrderViews.QueueItem.of(ID, "MW-7K3Q-92XD", PLACED, false, "CANCELLED", false, state,
                    "COD", BigDecimal.ONE).review()).isEqualTo(state.name());
        }
    }

    // Ticket 34 U-B3, 37 U-B4
    @Test
    void theDetailDerivesReviewFromTheDecisionsForTheCurrentRevision() {
        var approved1 = StaffOrderViews.ReviewEntry.of("APPROVED", 1, CONFIRMED, "moderator.m", null);
        var approved2 = StaffOrderViews.ReviewEntry.of("APPROVED", 2, DECIDED, "admin.x", null);
        var rejected = StaffOrderViews.ReviewEntry.of("REJECTED", 1, DECIDED, "admin.x", "Synthetic reason");

        assertThat(review(false, 1)).isEqualTo("NOT_REQUIRED");
        // Without a flagged line nothing is ever pending or approved.
        assertThat(review(false, 1, approved1)).isEqualTo("NOT_REQUIRED");
        assertThat(review(true, 1)).as("a flagged line alone").isEqualTo("PENDING");
        assertThat(review(true, 1, approved1)).isEqualTo("APPROVED");
        assertThat(review(true, 2, approved1)).as("an approval of an older revision").isEqualTo("PENDING");
        assertThat(review(true, 2, approved1, approved2)).isEqualTo("APPROVED");
        assertThat(review(true, 1, rejected)).isEqualTo("REJECTED");
        // The older approval stays in the list.
        assertThat(detail(List.of(line(true)), List.of(), List.of(approved1), 2).reviews()).containsExactly(approved1);
    }

    // Ticket 34 U-B3, 38 U-B7 (D11), 41 U-B5 (D11)
    @Test
    void theHistoryIsThePlacementThenTheStoredChangesInOrder() {
        var changes = new ArrayList<>(List.of(
                StaffOrderViews.HistoryEntry.of("CONFIRMED", CONFIRMED, "moderator.m", null, false),
                StaffOrderViews.HistoryEntry.of("FAILED_DELIVERY", DECIDED, "dp.rafiq", "Nobody home, phone off.",
                        false),
                StaffOrderViews.HistoryEntry.of("CANCELLED", DECIDED, null, null, true),
                StaffOrderViews.HistoryEntry.of("CANCELLED", DECIDED, "mod.karim", "Customer phoned support.",
                        false)));
        var detail = detail(List.of(line(false)), changes);
        changes.clear();

        String at = "2026-12-08T06:01:00.000001Z";
        assertThat(detail.history()).containsExactly(
                new StaffOrderViews.HistoryEntry("PLACED", "2026-12-08T04:42:10.123456Z", null, null, false),
                new StaffOrderViews.HistoryEntry("CONFIRMED", "2026-12-08T05:10:02.000001Z", "moderator.m", null,
                        false),
                new StaffOrderViews.HistoryEntry("FAILED_DELIVERY", at, "dp.rafiq", "Nobody home, phone off.", false),
                // A customer cancellation is marked and carries no actor or note; a staff one keeps its reason.
                new StaffOrderViews.HistoryEntry("CANCELLED", at, null, null, true),
                new StaffOrderViews.HistoryEntry("CANCELLED", at, "mod.karim", "Customer phoned support.", false));

        JsonNode history = JSON.valueToTree(detail).get("history");
        assertThat(history.get(2).propertyNames()).containsExactly("status", "at", "actor", "note", "byCustomer");
        assertThat(history.get(2).get("note").asString()).isEqualTo("Nobody home, phone off.");
        assertThat(history.get(0).get("note").isNull()).isTrue();
        assertThat(history.get(0).get("byCustomer").booleanValue()).isFalse();
        assertThat(history.get(3).get("byCustomer").isBoolean()).isTrue();
        assertThat(history.get(3).get("byCustomer").booleanValue()).isTrue();
    }

    // Ticket 42 U-B4 (C1, D10, D11)
    @Test
    void thePaymentFiguresComeFromTheActiveEntryOnlyAndTheEntriesKeepTheirKeyOrder() {
        // No delivery outcome collects anything by itself.
        for (String status : List.of("PLACED", "DELIVERED", "FAILED_DELIVERY", "RETURNED")) {
            assertThat(detail(status, List.of()).payment()).as(status).isEqualTo(UNCOLLECTED);
        }
        var voided = voided();
        var active = StaffOrderViews.CollectionEntry.of(new BigDecimal("70.5"), DECIDED, DECIDED.plusSeconds(90),
                "moderator.m", null, null, null, null);
        assertThat(voided).isEqualTo(new StaffOrderViews.CollectionEntry("3160.00", "2026-12-08T06:01:00.000001Z",
                "2026-12-08T06:01:05.000001Z", null, "Customer paid in notes", "2026-12-08T06:02:00.000001Z", null,
                "Typed 3160 instead of 316."));

        assertThat(detail("DELIVERED", List.of(voided)).payment()).isEqualTo(new StaffOrderViews.Payment("COD",
                "NOT_COLLECTED", "67.25", "0.00", "0.00", List.of(voided), "0.00", "0.00", "0.00", null, false,
                List.of()));
        var collected = detail("DELIVERED", List.of(voided, active)).payment();
        assertThat(collected).isEqualTo(new StaffOrderViews.Payment("COD", "COLLECTED", "67.25", "70.50", "3.25",
                List.of(voided, active), "0.00", "0.00", "70.50", null, false, List.of()));
        assertThat(detail("DELIVERED", List.of(collection("67.25"))).payment().excess()).isEqualTo("0.00");
        assertThat(detail("DELIVERED", List.of(collection("60"))).payment())
                .extracting(StaffOrderViews.Payment::state, StaffOrderViews.Payment::collected,
                        StaffOrderViews.Payment::excess)
                .containsExactly("COLLECTED", "60.00", "0.00");

        JsonNode payment = JSON.valueToTree(collected);
        assertThat(payment.propertyNames()).containsExactly("method", "state", "payable", "collected", "excess",
                "collections", "refunded", "openRefund", "refundable", "minApproval", "ownOrder", "refunds");
        for (JsonNode entry : payment.get("collections")) {
            assertThat(entry.propertyNames()).containsExactly("amount", "collectedAt", "recordedAt", "actor", "note",
                    "voidedAt", "voidedBy", "voidReason");
        }
        assertThat(payment.get("collections").get(0).get("actor").isNull()).isTrue();
        assertThat(payment.get("collections").get(0).get("voidedBy").isNull()).isTrue();
        assertThat(payment.get("collections").get(1).get("note").isNull()).isTrue();
        assertThat(payment.get("collections").get(1).get("voidReason").isNull()).isTrue();
    }

    /**
     * One refund case over a payable of 67.25. {@code "-"} or a negative count leaves a figure unchecked;
     * {@code asked} counts how often the excess question was asked.
     */
    private record Figures(String name, String collected, List<StaffOrderViews.RefundEntry> refunds,
                           boolean excessOpened, String refunded, String openRefund, String refundable,
                           String minApproval, int asked) {}

    // Ticket 35 U-B4 (A7, 5.2, D19, OD23), 36 U-B4 (A5, D11, D12): R is the sum of the recorded Refunds; the floors use
    // the unreturned excess
    @Test
    void theRefundFiguresTheFloorAndOwnOrderFollowTheOpenRequest() {
        var pendingCustomer = refund(RefundRules.CUSTOMER, RefundRules.PENDING, "1040.00", null);
        var pendingExcess = refund(RefundRules.EXCESS, RefundRules.PENDING, "248.75", null);
        var approved = refund(RefundRules.CUSTOMER, RefundRules.APPROVED, "316.00", "200.00");
        var rejected = refund(RefundRules.EXCESS, "REJECTED", "248.75", null);
        var withdrawn = refund(RefundRules.EXCESS, "WITHDRAWN", "3.25", null);
        var approvedTen = refund(RefundRules.CUSTOMER, RefundRules.APPROVED, "316.00", "10.00");
        var done = completed("316.00", "100.00", "100.00");
        var big = completed("316.00", "250.00", "250.00");
        var rows = List.of(
                new Figures("pending customer request: O = C - R, the floor is the excess", "316",
                        List.of(pendingCustomer), false, "0.00", "316.00", "0.00", "248.75", 1),
                new Figures("the same, excess request already opened", "316",
                        List.of(pendingCustomer), true, "-", "-", "-", "0.01", -1),
                new Figures("pending excess request", "316",
                        List.of(pendingExcess), false, "-", "248.75", "67.25", "0.01", 0),
                new Figures("pending customer request, no active collection", null,
                        List.of(pendingCustomer), false, "-", "0.00", "0.00", "0.01", 0),
                new Figures("decided requests count nothing", "316",
                        List.of(withdrawn, rejected, approved), false, "-", "200.00", "116.00", "200.00", 0),
                new Figures("completed, nothing open: no floor", "316",
                        List.of(done), false, "100.00", "0.00", "216.00", null, 0),
                new Figures("completed, then pending: the floor is the unreturned excess", "316",
                        List.of(done, pendingCustomer), false, "100.00", "216.00", "0.00", "148.75", -1),
                new Figures("refunded beyond the excess", "316",
                        List.of(big, pendingCustomer), false, "250.00", "-", "-", "0.01", 0),
                new Figures("approved below the excess", "316",
                        List.of(approvedTen), false, "-", "-", "-", "10.00", -1),
                new Figures("completed and approved: the unreturned excess", "316",
                        List.of(done, approved), false, "-", "-", "-", "148.75", -1),
                new Figures("approved with no excess", "67.25",
                        List.of(approved), false, "-", "-", "-", "0.01", -1));

        for (Figures row : rows) {
            var asked = new AtomicInteger();
            var collected = row.collected() == null ? List.<StaffOrderViews.CollectionEntry>of()
                    : List.of(collection(row.collected()));
            var payment = detail("DELIVERED", collected, row.refunds(), () -> {
                asked.incrementAndGet();
                return row.excessOpened();
            }, null, null).payment();

            if (!"-".equals(row.refunded())) assertThat(payment.refunded()).as(row.name()).isEqualTo(row.refunded());
            if (!"-".equals(row.openRefund()))
                assertThat(payment.openRefund()).as(row.name()).isEqualTo(row.openRefund());
            if (!"-".equals(row.refundable()))
                assertThat(payment.refundable()).as(row.name()).isEqualTo(row.refundable());
            assertThat(payment.minApproval()).as(row.name()).isEqualTo(row.minApproval());
            if (row.asked() >= 0) assertThat(asked).as(row.name()).hasValue(row.asked());
            assertThat(payment.refunds()).as(row.name()).containsExactlyElementsOf(row.refunds());
        }

        // ownOrder: only the Order's customer as the viewer; never for a guest Order.
        UUID customer = UUID.randomUUID();
        assertThat(ownOrder(customer, customer)).isTrue();
        assertThat(ownOrder(customer, UUID.randomUUID())).isFalse();
        assertThat(ownOrder(customer, null)).isFalse();
        assertThat(ownOrder(null, customer)).isFalse();
    }

    // Ticket 34 U-B3, 35 U-B4 (A7), 36 U-B4, 37 U-B4, 39 U-B7 (D4, D8, D13), 43 U-B5 (D5, D10)
    @Test
    void theJsonHoldsExactlyTheContractKeysAndNoCustomerIdentity() {
        JsonNode item = JSON.valueToTree(StaffOrderViews.QueueItem.of(ID, "MW-7K3Q-92XD", PLACED, true, "PLACED",
                false, ReviewState.NOT_REQUIRED, "COD", new BigDecimal("67.25")));
        assertThat(item.propertyNames()).containsExactly("id", "trackingNumber", "placedAt", "orderType", "status",
                "cancellationRequested", "review", "paymentMethod", "total");
        assertThat(keys(item)).doesNotContainAnyElementsOf(FORBIDDEN);
        JsonNode page = JSON.valueToTree(new StaffOrderViews.QueuePage(List.of(), 0, 20, 0));
        assertThat(page.propertyNames()).containsExactly("items", "page", "size", "totalItems");

        var removed = StaffOrderViews.OrderLine.of(1, "Napa Extra 500 mg", null, "Strip of 10 tablets", 0, 2,
                new BigDecimal("25"), BigDecimal.ZERO, new BigDecimal("50"), false);
        var unnamed = StaffOrderViews.ReviewEntry.of("APPROVED", 1, CONFIRMED, null, null);
        var reasoned = StaffOrderViews.ReviewEntry.of("REJECTED", 2, DECIDED, "admin.x", "secret-reason");
        var revision = StaffOrderViews.Revision.of(2, CONFIRMED, "moderator.m", "Agreed by phone",
                List.of(new StaffOrderViews.Change(1, 2, 0)));
        var deletedActor = StaffOrderViews.Revision.of(3, CONFIRMED, null, "n", List.of());
        var request = StaffOrderViews.CancellationRequest.of("STORE_CAUSED", "Wrong strip packed", PLACED, null,
                "RETURNED").withNotes(List.of(
                StaffOrderViews.CoordinationNoteEntry.of("Called dp.rafiq", CONFIRMED, "mod1")));
        var done = completed("316.00", "100.00", "100.00");
        var approved = refund(RefundRules.CUSTOMER, RefundRules.APPROVED, "316.00", "200.00");
        var pendingExcess = refund(RefundRules.EXCESS, RefundRules.PENDING, "248.75", null);
        var header = new StaffOrderViews.Header(ID, "MW-7K3Q-92XD", 1, true, "RETURNED", "COD", PLACED,
                OrderHistoryViews.Summary.of(new BigDecimal("50"), BigDecimal.ZERO, new BigDecimal("17.25"),
                        new BigDecimal("67.25"), new BigDecimal("90.00")),
                new OrderHistoryViews.Delivery("Rahim Uddin", "01711111111", "House 4, Road 2", "Dhaka"), 1, 1, 2,
                null, null, request);
        var full = StaffOrderViews.detail(header, List.of(removed, line(true)),
                List.of(StaffOrderViews.HistoryEntry.of("CONFIRMED", CONFIRMED, null, null, false)),
                List.of(unnamed, reasoned), List.of(), List.of(voided(), collection("316")),
                List.of(revision, deletedActor), List.of(done, approved, pendingExcess), () -> false, null);
        assertThat(full.orderType()).isEqualTo("GUEST");
        assertThat(full.revision()).isEqualTo(2);
        assertThat(full.revisions()).containsExactly(revision, deletedActor);
        assertThat(full.reviews()).containsExactly(
                new StaffOrderViews.ReviewEntry("APPROVED", 1, "2026-12-08T05:10:02.000001Z", null, null),
                new StaffOrderViews.ReviewEntry("REJECTED", 2, "2026-12-08T06:01:00.000001Z", "admin.x",
                        "secret-reason"));
        assertThat(detail(List.of(line(true)), List.of()).reviews()).isEmpty();
        assertThat(detail(List.of(line(true)), List.of()).revisions()).isEmpty();

        JsonNode detail = JSON.valueToTree(full);
        assertThat(detail.propertyNames()).containsExactly("id", "trackingNumber", "version", "revision",
                "orderType", "status", "review", "payment", "placedAt", "lines", "summary", "delivery", "history", "revisions",
                "reviews", "deliveryPerson", "assignments", "cancellationRequest", "guestAccess");
        assertThat(detail.get("version").isIntegralNumber()).isTrue();
        assertThat(detail.get("reviews").get(0).propertyNames()).containsExactly("decision", "contentsRevision", "at",
                "actor", "reason");
        assertThat(detail.get("reviews").get(0).get("reason").isNull()).isTrue();
        assertThat(detail.get("reviews").get(0).get("contentsRevision").intValue()).isEqualTo(1);
        assertThat(detail.get("lines").get(0).propertyNames()).containsExactly("line", "name", "genericName",
                "saleUnit", "quantity", "originalQuantity", "unitPrice", "lineTotal", "originalLineTotal",
                "requiresReview");
        // A removed line keeps its accepted figures beside the current ones.
        assertThat(detail.get("lines").get(0).get("quantity").intValue()).isZero();
        assertThat(detail.get("lines").get(0).get("originalQuantity").intValue()).isEqualTo(2);
        assertThat(detail.get("lines").get(0).get("lineTotal").asString()).isEqualTo("0.00");
        assertThat(detail.get("lines").get(0).get("originalLineTotal").asString()).isEqualTo("50.00");
        assertThat(detail.get("summary").propertyNames()).containsExactly("items", "saving", "deliveryFee", "total",
                "originalTotal");
        // The payable follows the current total, not the original one.
        assertThat(detail.get("summary").get("originalTotal").asString()).isEqualTo("90.00");
        assertThat(detail.get("payment").get("payable").asString()).isEqualTo("67.25");
        assertThat(detail.get("delivery").propertyNames())
                .containsExactly("recipientName", "mobile", "addressLine", "city");
        assertThat(detail.get("history").get(1).propertyNames()).containsExactly("status", "at", "actor", "note",
                "byCustomer");
        assertThat(detail.get("history").get(1).get("note").isNull()).isTrue();
        assertThat(detail.get("history").get(1).get("actor").isNull()).isTrue();
        assertThat(detail.get("guestAccess").propertyNames()).containsExactly("credentialVersion");
        assertThat(detail.get("guestAccess").get("credentialVersion").intValue()).isEqualTo(1);

        JsonNode revised = detail.get("revisions").get(0);
        assertThat(revised.propertyNames()).containsExactly("revision", "at", "actor", "note", "changes");
        assertThat(revised.get("at").asString()).isEqualTo("2026-12-08T05:10:02.000001Z");
        assertThat(revised.get("changes").get(0).propertyNames()).containsExactly("line", "from", "to");
        assertThat(detail.get("revisions").get(1).get("actor").isNull()).isTrue();

        JsonNode cancellation = detail.get("cancellationRequest");
        assertThat(cancellation.propertyNames()).containsExactly("reason", "note", "at", "actor", "outcome", "notes");
        assertThat(cancellation.get("at").asString()).isEqualTo("2026-12-08T04:42:10.123456Z");
        assertThat(cancellation.get("actor").isNull()).isTrue();
        assertThat(cancellation.get("outcome").asString()).isEqualTo("RETURNED");
        assertThat(cancellation.get("notes").get(0).propertyNames()).containsExactly("note", "at", "actor");
        assertThat(cancellation.get("notes").get(0).get("note").asString()).isEqualTo("Called dp.rafiq");

        assertThat(detail.get("payment").propertyNames()).containsExactly("method", "state", "payable", "collected",
                "excess", "collections", "refunded", "openRefund", "refundable", "minApproval", "ownOrder", "refunds");
        JsonNode refunds = detail.get("payment").get("refunds");
        for (JsonNode entry : refunds) {
            assertThat(entry.propertyNames()).containsExactly("id", "source", "state", "requestedAmount",
                    "customerReason", "requestedAt", "approvedAmount", "decisionReason", "decidedBy", "decidedAt",
                    "refund");
        }
        // Only a completed request carries its Refund.
        assertThat(refunds.get(0).get("refund").propertyNames()).containsExactly("amount", "refundedOn", "reference",
                "note", "recordedBy", "recordedAt");
        assertThat(refunds.get(0).get("refund").get("amount").asString()).isEqualTo("100.00");
        assertThat(refunds.get(0).get("refund").get("refundedOn").asString()).isEqualTo("2026-12-13");
        assertThat(refunds.get(1).get("refund").isNull()).isTrue();
        assertThat(refunds.get(1).get("approvedAmount").asString()).isEqualTo("200.00");
        for (String name : new String[] {"customerReason", "approvedAmount", "decisionReason", "decidedBy",
                "decidedAt"}) {
            assertThat(refunds.get(2).get(name).isNull()).as(name).isTrue();
        }
        assertThat(keys(detail)).doesNotContainAnyElementsOf(FORBIDDEN);

        // Out for Delivery the request has no outcome and never changes the status (LIFE-TRANSIT); no notes is a list.
        var open = StaffOrderViews.CancellationRequest.of("STORE_CAUSED", "Note", PLACED, "mod1", "OUT_FOR_DELIVERY");
        JsonNode out = JSON.valueToTree(requested("OUT_FOR_DELIVERY", open));
        assertThat(out.get("status").asString()).isEqualTo("OUT_FOR_DELIVERY");
        assertThat(out.get("cancellationRequest").get("outcome").isNull()).isTrue();
        assertThat(out.get("cancellationRequest").get("notes").isEmpty()).isTrue();
    }

    // Ticket 35 (D16), 36 (D18), 37, 38, 39, 41 (D24), 42 (D18) and 43 (D16): text forms are what a log would show
    @Test
    void theRedactingTextFormsHoldNoPersonAmountOrNote() {
        String at = "2026-12-08T06:01:00.000001Z";
        var note = StaffOrderViews.CoordinationNoteEntry.of("Secret coordination note", CONFIRMED, "mod1");
        assertThat(note).hasToString("CoordinationNoteEntry[at=2026-12-08T05:10:02.000001Z]");
        var request = StaffOrderViews.CancellationRequest.of("CUSTOMER_REQUEST", "Secret request note", PLACED, "mod1",
                "OUT_FOR_DELIVERY").withNotes(List.of(note));
        assertThat(request).hasToString("CancellationRequest[reason=CUSTOMER_REQUEST, outcome=null]");
        var detail = requested("OUT_FOR_DELIVERY", request);
        assertThat(detail.toString()).doesNotContain("Secret");
        assertThat(header("OUT_FOR_DELIVERY", null, request)).hasToString("Header[status=OUT_FOR_DELIVERY, version=9]");

        assertThat(StaffOrderViews.HistoryEntry.of("FAILED_DELIVERY", DECIDED, "dp.rafiq", "Nobody home, phone off.",
                false)).hasToString("HistoryEntry[status=FAILED_DELIVERY, at=" + at + "]");
        assertThat(StaffOrderViews.HistoryEntry.of("CANCELLED", DECIDED, "mod.karim", "Customer phoned support.",
                false)).hasToString("HistoryEntry[status=CANCELLED, at=" + at + "]");
        assertThat(StaffOrderViews.ReviewEntry.of("REJECTED", 2, DECIDED, "admin.x", "secret-reason"))
                .hasToString("ReviewEntry[decision=REJECTED, contentsRevision=2, at=" + at + "]");
        assertThat(StaffOrderViews.Revision.of(2, CONFIRMED, "moderator.m", "Secret agreement note",
                List.of(new StaffOrderViews.Change(1, 3, 0))))
                .hasToString("Revision[revision=2, at=2026-12-08T05:10:02.000001Z]");
        assertThat(new StaffOrderViews.Change(1, 3, 0)).hasToString("Change[line=1]");

        var voided = voided();
        var active = StaffOrderViews.CollectionEntry.of(new BigDecimal("70.5"), DECIDED, DECIDED, "moderator.m",
                "Secret note", null, null, null);
        assertThat(voided).hasToString("CollectionEntry[collectedAt=" + at + ", voided=true]");
        assertThat(active).hasToString("CollectionEntry[collectedAt=" + at + ", voided=false]");

        var approved = refund(RefundRules.CUSTOMER, RefundRules.APPROVED, "316.00", "200.00");
        var done = completed("316.00", "100.00", "100.00");
        assertThat(approved).hasToString("RefundEntry[source=CUSTOMER, state=APPROVED]");
        assertThat(done).hasToString("RefundEntry[source=CUSTOMER, state=COMPLETED]");
        assertThat(done.refund()).hasToString("RefundRecord[]");
        assertThat(detail("DELIVERED", List.of(voided, active), List.of(done, approved), () -> false, null, null)
                .payment()).hasToString("Payment[method=COD, state=COLLECTED]");
    }

    // Ticket 43 U-B5 (D10): withNotes keeps every other Header field.
    @Test
    void theHeaderCarriesTheRequestsNotesAndNothingElseChanges() {
        var request = StaffOrderViews.CancellationRequest.of("CUSTOMER_REQUEST", "Customer called", PLACED, "mod1",
                "OUT_FOR_DELIVERY");
        var header = header("OUT_FOR_DELIVERY", null, request);
        var note = StaffOrderViews.CoordinationNoteEntry.of("Called", CONFIRMED, null);
        var withNotes = header.withNotes(List.of(note));
        assertThat(withNotes.cancellationRequest().notes()).containsExactly(note);
        assertThat(withNotes).usingRecursiveComparison().ignoringFields("cancellationRequest")
                .isEqualTo(header);
        assertThat(header.cancellationRequest().notes()).isEmpty();
    }

    private static String review(boolean flagged, int revision, StaffOrderViews.ReviewEntry... reviews) {
        // A second, unflagged line: one flagged line is enough to need the review.
        return detail(List.of(line(false), line(flagged)), List.of(), List.of(reviews), revision).review();
    }

    private static boolean ownOrder(UUID customer, UUID viewer) {
        return detail("DELIVERED", List.of(), List.of(), () -> false, customer, viewer).payment().ownOrder();
    }

    private static StaffOrderViews.OrderDetail detail(List<StaffOrderViews.OrderLine> lines,
                                                      List<StaffOrderViews.HistoryEntry> changes) {
        return detail(lines, changes, List.of(), 1);
    }

    private static StaffOrderViews.OrderDetail detail(List<StaffOrderViews.OrderLine> lines,
                                                      List<StaffOrderViews.HistoryEntry> changes,
                                                      List<StaffOrderViews.ReviewEntry> reviews, int revision) {
        var header = new StaffOrderViews.Header(ID, "MW-7K3Q-92XD", 1, true, "PLACED", "COD", PLACED,
                OrderHistoryViews.Summary.of(new BigDecimal("50"), BigDecimal.ZERO, new BigDecimal("17.25"),
                        new BigDecimal("67.25"), new BigDecimal("67.25")),
                new OrderHistoryViews.Delivery("Rahim Uddin", "01711111111", "House 4, Road 2", "Dhaka"), 1,
                revision, 1, null, null, null);
        return StaffOrderViews.detail(header, lines, changes, reviews, List.of(), List.of(), List.of(), List.of(),
                () -> false, null);
    }

    private static StaffOrderViews.OrderDetail detail(String status,
                                                      List<StaffOrderViews.CollectionEntry> collections) {
        return detail(status, collections, List.of(), () -> false, null, null);
    }

    private static StaffOrderViews.OrderDetail detail(String status, List<StaffOrderViews.CollectionEntry> collections,
                                                      List<StaffOrderViews.RefundEntry> refunds,
                                                      BooleanSupplier excessOpened, UUID customer, UUID viewer) {
        return StaffOrderViews.detail(header(status, customer, null), List.of(line(false)), List.of(), List.of(),
                List.of(), collections, List.of(), refunds, excessOpened, viewer);
    }

    private static StaffOrderViews.OrderDetail requested(String status, StaffOrderViews.CancellationRequest request) {
        return StaffOrderViews.detail(header(status, null, request), List.of(line(false)), List.of(), List.of(),
                List.of(), List.of(), List.of(), List.of(), () -> false, null);
    }

    private static StaffOrderViews.Header header(String status, UUID customer,
                                                 StaffOrderViews.CancellationRequest request) {
        return new StaffOrderViews.Header(ID, "MW-7K3Q-92XD", 9, false, status, "COD", PLACED,
                OrderHistoryViews.Summary.of(new BigDecimal("50"), BigDecimal.ZERO, new BigDecimal("17.25"),
                        new BigDecimal("67.25"), new BigDecimal("67.25")),
                new OrderHistoryViews.Delivery("Rahim Uddin", "01711111111", "House 4, Road 2", "Dhaka"), 1, 1, 1,
                new StaffOrderViews.DeliveryPerson("dp.rafiq", true), customer, request);
    }

    private static StaffOrderViews.CollectionEntry collection(String amount) {
        return StaffOrderViews.CollectionEntry.of(new BigDecimal(amount), DECIDED, DECIDED, "admin.a", null, null,
                null, null);
    }

    private static StaffOrderViews.CollectionEntry voided() {
        return StaffOrderViews.CollectionEntry.of(new BigDecimal("3160"), DECIDED, DECIDED.plusSeconds(5), null,
                "Customer paid in notes", DECIDED.plusSeconds(60), null, "Typed 3160 instead of 316.");
    }

    private static StaffOrderViews.RefundEntry refund(String source, String state, String requested, String approved) {
        boolean decided = !RefundRules.PENDING.equals(state);
        return StaffOrderViews.RefundEntry.of(UUID.randomUUID(), source, state, new BigDecimal(requested),
                RefundRules.CUSTOMER.equals(source) ? "Wrong strip" : null, DECIDED, approved == null ? null
                        : new BigDecimal(approved), decided && !"WITHDRAWN".equals(state) ? "Decided" : null,
                decided ? "moderator.m" : null, decided ? DECIDED.plusSeconds(60) : null, null, null, null, null, null,
                null);
    }

    /** Ticket 36: a COMPLETED request carrying its Refund. */
    private static StaffOrderViews.RefundEntry completed(String requested, String approved, String amount) {
        return StaffOrderViews.RefundEntry.of(UUID.randomUUID(), RefundRules.CUSTOMER, RefundRules.COMPLETED,
                new BigDecimal(requested), "Wrong strip", DECIDED, new BigDecimal(approved), "Decided", "moderator.m",
                DECIDED.plusSeconds(60), new BigDecimal(amount), "2026-12-13", "Cash receipt 0142", "Counter deal",
                "moderator.m", DECIDED.plusSeconds(3600));
    }

    private static StaffOrderViews.OrderLine line(boolean requiresReview) {
        return StaffOrderViews.OrderLine.of(1, "Napa Extra 500 mg", "Paracetamol + Caffeine", "Strip of 10 tablets", 2,
                2, new BigDecimal("25"), new BigDecimal("50"), new BigDecimal("50"), requiresReview);
    }

    private static Set<String> keys(JsonNode node) {
        var keys = new java.util.HashSet<String>();
        if (node.isObject()) for (String name : node.propertyNames()) {
            keys.add(name);
            keys.addAll(keys(node.get(name)));
        }
        if (node.isArray()) for (JsonNode element : node) keys.addAll(keys(element));
        return keys;
    }
}
