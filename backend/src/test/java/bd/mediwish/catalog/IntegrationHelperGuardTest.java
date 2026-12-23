package bd.mediwish.catalog;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatIllegalArgumentException;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.Mockito.mock;

import java.time.Duration;
import java.time.Instant;
import java.time.LocalDate;
import java.util.ArrayList;
import java.util.HashSet;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.function.Consumer;
import java.util.stream.IntStream;
import java.util.stream.Stream;

import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.MethodSource;

import bd.mediwish.notification.OutgoingEmail;
import bd.mediwish.notification.OutgoingSms;
import bd.mediwish.notification.SendResult;
import tools.jackson.databind.json.JsonMapper;

/**
 * Holds only what would let an integration test pass wrongly: a helper check that accepts a leak or a wrong figure, a
 * counter or scan that says "none" without looking, and a fake provider that swallows a delivery. The helper checks are
 * one table of valid views, each corrupted field by field.
 */
class IntegrationHelperGuardTest {
    private static final JsonMapper JSON = JsonMapper.builder().build();
    /** Shared on purpose: every filler manufacturer ends in it, as two probe manufacturers do. */
    private static final String SHARED_SUFFIX = "pharma";
    private static final Instant T0 = Instant.parse("2026-12-10T08:00:00.123456Z");
    private static final String KEY = "ABCDEFGHJKMNPQRSTVWX";
    private static final String OTHER = "0123456789ABCDEFGHJK";

    private static final Map<String, Consumer<Map<String, Object>>> CHECKS = Map.ofEntries(
            Map.entry("customer", RefundTestApi::customerPayment),
            Map.entry("customerOpen", RefundTestApi::customerPayment),
            Map.entry("staff", RefundTestApi::staffPayment), Map.entry("staffPending", RefundTestApi::staffPayment),
            Map.entry("payment", CodCollectionTestApi::expectPayment),
            Map.entry("unpaid", CodCollectionTestApi::expectPayment),
            Map.entry("cancellation", CancellationRequestTestApi::expectRequest),
            Map.entry("delivery", DispatchTestApi::expectDeliveryItem),
            Map.entry("outcome", DeliveryOutcomeTestApi::expectOutcomeItem),
            Map.entry("cards", MostSoldTestApi::expectPublic), Map.entry("ranking", MostSoldTestApi::expectStaff),
            Map.entry("report", ReportTestApi::expectReport), Map.entry("queues", WorkQueueTestApi::expectWorkQueues));

