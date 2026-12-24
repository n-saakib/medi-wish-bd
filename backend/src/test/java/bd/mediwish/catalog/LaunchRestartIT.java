package bd.mediwish.catalog;

import bd.mediwish.notification.NotificationEventTypes;
import org.junit.jupiter.api.AfterAll;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Tag;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.TestInstance;

import java.math.BigDecimal;
import java.net.http.HttpResponse;
import java.sql.SQLException;
import java.time.Duration;
import java.time.Instant;
import java.time.LocalDate;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.TimeZone;

import static bd.mediwish.catalog.ReportTestApi.dhakaDate;
import static bd.mediwish.testsupport.ApiAssertions.assertError;
import static org.assertj.core.api.Assertions.assertThat;

/**
 * Ticket 56 IT-56-01 (AC3; stories 25, 26, 34 to 42 and 50; implementation plan section 5) on real PostgreSQL 18: one
 * restart with an Order at every stage of the launch journey loses nothing. Eight Orders stand at Placed, approved after
 * review, revised, Ready, Out for Delivery, Failed, Delivered and uncollected, and collected with an approved unsent
 * refund, each with its notices unsent. After {@link ReportTestApi#restart()} (a new report calendar bean, so the date is
 * pinned again) the versions, the order, collection and refund rows, the Liquibase history and the report are the same;
 * replaying the original guest placement is {@code 200} with no password and adds no Order. Every Order is then finished
 * through the real routes: each command succeeds once, and the command sent with the pre-restart version is
 * {@code 409 STALE_UPDATE} after the change. Last, the test's own worker loop (one pass fans out at most
 * {@code batch-size} events and sends at most {@code batch-size} deliveries, so it takes several) sends every delivery
 * exactly once with the controlled provider, and one extra pass sends nothing. The recovery cases of each command stay in
 * the {@code *RecoveryIT} and {@code *ConcurrencyIT} files; this class adds no disconnect and no race.
 */
@Tag("integration")
@Tag("regression")
@Tag("recovery")
@DisplayName("IT-56-01 one restart with Orders at every stage (@cross-25-26, @cross-34-42, @cross-50-56)")
@TestInstance(TestInstance.Lifecycle.PER_CLASS)
class LaunchRestartIT {
    /** Tables whose rows an Order's journey writes; a restart must not change one of them. */
    private static final List<String> JOURNEY_TABLES = List.of("orders", "order_lines", "order_status_changes",
            "order_reviews", "order_assignments", "order_revisions", "order_revision_lines", "cod_collections",
            "refund_requests", "refunds", "outbox_events");
    private static final String REFUND_AMOUNT = "5.00";

    private TimeZone previousZone;
    private DiscountTestApi api;
    private ReportTestApi.Stack stack;

