package bd.mediwish.catalog;

import bd.mediwish.testsupport.TestApplication;
import bd.mediwish.testsupport.TestDatabase;
import liquibase.Contexts;
import liquibase.LabelExpression;
import liquibase.Liquibase;
import liquibase.database.DatabaseFactory;
import liquibase.database.jvm.JdbcConnection;
import liquibase.resource.ClassLoaderResourceAccessor;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Tag;
import org.junit.jupiter.api.Test;

import java.sql.SQLException;
import java.time.Instant;
import java.util.HashMap;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.ThreadLocalRandom;

import static bd.mediwish.catalog.DiscountTestApi.items;
import static bd.mediwish.catalog.NotificationTestApi.seedCustomer;
import static bd.mediwish.catalog.NotificationTestApi.seedOrder;
import static bd.mediwish.catalog.NotificationTestApi.t0;
import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

/**
 * Ticket 26 IT-26-07: changeset {@code 026-notification-deliveries} on an empty schema and as an upgrade from 025 with
 * legacy intents, every named constraint and index, and an unsupported event type that fan-out never selects.
 */
@Tag("integration")
@Tag("migration")
class OrderNotificationMigrationIT {
    private static final String CHANGESET = "026-notification-deliveries";
    private static final String KEY_SYMBOLS = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";

    @BeforeEach
    void resetProviders() { ControlledNotificationProviders.reset(); }

    // IT-26-07 empty schema
    @Test
    @DisplayName("IT-26-07 the full changelog installs on an empty schema and a rerun is a no-op")
    void theFullChangelogInstallsAndARerunIsANoOp() throws Exception {
        try (var db = TestDatabase.create()) {
            migrate(db, false);
            assertThat(db.single("SELECT count(*) FROM databasechangelog WHERE id = ?", Long.class, CHANGESET)).isOne();
            assertThat(db.single("SELECT count(*) FROM notification_deliveries", Long.class)).isZero();
            long applied = db.single("SELECT count(*) FROM databasechangelog", Long.class);
            migrate(db, false);
            assertThat(db.single("SELECT count(*) FROM databasechangelog", Long.class)).isEqualTo(applied);
        }
    }

    // IT-26-07 upgrade from 025
    @Test
    @DisplayName("IT-26-07 an upgrade from 025 keeps every row and delivers each legacy intent once")
    void anUpgradeFrom025KeepsEveryRowAndDeliversLegacyIntentsOnce() throws Exception {
        try (var db = TestDatabase.create()) {
            migrate(db, true);
            assertThat(db.single("SELECT count(*) FROM information_schema.tables WHERE table_schema = ? "
                    + "AND table_name = 'notification_deliveries'", Long.class, db.schema())).isZero();
            UUID customer = seedCustomer(db, "legacy." + PublicCatalogIT.token() + "@example.test");
            db.update("INSERT INTO saved_addresses(user_id, id, label, recipient_name, mobile, address_line, city, "
                    + "is_default, version, created_at, updated_at) VALUES (?, ?, 'Home', 'Recipient', '01700000002', "
                    + "'House 1', 'City', true, 0, now(), now())", customer, UUID.randomUUID());
            String guest;
            String account;
            try (var connection = db.connect()) {
                guest = seedOrder(connection, null, t0());
                account = seedOrder(connection, customer, t0());
            }
            var tables = List.of("orders", "order_lines", "outbox_events", "users", "saved_addresses");
            var before = new HashMap<String, List<String>>();
            for (String table : tables) before.put(table, rows(db, table));
            var outboxColumns = outboxColumns(db);

            migrate(db, false);

            for (String table : tables) assertThat(rows(db, table)).as(table).isEqualTo(before.get(table));
            assertThat(db.single("SELECT count(*) FROM orders WHERE version <> 0", Long.class)).isZero();
            assertThat(db.query("SELECT guest_credential_version FROM orders", r -> r.getInt(1)))
                    .as("Ticket 30 changeset 027 gives existing Orders version 1").containsExactly(1, 1);
            // Ticket 35: still payload-free: only the refund request link is added (changeset 035), null on every
            // pre-existing row.
            var withRefundLink = new java.util.ArrayList<>(outboxColumns);
            withRefundLink.add("refund_request_id uuid");
            assertThat(outboxColumns(db)).as("still payload-free: only the refund request link is added")
                    .isEqualTo(withRefundLink);
            assertThat(db.single("SELECT count(*) FROM outbox_events WHERE refund_request_id IS NOT NULL", Long.class))
                    .isZero();

            try (var application = TestApplication.start(CatalogTestApi.applicationProperties(db.applicationProperties(),
                    3), MovableDiscountCalendar.class, ControlledNotificationProviders.class)) {
                application.bean(MovableDiscountCalendar.Calendar.class).set(DiscountTestApi.TODAY);
                String token = NotificationTestApi.signIn(application, db, "MODERATOR");
                for (String tracking : List.of(guest, account)) {
                    var status = NotificationTestApi.statusBody(
                            NotificationTestApi.statusResponse(application, token, tracking), tracking);
                    assertThat(NotificationTestApi.event(status)).containsEntry("state", "QUEUED")
                            .containsEntry("deliveries", List.of());
                }

                NotificationTestApi.runOnce(application, t0());
            }
            assertThat(NotificationTestApi.deliveries(db, guest)).extracting(NotificationTestApi.Delivery::channel)
                    .containsExactly("SMS");
            assertThat(NotificationTestApi.deliveries(db, account)).extracting(NotificationTestApi.Delivery::channel)
                    .containsExactly("SMS", "EMAIL");
            for (String tracking : List.of(guest, account)) {
                assertThat(NotificationTestApi.deliveries(db, tracking)).extracting(NotificationTestApi.Delivery::state)
                        .containsOnly("SENT");
            }
            var calls = ControlledNotificationProviders.calls();
            assertThat(calls).hasSize(3);
            assertThat(calls).extracting(ControlledNotificationProviders.Call::dedupeKey).doesNotHaveDuplicates();
            for (String table : List.of("orders", "order_lines", "outbox_events")) {
                assertThat(rows(db, table)).as("%s after processing", table).isEqualTo(before.get(table));
            }
        }
    }