    private static final String DELIVERY = """
                    {"id":"5b0c1f0e-3d0b-4c58-9d3a-0d7a2f6f5a11","trackingNumber":"TRACKING","version":3,
                     "status":"OUT_FOR_DELIVERY","pickupAllowed":false,"recipientName":"R","mobile":"01700000000",
                     "addressLine":"H","city":"C","lines":[{"name":"N","saleUnit":"Box","quantity":1}],
                     "cashToCollect":"10.00","previousAttempt":{"at":"2026-12-13T06:00:00Z","note":"Closed"},
                     "cancellationRequested":false}""";
    private static final Map<String, String> VIEWS = Map.ofEntries(
            Map.entry("customer", """
                    {"payment":{"paid":"1040.00","refunded":"200.00","canRequestRefund":true,"refund":
                     {"state":"REFUNDED",
                     "amount":"200.00","reason":"Synthetic","decisionReason":null,"requestedAt":"2026-12-13T06:00:00Z",
                     "earlierRejectionReason":null,"refundedOn":"2026-12-13"}}}"""),
            Map.entry("customerOpen", """
                    {"payment":{"paid":"1040.00","refunded":"200.00","canRequestRefund":false,"refund":
                     {"state":"APPROVED",
                     "amount":"300.00","reason":"Synthetic","decisionReason":null,"requestedAt":"2026-12-13T06:00:00Z",
                     "earlierRejectionReason":null,"refundedOn":null}}}"""),
            Map.entry("staff", """
                    {"summary":{"total":"1040.00"},"payment":{"method":"COD","state":"COLLECTED","payable":"1040.00",
                     "collected":"1100.00","excess":"60.00","collections":[],"refunded":"60.00","openRefund":"100.00",
                     "refundable":"940.00","minApproval":"0.01","ownOrder":false,"refunds":[
                      {"id":"a","source":"COLLECTION_EXCESS","state":"COMPLETED","requestedAmount":"60.00",
                       "customerReason":null,"requestedAt":"2026-12-13T06:00:00Z","approvedAmount":"60.00",
                       "decisionReason":"Synthetic","decidedBy":"admin","decidedAt":"2026-12-13T07:00:00Z","refund":
                        {"amount":"60.00","refundedOn":"2026-12-14","reference":"R1","note":null,"recordedBy":"admin",
                         "recordedAt":"2026-12-13T18:30:00Z"}},
                      {"id":"b","source":"CUSTOMER","state":"APPROVED","requestedAmount":"100.00",
                       "customerReason":"Synthetic","requestedAt":"2026-12-13T08:00:00Z","approvedAmount":"100.00",
                       "decisionReason":"Synthetic","decidedBy":"admin","decidedAt":"2026-12-13T09:00:00Z","refund":
                        null}]}}"""),
            Map.entry("staffPending", """
                    {"summary":{"total":"1040.00"},"payment":{"method":"COD","state":"COLLECTED","payable":"1040.00",
                     "collected":"1044.00","excess":"4.00","collections":[],"refunded":"0.00","openRefund":"1040.00",
                     "refundable":"4.00","minApproval":"4.00","ownOrder":false,"refunds":[
                      {"id":"a","source":"CUSTOMER","state":"PENDING_REVIEW","requestedAmount":"1040.00",
                       "customerReason":"Synthetic","requestedAt":"2026-12-13T06:00:00Z","approvedAmount":null,
                       "decisionReason":null,"decidedBy":null,"decidedAt":null,"refund":null}]}}"""),
            Map.entry("payment", """
                    {"summary":{"total":"300.00"},"payment":{"method":"COD","state":"COLLECTED","payable":"300.00",
                     "collected":"320.00","excess":"20.00","collections":[
                      {"amount":"320.00","collectedAt":"2026-12-13T05:00:00Z","recordedAt":"2026-12-13T06:00:00Z",
                       "actor":"a","note":null,"voidedAt":"2026-12-13T07:00:00Z","voidedBy":"a","voidReason":"Typo"},
                      {"amount":"320.00","collectedAt":"2026-12-13T05:00:00Z","recordedAt":"2026-12-13T07:00:00Z",
                       "actor":"a","note":null,"voidedAt":null,"voidedBy":null,"voidReason":null}],
                     "refunded":"0.00","openRefund":"0.00","refundable":"320.00","minApproval":null,"ownOrder":false,
                     "refunds":[]}}"""),
            Map.entry("unpaid", """
                    {"summary":{"total":"300.00"},"payment":{"method":"COD","state":"NOT_COLLECTED","payable":"300.00",
                     "collected":"0.00","excess":"0.00","collections":[],"refunded":"0.00","openRefund":"0.00",
                     "refundable":"0.00","minApproval":null,"ownOrder":false,"refunds":[]}}"""),
            Map.entry("cancellation", """
                    {"status":"OUT_FOR_DELIVERY","cancellationRequest":{"reason":"CUSTOMER_REQUEST","note":"Synthetic",
                     "at":"2026-12-13T06:00:00Z","actor":"a","outcome":null,"notes":[
                      {"note":"One","at":"2026-12-13T07:00:00Z","actor":"a"},
                      {"note":"Two","at":"2026-12-13T08:00:00Z","actor":"a"}]}}"""),
            Map.entry("outcome", DELIVERY), Map.entry("delivery", DELIVERY),
            Map.entry("cards", """
                    {"items":[
                     {"id":"a","name":"A","genericName":null,"saleUnit":"Box","image":null,"price":
                      {"sellingPrice":"1.00","mrp":null,"price":"1.00","saving":"0.00","discount":null}},
                     {"id":"b","name":"B","genericName":null,"saleUnit":"Box","image":null,"price":
                      {"sellingPrice":"1.00","mrp":null,"price":"1.00","saving":"0.00","discount":null}}]}"""),
            Map.entry("ranking", """
                    {"calculatedAt":"2026-12-13T06:00:00Z","windowStart":"2026-11-13","windowEnd":"2026-12-12","items":[
                     {"productId":"a","name":"A","saleUnit":"Box","units":5},
                     {"productId":"b","name":"B","saleUnit":"Box","units":4}]}"""),
            Map.entry("report", """
                    {"period":"CUSTOM","from":"2026-01-05","to":"2026-01-06","timezone":"Asia/Dhaka",
                     "asOf":"2026-12-13T06:00:00Z","ordersPlaced":2,"originalOrderValue":"100.00","collected":"80.00",
                     "refunded":"30.00","netCollections":"50.00"}"""),
            Map.entry("queues", queues()));