    @BeforeAll
    void start() throws Exception {
        previousZone = TimeZone.getDefault();
        TimeZone.setDefault(TimeZone.getTimeZone("UTC"));
        api = DiscountTestApi.start(15, MovableReportCalendar.class, ControlledNotificationProviders.class);
        stack = ReportTestApi.stack(api);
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

    /** One command of an Order's remaining journey; {@code send} issues it at the given Order version. */
    private record Command(String name, Sender send) {}

    @FunctionalInterface
    private interface Sender {
        HttpResponse<String> at(long version) throws Exception;
    }

    /** An Order at its stage before the restart: its id, its version then and the commands that finish it. */
    private record Flow(String stage, String id, long version, List<Command> commands) {}

    // IT-56-01
    @Test
    @DisplayName("IT-56-01 a restart keeps every Order, collection, refund, migration and figure; each Order finishes once; every notice is sent once")
    void aRestartKeepsEveryStageAndEveryOrderFinishes() throws Exception {
        var notifications = stack.notifications();
        var customer = notifications.customer(false).actor();   // no email: every event has one SMS delivery
        var moderator = stack.moderator();
        var assignee = stack.assignee();
        var review = stack.review();
        var collections = stack.collections();

        // ---- 1. an Order at every stage, their notices unsent ----
        var guestPlaced = notifications.guestOrder();                                        // Placed
        String placed = review.orderId(guestPlaced.tracking());
        var approved = stack.dispatch().confirmed(DispatchTestApi.Kind.APPROVED, customer, moderator);
        var products = stack.revisions().revisionProducts();
        var revisedOrder = stack.revisions().threePackOrder(products, null);
        stack.revisions().revisedOrder(moderator, revisedOrder,
                OrderRevisionTestApi.to(stack.revisions().lineOf(revisedOrder.id(), products.pack()), 2));
        var readyOrder = stack.dispatch().readyOrder(DispatchTestApi.Kind.PLAIN, null, moderator, assignee).order();
        var outOrder = stack.outcomes().outOrder(DispatchTestApi.Kind.PLAIN, customer, moderator, assignee);
        var failedOrder = stack.outcomes().failedOrder(DispatchTestApi.Kind.PLAIN, null, moderator, assignee);
        var deliveredOrder = collections.deliveredOrder(DispatchTestApi.Kind.PLAIN, customer, moderator, assignee);
        var refundedOrder = stack.refunds().approvedRequest(customer, moderator, assignee, REFUND_AMOUNT);

        var ids = new LinkedHashMap<String, String>();
        ids.put("Placed", placed);
        ids.put("Approved after review", approved.id());
        ids.put("Revised", revisedOrder.id());
        ids.put("Ready", readyOrder.id());
        ids.put("Out for Delivery", outOrder.id());
        ids.put("Failed", failedOrder.id());
        ids.put("Delivered, uncollected", deliveredOrder.id());
        ids.put("Collected, refund approved and unsent", refundedOrder.id());
        assertThat(ids.values()).as("eight distinct Orders").doesNotHaveDuplicates().hasSize(8);
        assertThat(statuses()).extracting(row -> row.split("\\|")[1])
                .containsExactlyInAnyOrder("PLACED", "CONFIRMED", "PLACED", "READY_FOR_DELIVERY", "OUT_FOR_DELIVERY",
                        "FAILED_DELIVERY", "DELIVERED", "DELIVERED");
        assertThat(deliveryRows()).as("no notice is sent before the worker runs").isZero();
        assertThat(ControlledNotificationProviders.calls()).isEmpty();
        long notices = noticeEvents();
        assertThat(notices).as("unsent notices waiting").isPositive();

        // ---- 2. what the restart must not change ----
        LocalDate from = dhakaDate(Instant.now()).minusDays(1);
        LocalDate to = dhakaDate(Instant.now()).plusDays(1);
        var reportBefore = stack.reports().report(moderator, from, to);
        assertThat(reportBefore.figures().orders()).as("the report counts the eight Orders").isEqualTo(8);
        assertThat(reportBefore.figures().collected().signum()).as("one collection").isPositive();
        assertThat(reportBefore.figures().refunded()).as("an approved refund is not a Refund").isEqualByComparingTo("0");
        assertThat(reportBefore.figures()).isEqualTo(stack.reports().figures(from, to));
        var statusesBefore = statuses();
        var tablesBefore = journeyTables();
        var changelogBefore = changelog();
        assertThat(changelogBefore).as("the migration history is recorded").isNotEmpty();
        var versionsBefore = new LinkedHashMap<String, Long>();
        ids.forEach((stage, id) -> versionsBefore.put(stage, version(id)));
        var noticesBefore = notifications.rowCounts(guestPlaced.tracking());

        // ---- 3. one restart; the calendar is a new bean, so ReportTestApi pins the date again ----
        stack.reports().restart();
        var staff = api.actor("MODERATOR");                      // the restart may end earlier sessions: sign in again
        var owner = api.actor("ADMIN");
        var deliverer = stack.dispatch().signIn(assignee);

        // ---- 4. everything captured is unchanged ----
        assertThat(statuses()).isEqualTo(statusesBefore);
        assertThat(journeyTables()).as("order, collection, refund and notice rows").isEqualTo(tablesBefore);
        assertThat(changelog()).as("the same changesets with the same checksums").isEqualTo(changelogBefore);
        var reportAfter = stack.reports().report(staff, from, to);
        assertThat(reportAfter.sameAs(reportBefore)).as("the same figures after the restart").isTrue();
        assertThat(stack.reports().report(owner, from, to).sameAs(reportBefore)).isTrue();
        assertThat(deliveryRows()).as("the restart sent nothing").isZero();
        assertThat(ControlledNotificationProviders.calls()).isEmpty();
        var replay = CheckoutApi.placed(notifications.replay(guestPlaced), 200, false);
        assertThat(CheckoutApi.trackingNumber(replay)).as("the original Order again").isEqualTo(guestPlaced.tracking());
        assertThat(statuses()).as("the replay added no Order").isEqualTo(statusesBefore);
        assertThat(notifications.rowCounts(guestPlaced.tracking())).as("and no notice").isEqualTo(noticesBefore);
        notifications.assertOrderKept(guestPlaced);

        // ---- 5. every Order finishes: each command succeeds once, the pre-restart version is then stale ----
        String refundReference = RefundTestApi.syntheticRefundReference();
        var flows = new ArrayList<Flow>();
        flows.add(flow("Placed", placed, versionsBefore, confirm(staff, placed), ready(staff, assignee, placed),
                pickup(deliverer, placed), deliver(deliverer, placed), collect(staff, placed)));
        flows.add(flow("Approved after review", approved.id(), versionsBefore, ready(staff, assignee, approved.id()),
                pickup(deliverer, approved.id()), deliver(deliverer, approved.id()), collect(staff, approved.id())));
        flows.add(flow("Revised", revisedOrder.id(), versionsBefore, confirm(staff, revisedOrder.id()),
                ready(staff, assignee, revisedOrder.id()), pickup(deliverer, revisedOrder.id()),
                deliver(deliverer, revisedOrder.id()), collect(staff, revisedOrder.id())));
        flows.add(flow("Ready", readyOrder.id(), versionsBefore, pickup(deliverer, readyOrder.id()),
                deliver(deliverer, readyOrder.id()), collect(staff, readyOrder.id())));
        flows.add(flow("Out for Delivery", outOrder.id(), versionsBefore, deliver(deliverer, outOrder.id()),
                collect(staff, outOrder.id())));
        flows.add(flow("Failed", failedOrder.id(), versionsBefore, retry(staff, assignee, failedOrder.id()),
                deliver(deliverer, failedOrder.id()), collect(staff, failedOrder.id())));
        flows.add(flow("Delivered, uncollected", deliveredOrder.id(), versionsBefore, collect(staff, deliveredOrder.id())));
        flows.add(flow("Collected, refund approved and unsent", refundedOrder.id(), versionsBefore,
                refund(staff, refundedOrder.id(), refundReference)));
        for (var flow : flows) run(flow);

        assertThat(statuses().stream().map(row -> row.split("\\|")[1]).distinct().toList())
                .as("every Order ended Delivered").containsExactly("DELIVERED");
        assertThat(collectionRows()).as("one active collection for each Order").isEqualTo(8);
        assertThat(stack.refunds().completedSum(refundedOrder.id())).as("the approved refund was recorded once")
                .isEqualByComparingTo(REFUND_AMOUNT);
        var reportEnd = stack.reports().report(owner, from, to);
        BigDecimal payable = BigDecimal.ZERO;
        for (String id : ids.values()) payable = payable.add(collections.payable(id));
        assertThat(reportEnd.figures()).isEqualTo(stack.reports().figures(from, to));
        assertThat(reportEnd.figures().orders()).isEqualTo(8);
        assertThat(reportEnd.figures().collected()).as("every revised or original payable total").isEqualByComparingTo(payable);
        assertThat(reportEnd.figures().refunded()).isEqualByComparingTo(REFUND_AMOUNT);

        // ---- 6. the notices drain through the test's own loop, so the provider record is kept ----
        long events = noticeEvents();
        assertThat(events).as("more notices than one pass handles").isGreaterThan(notices);
        assertThat(deliveryRows()).as("nothing was sent before the loop").isZero();
        ControlledNotificationProviders.reset();
        Instant at = NotificationTestApi.t0().plus(Duration.ofDays(1));
        int passes = 0;
        while (notifications.openWork() > 0) {
            assertThat(++passes).as("worker passes until no notice work is open").isLessThanOrEqualTo(100);
            notifications.runOnce(at);
            at = at.plus(Duration.ofHours(2));                      // beyond the lease and the largest backoff
        }
        long deliveries = deliveryRows();
        assertThat(deliveries).as("one SMS delivery for each notice").isEqualTo(events);
        assertThat(deliveries).as("more than one pass worth").isGreaterThan(notifications.properties().batchSize());
        assertThat(passes).as("the loop needed several passes").isGreaterThan(1);
        var keys = api.database().query("SELECT dedupe_key::text FROM notification_deliveries ORDER BY 1",
                row -> row.getString(1));
        var sent = ControlledNotificationProviders.calls();
        assertThat(sent).extracting(ControlledNotificationProviders.Call::dedupeKey)
                .as("every dedupe key exactly once").containsExactlyInAnyOrderElementsOf(keys);
        assertThat(unsentDeliveries()).as("every delivery is SENT").isZero();
        notifications.runOnce(at);                                   // one extra pass
        assertThat(ControlledNotificationProviders.calls()).as("the extra pass sends nothing").hasSameSizeAs(sent);
        assertThat(notifications.openWork()).isZero();
    }

    // ---- the commands of the journey, at the version the caller gives ----

    private Command confirm(CatalogTestApi.Actor staff, String id) {
        return new Command("confirm", version -> stack.checkout().staffConfirm(staff, id, Map.of("version", version)));
    }

    private Command ready(CatalogTestApi.Actor staff, DispatchTestApi.Person assignee, String id) {
        return new Command("ready", version -> stack.dispatch().ready(staff, id, version, assignee.id()));
    }

    private Command pickup(CatalogTestApi.Actor deliverer, String id) {
        return new Command("pickup", version -> stack.dispatch().pickup(deliverer, id, version));
    }

    private Command deliver(CatalogTestApi.Actor deliverer, String id) {
        return new Command("delivered", version -> stack.outcomes().delivered(deliverer, id, version));
    }

    private Command retry(CatalogTestApi.Actor staff, DispatchTestApi.Person assignee, String id) {
        return new Command("retry", version -> stack.outcomes().retry(staff, id, version, assignee.id()));
    }

    private Command collect(CatalogTestApi.Actor staff, String id) {
        return new Command("collection", version -> {
            var collections = stack.collections();
            return collections.recordCollection(staff, id, version, collections.payable(id),
                    collections.deliveredMinute(id), null);
        });
    }

    private Command refund(CatalogTestApi.Actor staff, String id, String reference) {
        return new Command("refund record", version -> stack.refunds().recordRefund(staff, id,
                RefundTestApi.recordBody(version, REFUND_AMOUNT, RefundTestApi.dhakaToday().toString(), reference, null)));
    }

    private static Flow flow(String stage, String id, Map<String, Long> versions, Command... commands) {
        return new Flow(stage, id, versions.get(stage), List.of(commands));
    }

    /**
     * Sends each command at the Order's current version: {@code 200} with the version up by one. The first command is
     * sent at the pre-restart version, and sent again at it after the change: {@code 409 STALE_UPDATE}, nothing written.
     */
    private void run(Flow flow) throws Exception {
        long before = version(flow.id());
        assertThat(before).as("%s: the restart kept the version", flow.stage()).isEqualTo(flow.version());
        boolean first = true;
        for (var command : flow.commands()) {
            long current = version(flow.id());
            var answer = command.send().at(current);
            assertThat(answer.statusCode()).as("%s: %s succeeds", flow.stage(), command.name()).isEqualTo(200);
            assertThat(version(flow.id())).as("%s: %s moves the version once", flow.stage(), command.name())
                    .isEqualTo(current + 1);
            if (first) {
                var rows = journeyTables();
                assertError(command.send().at(flow.version()), 409, "STALE_UPDATE");
                assertThat(version(flow.id())).as("%s: the stale command changed nothing", flow.stage())
                        .isEqualTo(current + 1);
                assertThat(journeyTables()).as("%s: and wrote nothing", flow.stage()).isEqualTo(rows);
                first = false;
            }
        }
    }

    // ---- SQL readers ----

    private long version(String orderId) {
        try {
            return stack.review().version(orderId);
        } catch (SQLException failure) {
            throw new IllegalStateException(failure);
        }
    }

    /** {@code tracking|status|version} of every Order, in Tracking Number order. */
    private List<String> statuses() throws SQLException {
        return api.database().query("SELECT tracking_number || '|' || status || '|' || version FROM orders "
                + "ORDER BY tracking_number", row -> row.getString(1));
    }

    /** One content hash for each journey table: equal maps mean the same rows. */
    private Map<String, String> journeyTables() throws SQLException {
        var hashes = new LinkedHashMap<String, String>();
        for (String table : JOURNEY_TABLES) {
            hashes.put(table, api.database().single("SELECT md5(coalesce(string_agg(r::text, '|' ORDER BY r::text), '')) "
                    + "FROM " + table + " r", String.class));
        }
        return hashes;
    }

    private List<String> changelog() throws SQLException {
        return api.database().query("SELECT id || '|' || author || '|' || filename || '|' || orderexecuted || '|' || "
                + "coalesce(md5sum, '') FROM databasechangelog ORDER BY orderexecuted, id", row -> row.getString(1));
    }

    private long deliveryRows() throws SQLException {
        return api.database().single("SELECT count(*) FROM notification_deliveries", Long.class);
    }

    private long unsentDeliveries() throws SQLException {
        return api.database().single("SELECT count(*) FROM notification_deliveries WHERE state <> 'SENT'", Long.class);
    }

    /** Outbox events of a notification type: each has one SMS delivery once fanned out (no Customer here has an email). */
    private long noticeEvents() throws SQLException {
        return api.database().single("SELECT count(*) FROM outbox_events WHERE event_type IN ("
                + NotificationEventTypes.sqlList() + ")", Long.class);
    }

    private long collectionRows() throws SQLException {
        return api.database().single("SELECT count(DISTINCT order_id) FROM cod_collections WHERE voided_at IS NULL",
                Long.class);
    }
}