    // IT-26-07 constraints by name
    @Test
    @DisplayName("IT-26-07 every named constraint and index of notification_deliveries holds")
    void everyNamedConstraintAndIndexHolds() throws Exception {
        try (var db = TestDatabase.create()) {
            migrate(db, false);
            String event = event(db);
            String otherEvent = event(db);
            var valid = delivery(event);
            insert(db, valid);

            failure(db, with(valid, Map.of()), "23505", "uk_notification_deliveries_event_channel");
            failure(db, with(valid, Map.of("channel", "'EMAIL'", "dedupe_key", valid.get("dedupe_key"))), "23505",
                    "uk_notification_deliveries_key");
            failure(db, with(valid, Map.of("outbox_event_id", "'" + UUID.randomUUID() + "'")), "23503",
                    "notification_deliveries_outbox_event_id_fkey");
            assertThat(db.single("SELECT confupdtype::text || confdeltype::text FROM pg_constraint c "
                    + "JOIN pg_class t ON t.oid = c.conrelid JOIN pg_namespace n ON n.oid = t.relnamespace "
                    + "JOIN pg_class r ON r.oid = c.confrelid AND r.relname = 'outbox_events' "
                    + "WHERE n.nspname = ? AND t.relname = 'notification_deliveries' AND c.contype = 'f'", String.class,
                    db.schema())).as("NO ACTION on update and delete").isEqualTo("aa");
            assertThatThrownBy(() -> db.update("DELETE FROM outbox_events WHERE id = " + event))
                    .isInstanceOf(SQLException.class)
                    .satisfies(e -> assertThat(((SQLException) e).getSQLState()).isEqualTo("23503"));

            var other = delivery(otherEvent);
            failure(db, with(other, Map.of("channel", "'PUSH'")), "23514", "ck_notification_deliveries_channel");
            failure(db, with(other, Map.of("dedupe_key", "'" + "I".repeat(20) + "'")), "23514",
                    "ck_notification_deliveries_key");
            failure(db, with(other, Map.of("attempts", "-1")), "23514", "ck_notification_deliveries_attempts");
            failure(db, with(other, Map.of("outcome", "'TIMEOUT'")), "23514", "ck_notification_deliveries_outcome");
            for (String outcome : List.of("REJECTED", "NO_RECIPIENT", "LOCAL_FAILURE", "PROVIDER_UNAVAILABLE",
                    "PROVIDER_UNKNOWN", "INTERRUPTED")) {
                assertThat(db.update("UPDATE notification_deliveries SET outcome = ? WHERE id = " + valid.get("id"),
                        outcome)).as(outcome).isOne();
            }
            failure(db, with(other, Map.of("state", "'SENT'")), "23514", "ck_notification_deliveries_shape");
            failure(db, with(other, Map.of("state", "'SENDING'", "next_attempt_at", "NULL",
                    "claimed_until", "now()")), "23514", "ck_notification_deliveries_shape");   // attempts 0
            failure(db, with(other, Map.of("state", "'UNKNOWN'", "next_attempt_at", "NULL", "attempts", "5",
                    "outcome", "'PROVIDER_UNAVAILABLE'")), "23514", "ck_notification_deliveries_shape");
            failure(db, with(other, Map.of("state", "'FAILED'", "next_attempt_at", "NULL")), "23514",
                    "ck_notification_deliveries_shape");
            // CHECKs run in name order, so the shape CHECK names any bad state first; without it the state CHECK does.
            db.update("ALTER TABLE notification_deliveries DROP CONSTRAINT ck_notification_deliveries_shape");
            failure(db, with(other, Map.of("state", "'DONE'")), "23514", "ck_notification_deliveries_state");

            var indexes = db.query("SELECT indexname, indexdef FROM pg_indexes WHERE schemaname = ? "
                    + "AND tablename = 'notification_deliveries'", row -> row.getString(1) + " " + row.getString(2),
                    db.schema());
            assertThat(indexes).anySatisfy(index -> assertThat(index).startsWith("ix_notification_deliveries_due ")
                    .contains("(next_attempt_at)", "'PENDING'"));
            assertThat(indexes).anySatisfy(index -> assertThat(index).startsWith("ix_notification_deliveries_lease ")
                    .contains("(claimed_until)", "'SENDING'"));
        }
    }