    /** view | changes ("path=value", ";" between them; null is JSON null) | what the refusal says. */
    private static final String ROWS = """
            customer     | payment.refund.source=X                       | source
            customer     | payment.refunded=1040.01;payment.canRequestRefund=false | refunded at most paid
            customer     | payment.refund.amount=null                    | amount exactly when APPROVED or REFUNDED
            customer     | payment.refund.refundedOn=null                | refundedOn exactly when REFUNDED
            customer     | payment.refund.amount=200.01                  | a Refund at most the refunded figure
            customer     | payment.refund.decisionReason=X               | decisionReason exactly when REJECTED
            customer     | payment.refund.earlierRejectionReason=X       | "state"="REQUESTED"
            customer     | payment.refunded=1040.00                      | something left to refund
            customerOpen | payment.refund.amount=840.01                  | an approval at most paid - refunded
            customerOpen | payment.canRequestRefund=true                 | no open request
            staff        | payment.refunds.0.customerReason=X            | customer reason exactly for CUSTOMER
            staff        | payment.refunds.0.decidedAt=null              | decided exactly when not pending
            staff        | payment.refunds.0.decisionReason=null         | decision reason exactly when
            staff        | payment.refunds.0.approvedAmount=59.99        | refund.amount at most approvedAmount
            staff        | payment.refunds.0.approvedAmount=60.01        | a short Refund carries its note
            staff        | payment.refunds.0.refund.refundedOn=2026-12-15 | refundedOn not after the Dhaka date
            staff        | payment.refunds.0.state=APPROVED;payment.refunds.1.state=REJECTED;\
            payment.refunds.1.approvedAmount=null;payment.openRefund=60.00;payment.refundable=980.00 \
            | refund exactly when COMPLETED
            staff        | payment.refunded=59.99;payment.refundable=940.01 | refunded is the sum of the Refunds
            staff        | payment.collected=50.00;payment.refundable=0.00 | refunded at most collected
            staff        | payment.openRefund=0.00                       | openRefund (5.2)
            staff        | payment.refundable=940.01                     | refundable (5.2)
            staff        | payment.minApproval=60.00                     | the record floor (D5)
            staffPending | payment.minApproval=3.00                      | the unreturned excess (D12)
            staffPending | payment.refunds.0.approvedAmount=1040.00      | approved amount exactly when
            staffPending | payment.refunds.0.state=REJECTED;payment.refunds.0.decisionReason=X;\
            payment.refunds.0.decidedAt=2026-12-13T07:00:00Z;payment.openRefund=0.00;payment.refundable=1044.00 \
            | minApproval without an open entry
            staffPending | payment.refunds.0.state=WITHDRAWN;payment.refunds.0.decidedAt=2026-12-13T07:00:00Z;\
            payment.openRefund=0.00;payment.refundable=1044.00;payment.minApproval=null | "COLLECTION_EXCESS"
            staffPending | payment.refunds.+=0                           | at most one open request
            unpaid       | payment.requestId=X                           | requestId
            unpaid       | payment.collected=10.00                       | "collected"="0.00"
            payment      | payment.collected=319.00                      | "collected"="320.00"
            payment      | payment.excess=0.00                           | "excess"="20.00"
            payment      | payment.collections.0.recordedAt=2026-12-13T07:00:01Z | entries are oldest first
            payment      | payment.collections.0.voidReason=null         | Expecting not blank
            payment      | payment.collections.1.voidedBy=a              | expected: null
            payment      | payment.collections.0.voidedAt=null;payment.collections.0.voidedBy=null;\
            payment.collections.0.voidReason=null | at most one active entry
            cancellation | cancellationRequest.requestId=X               | requestId
            cancellation | status=READY_FOR_DELIVERY;cancellationRequest.outcome=RETURNED \
            | a request exists only after dispatch
            cancellation | cancellationRequest.outcome=DELIVERED         | expected: null
            cancellation | status=DELIVERED                              | expected: "DELIVERED"
            cancellation | status=RETURNED;cancellationRequest.outcome=DELIVERED | expected: "RETURNED"
            cancellation | cancellationRequest.notes.1.at=2026-12-13T06:59:59Z | notes are oldest first
            delivery     | customerId=X                                  | customerId
            delivery     | lines.0.unitPrice=1.00                        | unitPrice
            delivery     | pickupAllowed=true                            | expected: false
            delivery     | status=READY_FOR_DELIVERY;cancellationRequested=true | expected: false
            outcome      | previousAttempt.actor=X                       | actor
            outcome      | status=DELIVERED;cancellationRequested=true    | expected: false
            cards        | items.0.units=5                               | units
            cards        | items.1.id=a                                  | a Product is listed once
            ranking      | items.0.orderId=X                             | orderId
            ranking      | items.1.units=6                               | to be less than or equal to
            ranking      | calculatedAt=null;windowStart=null;windowEnd=null | Expecting empty
            ranking      | calculatedAt=null;windowEnd=null;items=[]     | window start set with calculatedAt
            ranking      | calculatedAt=null;windowStart=null;items=[]   | window end set with calculatedAt
            report       | customerId=X                                  | customerId
            report       | netCollections=80.00                          | netCollections is collected minus refunded
            queues       | queues.0.trackingNumber=X                     | trackingNumber
            queues       | deliveryLoad.people.0.userId=X                | userId
            queues       | deliveryLoad.people.0.ready=0                 | a listed person carries load
            queues       | queues.0.aging.0=3                            | aging sums to count
            queues       | queues.1.oldestSince=2026-12-13T06:00:00Z     | of an empty queue
            queues       | queues.0.oldestSince=null                     | PLACED oldestSince
            queues       | queues.9.oldestSince=2026-12-13T06:00:00Z     | MESSAGES is not aged
            queues       | queues.9.aging=[]                             | MESSAGES is not aged
            """;

