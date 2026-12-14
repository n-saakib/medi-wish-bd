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

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

/**
 * Ticket 34 U-B3: derived Order type, review and payment, money and time formats, history order, and the exact JSON
 * key sets of contract 4.2 and 4.3 with no customer identity. Ticket 37 U-B4: review from the recorded decisions for
 * the current contents revision, {@code reviews} in order with their nulls, and the widened key set. Ticket 41 U-B5:
 * history entries gain {@code note} (text form without it) and payment stays uncollected after every outcome. Ticket 42
 * U-B4: the widened payment (state, payable, collected, excess from the active entry only) and the collection entries
 * in key order with their nulls, whose text forms hold no amount, note, reason or username. Ticket 35 U-B4: the refund
 * figures, {@code minApproval} (the excess check asked only when it can matter), {@code ownOrder} and the refund
 * entries in key order (A7), whose text forms hold no amount or reason.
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

    // U-B3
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

    // U-B3
    @Test
    void theDetailDerivesReviewFromTheLinesAndKeepsPaymentUncollected() {
        var flagged = detail(List.of(line(false), line(true)), List.of());
        assertThat(flagged.review()).isEqualTo("PENDING");
        assertThat(flagged.payment()).isEqualTo(UNCOLLECTED);
        assertThat(flagged.orderType()).isEqualTo("GUEST");
        assertThat(detail(List.of(line(false)), List.of()).review()).isEqualTo("NOT_REQUIRED");
    }

    // U-B4
    @Test
    void theDetailDerivesReviewFromTheDecisionsForTheCurrentRevision() {
        var approved1 = StaffOrderViews.ReviewEntry.of("APPROVED", 1, CONFIRMED, "moderator.m", null);
        var rejected = StaffOrderViews.ReviewEntry.of("REJECTED", 1, DECIDED, "admin.x", "Synthetic reason");
        assertThat(detail(List.of(line(true)), List.of(), List.of(approved1), 1).review()).isEqualTo("APPROVED");
        assertThat(detail(List.of(line(true)), List.of(), List.of(rejected), 1).review()).isEqualTo("REJECTED");
        // An approval of an older revision no longer counts; it stays in the list.
        var stale = detail(List.of(line(true)), List.of(), List.of(approved1), 2);
        assertThat(stale.review()).isEqualTo("PENDING");
        assertThat(stale.reviews()).containsExactly(approved1);
        var approved2 = StaffOrderViews.ReviewEntry.of("APPROVED", 2, DECIDED, "admin.x", null);
        assertThat(detail(List.of(line(true)), List.of(), List.of(approved1, approved2), 2).review())
                .isEqualTo("APPROVED");
        // Without a flagged line nothing is ever pending or approved.
        assertThat(detail(List.of(line(false)), List.of(), List.of(approved1), 1).review()).isEqualTo("NOT_REQUIRED");
    }

    // U-B4
    @Test
    void reviewEntriesKeepTheirOrderAndNullsAndTheTextFormHasNoReason() {
        var approved = StaffOrderViews.ReviewEntry.of("APPROVED", 1, CONFIRMED, null, null);
        var rejected = StaffOrderViews.ReviewEntry.of("REJECTED", 2, DECIDED, "admin.x", "secret-reason");
        var detail = detail(List.of(line(true)), List.of(), List.of(approved, rejected), 2);
        assertThat(detail.reviews()).containsExactly(
                new StaffOrderViews.ReviewEntry("APPROVED", 1, "2026-12-08T05:10:02.000001Z", null, null),
                new StaffOrderViews.ReviewEntry("REJECTED", 2, "2026-12-08T06:01:00.000001Z", "admin.x",
                        "secret-reason"));
        assertThat(rejected.toString()).doesNotContain("secret-reason");
        assertThat(detail(List.of(line(true)), List.of()).reviews()).isEmpty();
    }

    // U-B3
    @Test
    void theHistoryIsThePlacementThenTheStoredChangesInOrder() {
        var changes = new ArrayList<>(List.of(StaffOrderViews.HistoryEntry.of("CONFIRMED", CONFIRMED, "moderator.m",
                null, false)));
        var detail = detail(List.of(line(false)), changes);
        changes.clear();
        assertThat(detail.history()).containsExactly(
                new StaffOrderViews.HistoryEntry("PLACED", "2026-12-08T04:42:10.123456Z", null, null, false),
                new StaffOrderViews.HistoryEntry("CONFIRMED", "2026-12-08T05:10:02.000001Z", "moderator.m", null,
                        false));
    }

    // Ticket 41 U-B5 (D11, D16, D24)
    @Test
    void aFailedEntryCarriesItsNoteOnlyInTheJsonAndPaymentStaysUncollected() {
        var failed = StaffOrderViews.HistoryEntry.of("FAILED_DELIVERY", DECIDED, "dp.rafiq", "Nobody home, phone off.",
                false);
        JsonNode detail = JSON.valueToTree(detail(List.of(line(false)), List.of(failed)));
        assertThat(detail.get("history").get(1).propertyNames()).containsExactly("status", "at", "actor", "note",
                "byCustomer");
        assertThat(detail.get("history").get(1).get("note").asString()).isEqualTo("Nobody home, phone off.");
        assertThat(detail.get("history").get(0).get("note").isNull()).isTrue();
        assertThat(failed.toString()).contains("FAILED_DELIVERY").doesNotContain("Nobody", "phone", "dp.rafiq");
        for (String status : List.of("DELIVERED", "FAILED_DELIVERY", "RETURNED")) {
            assertThat(detail(status).payment()).as(status)
                    .isEqualTo(UNCOLLECTED);
        }
    }

    // Ticket 38 U-B7 (D11): a customer cancellation is marked and carries no actor or note; a staff one keeps its reason.
    @Test
    void aCancellationEntryMarksTheCustomerOrCarriesTheStaffReason() {
        var byCustomer = StaffOrderViews.HistoryEntry.of("CANCELLED", DECIDED, null, null, true);
        var bySupport = StaffOrderViews.HistoryEntry.of("CANCELLED", DECIDED, "mod.karim", "Customer phoned support.",
                false);
        JsonNode history = JSON.valueToTree(detail(List.of(line(false)), List.of(byCustomer))).get("history");
        assertThat(history.get(0).get("byCustomer").booleanValue()).isFalse();
        assertThat(history.get(1).get("byCustomer").isBoolean()).isTrue();
        assertThat(history.get(1).get("byCustomer").booleanValue()).isTrue();
        assertThat(history.get(1).get("actor").isNull()).isTrue();
        assertThat(history.get(1).get("note").isNull()).isTrue();
        JsonNode staff = JSON.valueToTree(bySupport);
        assertThat(staff.get("byCustomer").booleanValue()).isFalse();
        assertThat(staff.get("note").asString()).isEqualTo("Customer phoned support.");
        assertThat(bySupport.toString()).contains("CANCELLED").doesNotContain("phoned", "mod.karim");
    }

    // Ticket 42 U-B4 (C1, D10, D11)
    @Test
    void thePaymentFiguresComeFromTheActiveEntryOnlyAndTheEntriesKeepTheirKeyOrder() {
        var voided = StaffOrderViews.CollectionEntry.of(new BigDecimal("3160"), DECIDED, DECIDED.plusSeconds(5),
                null, "Customer paid in notes", DECIDED.plusSeconds(60), null, "Typed 3160 instead of 316.");
        var active = StaffOrderViews.CollectionEntry.of(new BigDecimal("70.5"), DECIDED, DECIDED.plusSeconds(90),
                "moderator.m", null, null, null, null);
        assertThat(voided).isEqualTo(new StaffOrderViews.CollectionEntry("3160.00", "2026-12-08T06:01:00.000001Z",
                "2026-12-08T06:01:05.000001Z", null, "Customer paid in notes", "2026-12-08T06:02:00.000001Z", null,
                "Typed 3160 instead of 316."));

        var onlyVoided = detail("DELIVERED", List.of(voided)).payment();
        assertThat(onlyVoided).isEqualTo(new StaffOrderViews.Payment("COD", "NOT_COLLECTED", "67.25", "0.00", "0.00",
                List.of(voided), "0.00", "0.00", "0.00", null, false, List.of()));
        var collected = detail("DELIVERED", List.of(voided, active)).payment();
        assertThat(collected).isEqualTo(new StaffOrderViews.Payment("COD", "COLLECTED", "67.25", "70.50", "3.25",
                List.of(voided, active), "0.00", "0.00", "70.50", null, false, List.of()));
        var exact = StaffOrderViews.CollectionEntry.of(new BigDecimal("67.25"), DECIDED, DECIDED, "admin.a", null,
                null, null, null);
        assertThat(detail("DELIVERED", List.of(exact)).payment().excess()).isEqualTo("0.00");
        var short_ = StaffOrderViews.CollectionEntry.of(new BigDecimal("60"), DECIDED, DECIDED, "admin.a",
                "Short by 7.25", null, null, null);
        assertThat(detail("DELIVERED", List.of(short_)).payment())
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
        assertThat(collected.toString()).isEqualTo("Payment[method=COD, state=COLLECTED]");
        for (var entry : List.of(voided, active)) {
            assertThat(entry.toString()).doesNotContain("3160", "70.50", "Customer", "Typed", "moderator.m");
        }
        assertThat(keys(payment)).doesNotContainAnyElementsOf(FORBIDDEN);
    }

    // Ticket 35 U-B4 (A7, 5.2, D19, OD23)
    @Test
    void theRefundFiguresTheFloorAndOwnOrderFollowTheOpenRequest() {
        var c316 = StaffOrderViews.CollectionEntry.of(new BigDecimal("316"), DECIDED, DECIDED, "admin.a", null, null,
                null, null);
        var asked = new java.util.concurrent.atomic.AtomicInteger();
        java.util.function.BooleanSupplier notOpened = () -> {
            asked.incrementAndGet();
            return false;
        };
        UUID customer = UUID.randomUUID();

        // A pending customer request for more than C: O = min(requested, C - R), floor = the excess 248.75.
        var pendingCustomer = refund(RefundRules.CUSTOMER, RefundRules.PENDING, "1040.00", null);
        var payment = detail("DELIVERED", List.of(c316), List.of(pendingCustomer), notOpened, customer, customer)
                .payment();
        assertThat(payment).extracting(StaffOrderViews.Payment::refunded, StaffOrderViews.Payment::openRefund,
                StaffOrderViews.Payment::refundable, StaffOrderViews.Payment::minApproval,
                StaffOrderViews.Payment::ownOrder).containsExactly("0.00", "316.00", "0.00", "248.75", true);
        assertThat(asked).hasValue(1);
        assertThat(detail("DELIVERED", List.of(c316), List.of(pendingCustomer), () -> true, customer, null).payment())
                .extracting(StaffOrderViews.Payment::minApproval, StaffOrderViews.Payment::ownOrder)
                .containsExactly("0.01", false);

        // An excess request: floor 0.01 and no excess check.
        var pendingExcess = refund(RefundRules.EXCESS, RefundRules.PENDING, "248.75", null);
        assertThat(detail("DELIVERED", List.of(c316), List.of(pendingExcess), notOpened, null, customer).payment())
                .extracting(StaffOrderViews.Payment::openRefund, StaffOrderViews.Payment::refundable,
                        StaffOrderViews.Payment::minApproval, StaffOrderViews.Payment::ownOrder)
                .containsExactly("248.75", "67.25", "0.01", false);
        // A customer request with no excess, and one left without a collection (cap 0): no check either.
        assertThat(detail("DELIVERED", List.of(), List.of(pendingCustomer), notOpened, null, null).payment())
                .extracting(StaffOrderViews.Payment::openRefund, StaffOrderViews.Payment::refundable,
                        StaffOrderViews.Payment::minApproval).containsExactly("0.00", "0.00", "0.01");
        assertThat(asked).hasValue(1);

        // An approved obligation counts its approved amount; decided requests count nothing; no floor without pending.
        var approved = refund(RefundRules.CUSTOMER, RefundRules.APPROVED, "316.00", "200.00");
        var rejected = refund(RefundRules.EXCESS, "REJECTED", "248.75", null);
        var withdrawn = refund(RefundRules.EXCESS, "WITHDRAWN", "3.25", null);
        var history = detail("DELIVERED", List.of(c316), List.of(withdrawn, rejected, approved), notOpened, null, null)
                .payment();
        assertThat(history).extracting(StaffOrderViews.Payment::openRefund, StaffOrderViews.Payment::refundable,
                StaffOrderViews.Payment::minApproval).containsExactly("200.00", "116.00", "200.00");
        assertThat(history.refunds()).containsExactly(withdrawn, rejected, approved);
        assertThat(asked).hasValue(1);

        JsonNode entry = JSON.valueToTree(approved);
        assertThat(entry.propertyNames()).containsExactly("id", "source", "state", "requestedAmount",
                "customerReason", "requestedAt", "approvedAmount", "decisionReason", "decidedBy", "decidedAt", "refund");
        assertThat(entry.get("refund").isNull()).isTrue();
        assertThat(entry.get("approvedAmount").asString()).isEqualTo("200.00");
        JsonNode open = JSON.valueToTree(pendingExcess);
        for (String name : new String[] {"customerReason", "approvedAmount", "decisionReason", "decidedBy",
                "decidedAt"}) {
            assertThat(open.get(name).isNull()).as(name).isTrue();
        }
        assertThat(approved.toString()).isEqualTo("RefundEntry[source=CUSTOMER, state=APPROVED]")
                .doesNotContain("200", "316", "Wrong", "Decided", "moderator.m");
        assertThat(history.toString()).doesNotContain("200", "316");
        assertThat(keys(JSON.valueToTree(history))).doesNotContainAnyElementsOf(FORBIDDEN);
    }

    // Ticket 36 U-B4 (A5, D11, D12): R is the sum of the recorded Refunds; the floors use the unreturned excess
    @Test
    void recordedRefundsFormRAndTheFloorsFollowTheUnreturnedExcess() {
        var c316 = StaffOrderViews.CollectionEntry.of(new BigDecimal("316"), DECIDED, DECIDED, "admin.a", null, null,
                null, null);
        var done = completed("316.00", "100.00", "100.00");
        var asked = new java.util.concurrent.atomic.AtomicInteger();
        java.util.function.BooleanSupplier notOpened = () -> {
            asked.incrementAndGet();
            return false;
        };

        // R = 100 of C = 316: refunded 100.00, nothing open, refundable 216.00, no open entry -> no floor
        var after = detail("DELIVERED", List.of(c316), List.of(done), notOpened, null, null).payment();
        assertThat(after).extracting(StaffOrderViews.Payment::refunded, StaffOrderViews.Payment::openRefund,
                StaffOrderViews.Payment::refundable, StaffOrderViews.Payment::minApproval)
                .containsExactly("100.00", "0.00", "216.00", null);
        assertThat(asked).hasValue(0);

        // a new customer request for 1040: O = min(1040, C - R = 216), the floor is the unreturned excess 148.75
        var again = refund(RefundRules.CUSTOMER, RefundRules.PENDING, "1040.00", null);
        var pending = detail("DELIVERED", List.of(c316), List.of(done, again), notOpened, null, null).payment();
        assertThat(pending).extracting(StaffOrderViews.Payment::refunded, StaffOrderViews.Payment::openRefund,
                StaffOrderViews.Payment::refundable, StaffOrderViews.Payment::minApproval)
                .containsExactly("100.00", "216.00", "0.00", "148.75");

        // R beyond the excess: nothing left to return, the floor is 0.01 and the excess check is not asked
        asked.set(0);
        var big = completed("316.00", "250.00", "250.00");
        var floor = detail("DELIVERED", List.of(c316), List.of(big, again), notOpened, null, null).payment();
        assertThat(floor.minApproval()).isEqualTo("0.01");
        assertThat(floor.refunded()).isEqualTo("250.00");
        assertThat(asked).hasValue(0);

        // an APPROVED request to send: the record floor is the unreturned excess capped at the approval
        var toSend = refund(RefundRules.CUSTOMER, RefundRules.APPROVED, "316.00", "200.00");
        assertThat(detail("DELIVERED", List.of(c316), List.of(toSend), notOpened, null, null).payment().minApproval())
                .isEqualTo("200.00");
        var small = refund(RefundRules.CUSTOMER, RefundRules.APPROVED, "316.00", "10.00");
        assertThat(detail("DELIVERED", List.of(c316), List.of(small), notOpened, null, null).payment().minApproval())
                .isEqualTo("10.00");
        assertThat(detail("DELIVERED", List.of(c316), List.of(done, toSend), notOpened, null, null).payment()
                .minApproval()).as("R 100 leaves 148.75 unreturned, capped at the 200.00 approval")
                .isEqualTo("148.75");
        // an approval with no excess at all: the 0.01 floor
        var c67 = StaffOrderViews.CollectionEntry.of(new BigDecimal("67.25"), DECIDED, DECIDED, "admin.a", null, null,
                null, null);
        assertThat(detail("DELIVERED", List.of(c67), List.of(toSend), notOpened, null, null).payment().minApproval())
                .isEqualTo("0.01");

        // the entry carries its Refund last, exactly for COMPLETED, and the text forms hold nothing of it
        JsonNode entry = JSON.valueToTree(done);
        assertThat(entry.propertyNames()).containsExactly("id", "source", "state", "requestedAmount",
                "customerReason", "requestedAt", "approvedAmount", "decisionReason", "decidedBy", "decidedAt", "refund");
        assertThat(entry.get("refund").propertyNames()).containsExactly("amount", "refundedOn", "reference", "note",
                "recordedBy", "recordedAt");
        assertThat(entry.get("refund").get("amount").asString()).isEqualTo("100.00");
        assertThat(entry.get("refund").get("refundedOn").asString()).isEqualTo("2026-12-13");
        assertThat(done.refund().toString()).isEqualTo("RefundRecord[]");
        assertThat(done.toString()).isEqualTo("RefundEntry[source=CUSTOMER, state=COMPLETED]")
                .doesNotContain("Cash", "Counter", "100");
    }

    // Ticket 39 U-B7 (D4, D13)
    @Test
    void aRevisionCarriesItsNoteAndChangesInKeyOrderAndItsTextFormHoldsNeither() {
        var revision = StaffOrderViews.Revision.of(2, CONFIRMED, "moderator.m", "Secret agreement note",
                List.of(new StaffOrderViews.Change(1, 3, 0), new StaffOrderViews.Change(2, 5, 4)));
        JsonNode json = JSON.valueToTree(revision);
        assertThat(json.propertyNames()).containsExactly("revision", "at", "actor", "note", "changes");
        assertThat(json.get("at").asString()).isEqualTo("2026-12-08T05:10:02.000001Z");
        assertThat(json.get("changes").get(0).propertyNames()).containsExactly("line", "from", "to");
        assertThat(revision.toString()).doesNotContain("Secret", "moderator.m", "3");
        var deleted = StaffOrderViews.Revision.of(3, CONFIRMED, null, "n", List.of());
        assertThat(JSON.valueToTree(deleted).get("actor").isNull()).isTrue();

        var detail = detailWithRevisions(List.of(revision));
        assertThat(detail.revision()).isEqualTo(2);
        assertThat(detail.revisions()).containsExactly(revision);
        assertThat(detailWithRevisions(List.of()).revisions()).isEmpty();
    }

    // Ticket 39 U-B7 (D8): the review derives from the current lines, and the payable follows the current total
    @Test
    void theRevisedDetailKeepsTheOriginalFiguresBesideTheCurrentOnes() {
        var removed = StaffOrderViews.OrderLine.of(1, "Napa Extra 500 mg", null, "Strip of 10 tablets", 0, 2,
                new BigDecimal("25"), BigDecimal.ZERO, new BigDecimal("50"), false);
        JsonNode line = JSON.valueToTree(removed);
        assertThat(line.get("quantity").intValue()).isZero();
        assertThat(line.get("originalQuantity").intValue()).isEqualTo(2);
        assertThat(line.get("lineTotal").asString()).isEqualTo("0.00");
        assertThat(line.get("originalLineTotal").asString()).isEqualTo("50.00");
        assertThat(detail(List.of(removed, line(false)), List.of()).payment().payable()).isEqualTo("67.25");
    }

    private static StaffOrderViews.OrderDetail detailWithRevisions(List<StaffOrderViews.Revision> revisions) {
        var header = new StaffOrderViews.Header(ID, "MW-7K3Q-92XD", 1, true, "PLACED", "COD", PLACED,
                OrderHistoryViews.Summary.of(new BigDecimal("50"), BigDecimal.ZERO, new BigDecimal("17.25"),
                        new BigDecimal("67.25"), new BigDecimal("90.00")),
                new OrderHistoryViews.Delivery("Rahim Uddin", "01711111111", "House 4, Road 2", "Dhaka"), 1, 1, 2,
                null, null, null);
        return StaffOrderViews.detail(header, List.of(line(false)), List.of(), List.of(), List.of(), List.of(),
                revisions, List.of(), () -> false, null);
    }

    // U-B3
    @Test
    void theJsonHoldsExactlyTheContractKeysAndNoCustomerIdentity() {
        var item = JSON.valueToTree(StaffOrderViews.QueueItem.of(ID, "MW-7K3Q-92XD", PLACED, true, "PLACED", false,
                ReviewState.NOT_REQUIRED, "COD", new BigDecimal("67.25")));
        assertThat(item.propertyNames()).containsExactly("id", "trackingNumber", "placedAt", "orderType", "status",
                "cancellationRequested", "review", "paymentMethod", "total");
        JsonNode page = JSON.valueToTree(new StaffOrderViews.QueuePage(List.of(), 0, 20, 0));
        assertThat(page.propertyNames()).containsExactly("items", "page", "size", "totalItems");

        JsonNode detail = JSON.valueToTree(detail(List.of(line(true)),
                List.of(StaffOrderViews.HistoryEntry.of("CONFIRMED", CONFIRMED, null, null, false)),
                List.of(StaffOrderViews.ReviewEntry.of("APPROVED", 1, DECIDED, null, null)), 1));
        assertThat(detail.propertyNames()).containsExactly("id", "trackingNumber", "version", "revision",
                "orderType", "status", "review", "payment", "placedAt", "lines", "summary", "delivery", "history", "revisions",
                "reviews", "deliveryPerson", "assignments", "cancellationRequest", "guestAccess");
        assertThat(detail.get("cancellationRequest").isNull()).isTrue();
        assertThat(detail.get("review").asString()).isEqualTo("APPROVED");
        assertThat(detail.get("reviews").get(0).propertyNames()).containsExactly("decision", "contentsRevision", "at",
                "actor", "reason");
        assertThat(detail.get("reviews").get(0).get("reason").isNull()).isTrue();
        assertThat(detail.get("reviews").get(0).get("contentsRevision").intValue()).isEqualTo(1);
        assertThat(detail.get("payment").propertyNames()).containsExactly("method", "state", "payable", "collected",
                "excess", "collections", "refunded", "openRefund", "refundable", "minApproval", "ownOrder", "refunds");
        assertThat(detail.get("lines").get(0).propertyNames()).containsExactly("line", "name", "genericName",
                "saleUnit", "quantity", "originalQuantity", "unitPrice", "lineTotal", "originalLineTotal",
                "requiresReview");
        assertThat(detail.get("summary").propertyNames()).containsExactly("items", "saving", "deliveryFee", "total",
                "originalTotal");
        assertThat(detail.get("delivery").propertyNames())
                .containsExactly("recipientName", "mobile", "addressLine", "city");
        assertThat(detail.get("history").get(1).propertyNames()).containsExactly("status", "at", "actor", "note",
                "byCustomer");
        assertThat(detail.get("history").get(1).get("note").isNull()).isTrue();
        assertThat(detail.get("history").get(1).get("actor").isNull()).isTrue();
        assertThat(detail.get("guestAccess").propertyNames()).containsExactly("credentialVersion");
        assertThat(detail.get("guestAccess").get("credentialVersion").intValue()).isEqualTo(1);
        assertThat(detail.get("version").isIntegralNumber()).isTrue();
        assertThat(keys(detail)).doesNotContainAnyElementsOf(FORBIDDEN);
        assertThat(keys(item)).doesNotContainAnyElementsOf(FORBIDDEN);
    }

    // Ticket 43 U-B5 (D5, D10): exact request keys, the outcome from the status, notes carried, oldest first.
    @Test
    void theCancellationRequestHoldsExactlyItsKeysAndDerivesTheOutcomeFromTheStatus() {
        var note = StaffOrderViews.CoordinationNoteEntry.of("Called dp.rafiq", CONFIRMED, "mod1");
        for (var expected : java.util.Map.of("OUT_FOR_DELIVERY", "open", "FAILED_DELIVERY", "open",
                "DELIVERED", "DELIVERED", "RETURNED", "RETURNED").entrySet()) {
            var request = StaffOrderViews.CancellationRequest.of("CUSTOMER_REQUEST", "Customer called", PLACED, null,
                    expected.getKey());
            assertThat(request.outcome()).as(expected.getKey())
                    .isEqualTo(expected.getValue().equals("open") ? null : expected.getValue());
        }
        var request = StaffOrderViews.CancellationRequest.of("STORE_CAUSED", "Wrong strip packed", PLACED, "mod1",
                "OUT_FOR_DELIVERY").withNotes(List.of(note));
        JsonNode json = JSON.valueToTree(requested("OUT_FOR_DELIVERY", request));
        assertThat(json.get("cancellationRequest").propertyNames()).containsExactly("reason", "note", "at", "actor",
                "outcome", "notes");
        assertThat(json.get("cancellationRequest").get("outcome").isNull()).isTrue();
        assertThat(json.get("cancellationRequest").get("at").asString()).isEqualTo("2026-12-08T04:42:10.123456Z");
        assertThat(json.get("cancellationRequest").get("notes").get(0).propertyNames())
                .containsExactly("note", "at", "actor");
        assertThat(json.get("cancellationRequest").get("notes").get(0).get("note").asString())
                .isEqualTo("Called dp.rafiq");
        // The status stays what it was: a request never changes it (LIFE-TRANSIT).
        assertThat(json.get("status").asString()).isEqualTo("OUT_FOR_DELIVERY");
        // A deleted actor reads as null; a request with no notes holds an empty list.
        var former = StaffOrderViews.CancellationRequest.of("STORE_CAUSED", "Note", PLACED, null, "RETURNED");
        JsonNode returned = JSON.valueToTree(requested("RETURNED", former));
        assertThat(returned.get("cancellationRequest").get("actor").isNull()).isTrue();
        assertThat(returned.get("cancellationRequest").get("outcome").asString()).isEqualTo("RETURNED");
        assertThat(returned.get("cancellationRequest").get("notes").isEmpty()).isTrue();
    }

    // Ticket 43 U-B5 (D5): a request on an Order that was never dispatched is an invariant breach, never a value.
    @Test
    void aRequestOnANeverDispatchedStatusIsAnInvariantBreach() {
        for (String status : List.of("PLACED", "CONFIRMED", "READY_FOR_DELIVERY", "CANCELLED")) {
            assertThatThrownBy(() -> StaffOrderViews.CancellationRequest.of("STORE_CAUSED", "Note", PLACED, null,
                    status)).as(status).isInstanceOf(IllegalStateException.class);
        }
    }

    // Ticket 43 U-B5 (D16): no text form holds a request note or a coordination note.
    @Test
    void noTextFormHoldsARequestNoteOrACoordinationNote() {
        var note = StaffOrderViews.CoordinationNoteEntry.of("Secret coordination note", CONFIRMED, "mod1");
        var request = StaffOrderViews.CancellationRequest.of("CUSTOMER_REQUEST", "Secret request note", PLACED, "mod1",
                "OUT_FOR_DELIVERY").withNotes(List.of(note));
        var header = new StaffOrderViews.Header(ID, "MW-7K3Q-92XD", 9, false, "OUT_FOR_DELIVERY", "COD", PLACED,
                OrderHistoryViews.Summary.of(new BigDecimal("50"), BigDecimal.ZERO, new BigDecimal("17.25"),
                        new BigDecimal("67.25"), new BigDecimal("67.25")),
                new OrderHistoryViews.Delivery("Rahim Uddin", "01711111111", "House 4, Road 2", "Dhaka"), 1, 1, 1,
                new StaffOrderViews.DeliveryPerson("dp.rafiq", true), null, request);
        for (String text : List.of(request.toString(), note.toString(), header.toString(),
                requested("OUT_FOR_DELIVERY", request).toString())) {
            assertThat(text).doesNotContain("Secret");
        }
        assertThat(request.toString()).contains("CUSTOMER_REQUEST");
    }

    // Ticket 43 U-B5 (D10): withNotes keeps every other Header field.
    @Test
    void theHeaderCarriesTheRequestsNotesAndNothingElseChanges() {
        var request = StaffOrderViews.CancellationRequest.of("CUSTOMER_REQUEST", "Customer called", PLACED, "mod1",
                "OUT_FOR_DELIVERY");
        var header = new StaffOrderViews.Header(ID, "MW-7K3Q-92XD", 9, false, "OUT_FOR_DELIVERY", "COD", PLACED,
                OrderHistoryViews.Summary.of(new BigDecimal("50"), BigDecimal.ZERO, new BigDecimal("17.25"),
                        new BigDecimal("67.25"), new BigDecimal("67.25")),
                new OrderHistoryViews.Delivery("Rahim Uddin", "01711111111", "House 4, Road 2", "Dhaka"), 1, 1, 1,
                new StaffOrderViews.DeliveryPerson("dp.rafiq", true), null, request);
        var note = StaffOrderViews.CoordinationNoteEntry.of("Called", CONFIRMED, null);
        var withNotes = header.withNotes(List.of(note));
        assertThat(withNotes.cancellationRequest().notes()).containsExactly(note);
        assertThat(withNotes).usingRecursiveComparison().ignoringFields("cancellationRequest")
                .isEqualTo(header);
        assertThat(header.cancellationRequest().notes()).isEmpty();
    }

    private static StaffOrderViews.OrderDetail requested(String status, StaffOrderViews.CancellationRequest request) {
        var header = new StaffOrderViews.Header(ID, "MW-7K3Q-92XD", 9, false, status, "COD", PLACED,
                OrderHistoryViews.Summary.of(new BigDecimal("50"), BigDecimal.ZERO, new BigDecimal("17.25"),
                        new BigDecimal("67.25"), new BigDecimal("67.25")),
                new OrderHistoryViews.Delivery("Rahim Uddin", "01711111111", "House 4, Road 2", "Dhaka"), 1, 1, 1,
                new StaffOrderViews.DeliveryPerson("dp.rafiq", true), null, request);
        return StaffOrderViews.detail(header, List.of(line(false)), List.of(), List.of(), List.of(), List.of(),
                List.of(), List.of(), () -> false, null);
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

    private static StaffOrderViews.OrderDetail detail(String status) {
        return detail(status, List.of());
    }

    private static StaffOrderViews.OrderDetail detail(String status, List<StaffOrderViews.CollectionEntry> collections) {
        return detail(status, collections, List.of(), () -> false, null, null);
    }

    private static StaffOrderViews.OrderDetail detail(String status, List<StaffOrderViews.CollectionEntry> collections,
                                                      List<StaffOrderViews.RefundEntry> refunds,
                                                      java.util.function.BooleanSupplier excessOpened, UUID customer,
                                                      UUID viewer) {
        var header = new StaffOrderViews.Header(ID, "MW-7K3Q-92XD", 9, false, status, "COD", PLACED,
                OrderHistoryViews.Summary.of(new BigDecimal("50"), BigDecimal.ZERO, new BigDecimal("17.25"),
                        new BigDecimal("67.25"), new BigDecimal("67.25")),
                new OrderHistoryViews.Delivery("Rahim Uddin", "01711111111", "House 4, Road 2", "Dhaka"), 1, 1, 1,
                new StaffOrderViews.DeliveryPerson("dp.rafiq", true), customer, null);
        return StaffOrderViews.detail(header, List.of(line(false)), List.of(), List.of(), List.of(), collections,
                List.of(), refunds, excessOpened, viewer);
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