    // IT-26-07 unsupported event type
    @Test
    @DisplayName("IT-26-07 an unsupported event type is never fanned out and stays QUEUED")
    void anUnsupportedEventTypeStaysQueued() throws Exception {
        try (var api = DiscountTestApi.start(3, ControlledNotificationProviders.class)) {
            var notifications = new NotificationTestApi(new CheckoutApi(api));
            var moderator = api.actor("MODERATOR");
            var order = notifications.guestOrder();
            var db = api.database();
            db.update("ALTER TABLE outbox_events DROP CONSTRAINT ck_outbox_events_type, ADD CONSTRAINT "
                    + "ck_outbox_events_type CHECK (event_type IN ('ORDER_PLACED', 'TEST_UNSUPPORTED'))");
            UUID unsupported = UUID.randomUUID();
            db.update("INSERT INTO outbox_events(id, event_type, order_id, created_at) SELECT ?, 'TEST_UNSUPPORTED', id, "
                    + "now() FROM orders WHERE tracking_number = ?", unsupported, order.tracking());

            notifications.runOnce(t0());

            assertThat(db.single("SELECT count(*) FROM notification_deliveries WHERE outbox_event_id = ?", Long.class,
                    unsupported)).isZero();
            var events = items(NotificationTestApi.statusBody(notifications.statusResponse(moderator,
                    Map.of("trackingNumber", order.tracking())), order.tracking()), "events");
            assertThat(events).extracting(event -> event.get("type") + "/" + event.get("state"))
                    .containsExactlyInAnyOrder("ORDER_PLACED/PROCESSED", "TEST_UNSUPPORTED/QUEUED");
            assertThat(events).filteredOn(event -> "TEST_UNSUPPORTED".equals(event.get("type")))
                    .singleElement().satisfies(event -> assertThat(event).containsEntry("deliveries", List.of()));
            var sms = notifications.delivery(order.tracking(), "SMS");
            assertThat(sms.state()).isEqualTo("SENT");
            assertThat(ControlledNotificationProviders.calls()).extracting(ControlledNotificationProviders.Call::dedupeKey)
                    .containsExactly(sms.dedupeKey());
        }
    }

    /** One seeded Order's {@code ORDER_PLACED} outbox id, quoted for SQL. */
    private static String event(TestDatabase db) throws Exception {
        String tracking;
        try (var connection = db.connect()) {
            tracking = seedOrder(connection, null, Instant.now());
        }
        return "'" + db.single("SELECT e.id::text FROM outbox_events e JOIN orders o ON o.id = e.order_id "
                + "WHERE o.tracking_number = ?", String.class, tracking) + "'";
    }