    /** A fake worker: each pass makes one call for {@code callKey} and leaves the delivery as scripted. */
    private static final class FakeDriver implements NotificationTestApi.Driver {
        final List<String> requestedEvents = new ArrayList<>();
        final List<Integer> requestedOccurrences = new ArrayList<>();
        int events = 1;
        final List<ControlledNotificationProviders.Call> calls = new ArrayList<>();
        final List<String> states;
        final String callKey;
        int attempts;

        FakeDriver(String callKey, String... states) {
            this.callKey = callKey;
            this.states = List.of(states);
        }

        @Override public void runOnce(Instant at) {
            if (attempts < states.size() && (attempts == 0 || !at.isBefore(nextAfter(attempts)))) {
                attempts++;
                calls.add(new ControlledNotificationProviders.Call("SMS", callKey, "synthetic", null, "synthetic"));
            }
        }

        @Override public int events(String tracking, String eventType) { return events; }

        @Override public NotificationTestApi.Delivery delivery(String tracking, String eventType, int occurrence,
                                                               String channel) {
            requestedEvents.add(eventType);
            requestedOccurrences.add(occurrence);
            String state = states.get(attempts - 1);
            Instant next = state.equals("PENDING") ? nextAfter(attempts) : null;
            return new NotificationTestApi.Delivery(channel, KEY, state, attempts,
                    state.equals("PENDING") ? "PROVIDER_UNAVAILABLE" : "REJECTED", next, null);
        }

        private Instant nextAfter(int attempt) {
            Instant at = T0;
            for (int i = 1; i <= attempt; i++) at = at.plus(backoff(i));
            return at;
        }

        @Override public List<ControlledNotificationProviders.Call> calls() { return List.copyOf(calls); }

        @Override public int maxAttempts() { return 5; }

        @Override public Duration backoff(int attempt) { return Duration.ofSeconds(30L * attempt); }
    }

    // The controlled provider's state is static.
    @BeforeEach
    @AfterEach
    void reset() { ControlledNotificationProviders.reset(); }

    static Stream<String> corruptedViews() { return ROWS.lines(); }

    static Stream<String> views() { return VIEWS.keySet().stream().sorted(); }

    // U-42-F5: cash collection
    @ParameterizedTest
    @MethodSource("views")
    void theUnchangedViewIsAccepted(String view) { CHECKS.get(view).accept(read(view)); }

    // U-T1: cancellation requests; U-42-F5: cash collection; U-41-F5: delivery outcomes; E2E-49-05: Most Sold;
    // U-B8: reports
    @ParameterizedTest
    @MethodSource("corruptedViews")
    void aCorruptedViewIsRefused(String row) {
        String[] cells = row.split("\\|");
        var body = read(cells[0].strip());
        for (String change : cells[1].strip().split(";")) change(body, change);
        assertThatThrownBy(() -> CHECKS.get(cells[0].strip()).accept(body)).isInstanceOf(AssertionError.class)
                .hasMessageContaining(cells[2].strip());
    }

    /** U-T1: an account closure comparison over no Orders, or over a truncated time, would pass while proving nothing. */
    @Test
    void evidenceReadsRefuseAnEmptyListAndKeepNanoseconds() {
        assertThatThrownBy(() -> AccountClosureTestApi.requireEvidenceOrders(List.of(), false))
                .isInstanceOf(IllegalStateException.class);
        AccountClosureTestApi.requireEvidenceOrders(List.of(), true);
        AccountClosureTestApi.requireEvidenceOrders(List.of(UUID.randomUUID()), false);

        AccountClosureTestApi.assertMicrosecondPrecision("2026-12-16T10:15:30.123456Z");
        assertThatThrownBy(() -> AccountClosureTestApi.assertMicrosecondPrecision("2026-12-16T10:15:30.123456789Z"))
                .isInstanceOf(AssertionError.class);

        assertThat(AccountClosureTestApi.requestedAt(Map.of("requestedAt", "2026-12-16T10:15:30.123456789Z")))
                .isEqualTo(Instant.parse("2026-12-16T10:15:30.123456789Z"));
    }

    @Test
    void keysAreCollectedAtEveryDepth() {
        assertThat(DispatchTestApi.keys(Map.of("a", List.of(Map.of("b", Map.of("c", 1))), "d", "x")))
                .containsExactlyInAnyOrder("a", "b", "c", "d");
        assertThat(DispatchTestApi.FORBIDDEN_KEYS).doesNotContainAnyElementsOf(DispatchTestApi.ITEM_KEYS)
                .doesNotContainAnyElementsOf(DispatchTestApi.LINE_KEYS);
    }

    @Test
    void moneyTablesAreThoseNamedForRefundsCollectionsOrPayments() {
        assertThat(List.of("refunds", "cod_collections", "payment_attempts", "order_payments"))
                .allMatch(ManualReviewTestApi::moneyTable);
        assertThat(List.of("orders", "order_lines", "order_reviews", "outbox_events", "notification_deliveries"))
                .noneMatch(ManualReviewTestApi::moneyTable);
    }

    /** Filler rows must never match a probe query, or a relevance IT could pass or fail by accident. */
    @Test
    void fillerHoldsNoProbeWordAndItsLettersCannotSpellAnyRelevanceQuery() {
        String sql = SearchCatalogFixture.FILLER_SQL.toLowerCase(Locale.ROOT);
        var words = new HashSet<String>();
        for (var probe : SearchCatalogFixture.PROBES) words.addAll(SearchCatalogFixture.probeWords(probe));
        words.remove(SHARED_SUFFIX);
        assertThat(words).contains("napa", "paracetamol", "seclo", "omeprazole", "square", "thermometer");
        for (String word : words) assertThat(sql).as("probe word in filler SQL").doesNotContain(word);

        assertThat(SearchCatalogFixture.FILLER_SQL)
                .contains("'0123456789abcdef', '" + SearchCatalogFixture.FILLER_LETTERS + "'");
        var queries = List.of("napa", "nap", "napa ex", "ace", "nappa", "paracetmol", "thermomter", "seclu", "seclo",
                "omeprazol", "square", "montelukast", "wwwwvvvv");
        for (String query : queries) {
            assertThat(query.chars().anyMatch(c -> c != ' ' && SearchCatalogFixture.FILLER_LETTERS.indexOf(c) < 0))
                    .as("a relevance query needs a letter no filler word has").isTrue();
            assertThat(SHARED_SUFFIX).doesNotContain(query);
        }
    }