    /** A valid fresh {@code PENDING} delivery row as SQL literals. */
    private static Map<String, String> delivery(String event) {
        var row = new LinkedHashMap<String, String>();
        row.put("id", "'" + UUID.randomUUID() + "'");
        row.put("outbox_event_id", event);
        row.put("channel", "'SMS'");
        row.put("dedupe_key", key());
        row.put("state", "'PENDING'");
        row.put("attempts", "0");
        row.put("next_attempt_at", "now()");
        row.put("claimed_until", "NULL");
        row.put("outcome", "NULL");
        row.put("created_at", "now()");
        row.put("updated_at", "now()");
        return row;
    }

    /** A copy with a fresh id and dedupe key plus the changes, so only the changed values can fail. */
    private static Map<String, String> with(Map<String, String> base, Map<String, String> changes) {
        var row = new LinkedHashMap<>(base);
        row.put("id", "'" + UUID.randomUUID() + "'");
        row.put("dedupe_key", key());
        row.putAll(changes);
        return row;
    }

    private static String key() {
        var symbols = new StringBuilder("'");
        for (int i = 0; i < 20; i++) {
            symbols.append(KEY_SYMBOLS.charAt(ThreadLocalRandom.current().nextInt(KEY_SYMBOLS.length())));
        }
        return symbols.append('\'').toString();
    }

    private static void insert(TestDatabase db, Map<String, String> row) throws SQLException {
        db.update("INSERT INTO notification_deliveries(" + String.join(",", row.keySet()) + ") VALUES("
                + String.join(",", row.values()) + ")");
    }

    private static void failure(TestDatabase db, Map<String, String> row, String state, String constraint) {
        assertThatThrownBy(() -> insert(db, row)).as(constraint).isInstanceOf(SQLException.class).satisfies(e -> {
            assertThat(((SQLException) e).getSQLState()).isEqualTo(state);
            assertThat(e.getMessage()).contains(constraint);
        });
    }

    /** Every row as text, without the columns later changesets add to {@code orders}. */
    private static List<String> rows(TestDatabase db, String table) throws SQLException {
        // Every column except Ticket 30's guest_credential_version (changeset 027, after 026) and Ticket 34's
        // orders.version (changeset 034, 0 after the upgrade), Ticket 32's orders.guest_email (changeset 032, null) and
        // Ticket 37's orders.contents_revision (changeset 037, 1) and Ticket 40's three dispatch columns (changeset 040,
        // null), Ticket 39's orders.revision_number (changeset 039, 1) and Ticket 35's outbox_events.refund_request_id
        // (changeset 035, null) and Ticket 46's users.closure_requested_at (changeset 046, null); other tables have none
        // of these keys.
        return db.query("SELECT (to_jsonb(r) - 'guest_credential_version' - 'version' - 'guest_email' "
                + "- 'contents_revision' - 'delivery_person_user_id' - 'dispatched_contents_revision' - 'dispatched_at' "
                + "- 'revision_number' - 'refund_request_id' - 'closure_requested_at' - 'closed_at')::text AS row FROM "
                + table
                + " r ORDER BY row", r -> r.getString(1));
    }

    private static List<String> outboxColumns(TestDatabase db) throws SQLException {
        return db.query("SELECT column_name || ' ' || data_type FROM information_schema.columns WHERE table_schema = ? "
                + "AND table_name = 'outbox_events' ORDER BY ordinal_position", r -> r.getString(1), db.schema());
    }

    /** As {@code OrderMigrationIT}: {@code beforeChangeset} stops just before 026 by its own id. */
    private static void migrate(TestDatabase db, boolean beforeChangeset) throws Exception {
        try (var resources = new ClassLoaderResourceAccessor(); var connection = db.connect()) {
            var target = DatabaseFactory.getInstance().findCorrectDatabaseImplementation(new JdbcConnection(connection));
            target.setDefaultSchemaName(db.schema());
            target.setLiquibaseSchemaName(db.schema());
            try (var migrations = new Liquibase("db/changelog/db.changelog-master.yaml", resources, target)) {
                if (beforeChangeset) {
                    var changes = migrations.getDatabaseChangeLog().getChangeSets();
                    int index = 0;
                    while (index < changes.size() && !changes.get(index).getId().equals(CHANGESET)) index++;
                    assertThat(index).isLessThan(changes.size());
                    migrations.update(index, new Contexts(), new LabelExpression());
                } else migrations.update(new Contexts(), new LabelExpression());
            }
        }
    }
}