    // E2E-49-05
    @Test
    void theRunDriverRefusesAnEarlyOrRepeatedAsOf() {
        // no application behind it: a run the guard lets through fails on the missing application
        var driver = new MostSoldTestApi(mock(ReportTestApi.Stack.class));
        var early = MostSoldTestApi.T0.minus(Duration.ofMinutes(31)); // 02:59 Dhaka on D
        assertThatThrownBy(() -> driver.runAt(early)).as("02:59 is before run-at").isInstanceOf(AssertionError.class)
                .hasMessageContaining("at or after run-at");
        // a refused asOf is not recorded: the same refusal repeats instead of turning into a "used" refusal
        assertThatThrownBy(() -> driver.runAt(early)).isInstanceOf(AssertionError.class)
                .hasMessageContaining("at or after run-at");

        var once = MostSoldTestApi.at(1);
        // the first attempt is accepted by the guard and only then fails for want of an application
        assertThatThrownBy(() -> driver.runAt(once)).isNotInstanceOf(AssertionError.class);
        assertThatThrownBy(() -> driver.runAt(once)).as("repeat of runAt").isInstanceOf(AssertionError.class)
                .hasMessageContaining("already used");
        assertThatThrownBy(() -> driver.countedRunAt(once)).as("repeat through the counted driver")
                .isInstanceOf(AssertionError.class).hasMessageContaining("already used");
        var raw = MostSoldTestApi.at(2);
        assertThatThrownBy(() -> driver.runIfDueRaw(raw)).isNotInstanceOf(AssertionError.class);
        assertThatThrownBy(() -> driver.runAt(raw)).as("runIfDueRaw records its asOf").isInstanceOf(AssertionError.class)
                .hasMessageContaining("already used");
        assertThatThrownBy(() -> driver.runIfDueRaw(raw)).as("the raw driver never refuses a repeat")
                .isNotInstanceOf(AssertionError.class);
    }

    /** Only an {@code AssertionError} enters the guard's catch, so it must come out as the same instance. */
    @Test
    void theMidnightGuardPassesOnAFailure() throws Exception {
        var seen = new ArrayList<LocalDate>();
        RefundTestApi.withinDhakaDay(seen::add);
        assertThat(seen).singleElement().isIn(RefundTestApi.dhakaToday(), RefundTestApi.dhakaToday().minusDays(1));

        var failed = new AssertionError("x");
        assertThatThrownBy(() -> RefundTestApi.withinDhakaDay(today -> { throw failed; })).isSameAs(failed);
        assertThatThrownBy(() -> RefundTestApi.withinDhakaDay(today -> { throw new IllegalStateException("x"); }))
                .isInstanceOf(IllegalStateException.class);
    }

    // U-B8
    @Test
    void reportsAreTheSameOnlyWhenNothingButAsOfDiffers() {
        var first = ReportTestApi.expectReport(read("report"));

        var later = read("report");
        later.put("asOf", "2026-12-16T04:41:08Z");
        assertThat(first.sameAs(ReportTestApi.expectReport(later))).isTrue();
        var period = read("report");
        period.put("period", "LAST_7_DAYS");
        assertThat(first.sameAs(ReportTestApi.expectReport(period))).as("another period").isFalse();
        var figure = read("report");
        figure.put("ordersPlaced", 3);
        assertThat(first.sameAs(ReportTestApi.expectReport(figure))).as("another figure").isFalse();
    }

    @Test
    void aDriveRefusesAnotherDeliveryOrAnUnnamedRepeat() throws Exception {
        var driver = new FakeDriver(KEY, "FAILED");
        driver.events = 2;
        NotificationTestApi.driveToTerminal(driver, "MW-ABCD-EFGH", "ORDER_OUT_FOR_DELIVERY", 2, "SMS", T0);
        assertThat(driver.requestedOccurrences).containsOnly(2);

        var repeated = new FakeDriver(KEY, "FAILED");
        repeated.events = 2;
        assertThatIllegalArgumentException().isThrownBy(() -> NotificationTestApi.driveToTerminal(repeated,
                "MW-ABCD-EFGH", "ORDER_OUT_FOR_DELIVERY", "SMS", T0)).withMessageContaining("occurrence");
        assertThat(repeated.calls).as("nothing driven").isEmpty();

        var single = new FakeDriver(KEY, "FAILED");
        NotificationTestApi.driveToTerminal(single, "MW-ABCD-EFGH", "ORDER_DELIVERED", "SMS", T0);
        assertThat(single.requestedOccurrences).containsOnly(1);

        NotificationTestApi.singleEvent(0, "ORDER_PLACED");
        NotificationTestApi.singleEvent(1, "ORDER_OUT_FOR_DELIVERY");
        assertThatIllegalArgumentException()
                .isThrownBy(() -> NotificationTestApi.singleEvent(2, "ORDER_DELIVERY_FAILED"))
                .withMessageContaining("ORDER_DELIVERY_FAILED");

        var foreign = new FakeDriver(OTHER, "FAILED");
        assertThatThrownBy(() -> NotificationTestApi.driveToTerminal(foreign, "MW-ABCD-EFGH",
                "ORDER_OUT_FOR_DELIVERY", "SMS", T0)).isInstanceOf(AssertionError.class)
                .hasMessageContaining("another delivery");
    }

    @Test
    void findAffectedFindsAnOrderOnTheLastPage() throws Exception {
        var pages = List.of(page(3, "MW-AAAA-AAA1", "MW-AAAA-AAA2"), page(3, "MW-AAAA-AAA3"));
        var read = new ArrayList<Integer>();
        NotificationTestApi.PageReader reader = n -> {
            read.add(n);
            if (n >= pages.size()) throw new AssertionError("read past the last page");
            return pages.get(n);
        };

        assertThat(NotificationTestApi.findAffected(reader, "MW-AAAA-AAA3")).isPresent();
        assertThat(read).containsExactly(0, 1);
        read.clear();
        assertThat(NotificationTestApi.findAffected(reader, "MW-ZZZZ-ZZZZ")).isEmpty();
        assertThat(read).containsExactly(0, 1);
    }

    @Test
    void theControlledProviderRecordsEveryCall() {
        ControlledNotificationProviders.script("SMS", ControlledNotificationProviders.UNAVAILABLE,
                ControlledNotificationProviders.REJECT);
        ControlledNotificationProviders.script("EMAIL", ControlledNotificationProviders.UNKNOWN);

        assertThat(sms("KEY1")).isInstanceOf(SendResult.Unavailable.class);
        assertThat(email("KEY2")).isInstanceOf(SendResult.Unknown.class);
        assertThat(sms("KEY1")).isInstanceOf(SendResult.Rejected.class);
        assertThat(sms("KEY1")).isInstanceOf(SendResult.Accepted.class);
        assertThat(email("KEY2")).isInstanceOf(SendResult.Accepted.class);

        var sms = new ControlledNotificationProviders.Call("SMS", "KEY1", "01700000001", null, "Synthetic text");
        var email = new ControlledNotificationProviders.Call("EMAIL", "KEY2", "someone@example.test",
                "Synthetic subject", "Synthetic body");
        assertThat(ControlledNotificationProviders.calls()).containsExactly(sms, email, sms, sms, email);
        assertThat(ControlledNotificationProviders.calls("KEY2")).containsExactly(email, email);

        ControlledNotificationProviders.script("SMS", ControlledNotificationProviders.THROW);
        assertThatThrownBy(() -> sms("KEY3")).isInstanceOf(RuntimeException.class);
        assertThat(ControlledNotificationProviders.calls("KEY3")).as("a throwing call is still recorded").hasSize(1);

        ControlledNotificationProviders.script("SMS", ControlledNotificationProviders.REJECT);
        ControlledNotificationProviders.reset();
        assertThat(ControlledNotificationProviders.calls()).isEmpty();
        assertThat(sms("KEY1")).as("reset clears scripts").isInstanceOf(SendResult.Accepted.class);

        var recordedBeforeCallback = new AtomicInteger(-1);
        ControlledNotificationProviders.script("SMS", ControlledNotificationProviders.runAfterReceipt(
                () -> recordedBeforeCallback.set(ControlledNotificationProviders.calls().size())));
        assertThat(sms("KEY1")).isInstanceOf(SendResult.Accepted.class);
        assertThat(recordedBeforeCallback).as("the callback sees its own call").hasValue(2);
    }

    @Test
    void aHoldWaitsUntilReleased() throws Exception {
        ControlledNotificationProviders.script("SMS", ControlledNotificationProviders.HOLD,
                ControlledNotificationProviders.HOLD);
        var first = CompletableFuture.supplyAsync(() -> sms("KEY1"));
        assertThat(ControlledNotificationProviders.awaitHeld(Duration.ofSeconds(5))).isTrue();
        assertThat(ControlledNotificationProviders.calls()).hasSize(1);
        assertThat(first).isNotDone();
        ControlledNotificationProviders.release();
        assertThat(first.get(5, TimeUnit.SECONDS)).isInstanceOf(SendResult.Accepted.class);
        assertThat(CompletableFuture.supplyAsync(() -> sms("KEY1")).get(2, TimeUnit.SECONDS))
                .as("a later hold passes once released").isInstanceOf(SendResult.Accepted.class);

        ControlledNotificationProviders.reset();
        ControlledNotificationProviders.script("SMS",
                ControlledNotificationProviders.holdThen(ControlledNotificationProviders.REJECT));
        var held = CompletableFuture.supplyAsync(() -> sms("KEY1"));
        assertThat(ControlledNotificationProviders.awaitHeld(Duration.ofSeconds(5))).isTrue();
        assertThat(held).isNotDone();
        ControlledNotificationProviders.release();
        assertThat(held.get(5, TimeUnit.SECONDS)).isInstanceOf(SendResult.Rejected.class);
    }

    @Test
    void theWindowExcludesAnInstantBeforeItsStart() {
        var window = new NotificationTestApi.Window(T0, T0.plusSeconds(1));
        assertThat(window.contains(T0.minusNanos(1000))).isFalse();
        assertThat(window.contains(T0)).isTrue();
        assertThat(window.contains(T0.plusSeconds(1))).isTrue();
        assertThat(NotificationTestApi.Window.ceiling(Instant.parse("2026-12-10T08:00:00.123456789Z")))
                .isEqualTo(Instant.parse("2026-12-10T08:00:00.123457Z"));
        assertThat(NotificationTestApi.Window.ceiling(T0)).isEqualTo(T0);
    }

    @Test
    void aTypoIsNeverTheWordItself() {
        String first = SearchCatalogFixture.word();
        assertThat(first).hasSize(10).matches("[" + SearchCatalogFixture.WORD_LETTERS + "]{10}");
        assertThat(SearchCatalogFixture.WORD_LETTERS).doesNotContain("q").doesNotContain("x").doesNotContain("z");
        assertThat(SearchCatalogFixture.word()).isNotEqualTo(first);
        String typo = SearchCatalogFixture.typo(first);
        assertThat(typo).hasSize(10).isNotEqualTo(first).startsWith(first.substring(0, 4))
                .endsWith(first.substring(5));
        assertThat(typo.charAt(4)).isEqualTo('x');
    }

    private static SendResult sms(String key) {
        return new ControlledNotificationProviders().controlledSmsGateway()
                .send(new OutgoingSms("01700000001", "Synthetic text", key));
    }

    private static SendResult email(String key) {
        return new ControlledNotificationProviders().controlledEmailTransport()
                .send(new OutgoingEmail("someone@example.test", "Synthetic subject", "Synthetic body", key));
    }

    private static Map<String, Object> page(long total, String... trackings) {
        var items = new ArrayList<Map<String, Object>>();
        for (String tracking : trackings) items.add(Map.of("trackingNumber", tracking));
        return Map.of("items", items, "page", 0, "size", 20, "totalItems", (int) total);
    }

    @SuppressWarnings("unchecked")
    private static Map<String, Object> read(String view) {
        return JSON.readValue(VIEWS.get(view).replace("TRACKING", "MW-ABCD-EFGH"), Map.class);
    }

    /** Sets one value by path; "+=0" appends a copy of entry 0; null, true, false, [] and digits are JSON. */
    @SuppressWarnings("unchecked")
    private static void change(Map<String, Object> body, String change) {
        int equals = change.indexOf('=');
        String[] path = change.substring(0, equals).split("\\.");
        String text = change.substring(equals + 1);
        Object value = text.matches("null|true|false|\\[]|[0-9]+") ? JSON.readValue(text, Object.class) : text;
        Object at = body;
        for (int i = 0; i < path.length - 1; i++) {
            at = at instanceof List<?> list ? list.get(Integer.parseInt(path[i]))
                    : ((Map<String, Object>) at).get(path[i]);
        }
        String last = path[path.length - 1];
        if (at instanceof Map<?, ?>) ((Map<String, Object>) at).put(last, value);
        else if (last.equals("+")) ((List<Object>) at).add(((List<Object>) at).getFirst());
        else ((List<Object>) at).set(Integer.parseInt(last), value);
    }

    private static String queues() {
        return "{\"asOf\":\"2026-12-13T06:00:00Z\",\"agingBoundaryHours\":[24,48],\"queues\":["
                + String.join(",", IntStream.range(0, 10).mapToObj(i -> "{\"queue\":\"" + WorkQueueTestApi.QUEUES.get(i)
                        + (i == 0 ? "\",\"count\":2,\"oldestSince\":\"2026-12-13T05:00:00Z\",\"aging\":[2,0,0]}"
                        : i == 9 ? "\",\"count\":1,\"oldestSince\":null,\"aging\":null}"
                        : "\",\"count\":0,\"oldestSince\":null,\"aging\":[0,0,0]}")).toList())
                + "],\"deliveryLoad\":{\"people\":[{\"username\":\"a\",\"ready\":1,\"out\":0}],\"totalPeople\":1}}";
    }
}
