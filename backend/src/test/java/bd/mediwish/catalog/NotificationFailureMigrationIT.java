package bd.mediwish.catalog;

import bd.mediwish.testsupport.TestApplication;
import bd.mediwish.testsupport.TestDatabase;
import liquibase.Contexts;
import liquibase.LabelExpression;
import liquibase.Liquibase;
import liquibase.database.DatabaseFactory;
import liquibase.database.jvm.JdbcConnection;
import liquibase.resource.ClassLoaderResourceAccessor;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Tag;
import org.junit.jupiter.api.Test;

import java.sql.SQLException;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.ThreadLocalRandom;

import static bd.mediwish.catalog.ControlledNotificationProviders.REJECT;
import static bd.mediwish.catalog.NotificationTestApi.message;
import static bd.mediwish.catalog.NotificationTestApi.triples;
import static bd.mediwish.catalog.NotificationTestApi.seedOrder;
import static bd.mediwish.catalog.NotificationTestApi.t0;
import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

/**
 * Ticket 52 IT-52-08 (AC6; C16; amended 2026-12-10 after Ticket 41): changeset {@code 052-notification-follow-up},
 * appended after {@code 041-delivery-outcomes}, adds the nullable {@code followed_up_at} and {@code followed_up_by} (a
 * {@code users} reference with {@code ON DELETE SET NULL}) and the check {@code ck_notification_deliveries_follow_up},
 * with no new index on {@code notification_deliveries} or {@code outbox_events}. An upgrade keeps every delivery row,
 * leaves both columns null and numbers repeated events 1, 2 and 1; a rerun is a no-op; deleting the user who followed
 * up keeps the time and leaves the Order off the failed list.
 */
@Tag("integration")
@Tag("migration")
class NotificationFailureMigrationIT {
    private static final String CHANGESET = "052-notification-follow-up";
    private static final String PREVIOUS = "041-delivery-outcomes";
    private static final String KEY_SYMBOLS = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";
    /** Every state and outcome the {@code 026} shape check allows, as {state, outcome, attempts, next, claim}. */
    private static final List<String[]> SHAPES = List.of(
            new String[]{"PENDING", "NULL", "0", "now()", "NULL"},
            new String[]{"PENDING", "'PROVIDER_UNAVAILABLE'", "1", "now() + interval '1 minute'", "NULL"},
            new String[]{"SENDING", "NULL", "1", "NULL", "now() + interval '1 minute'"},
            new String[]{"SENT", "NULL", "1", "NULL", "NULL"},
            new String[]{"FAILED", "'REJECTED'", "1", "NULL", "NULL"},
            new String[]{"FAILED", "'NO_RECIPIENT'", "0", "NULL", "NULL"},
            new String[]{"FAILED", "'LOCAL_FAILURE'", "1", "NULL", "NULL"},
            new String[]{"FAILED", "'PROVIDER_UNAVAILABLE'", "5", "NULL", "NULL"},
            new String[]{"UNKNOWN", "'PROVIDER_UNKNOWN'", "1", "NULL", "NULL"},
            new String[]{"UNKNOWN", "'INTERRUPTED'", "1", "NULL", "NULL"});

    @Test
    @DisplayName("IT-52-08 an empty install adds both columns, the reference, the check and no index; a rerun is a no-op")
    void anEmptyInstallAddsTheColumnsAndNoIndex() throws Exception {
        List<String> indexesAt041;
        try (var db = TestDatabase.create()) {
            migrate(db, true);
            indexesAt041 = indexes(db);
        }
        assertThat(indexesAt041).as("Ticket 41's outbox indexes").anySatisfy(index -> assertThat(index)
                .startsWith("CREATE UNIQUE INDEX uk_outbox_events_order ON outbox_events").contains("WHERE"))
                .anySatisfy(index -> assertThat(index)
                        .startsWith("CREATE INDEX ix_outbox_events_order ON outbox_events USING btree (order_id)"));
        try (var db = TestDatabase.create()) {
            migrate(db, false);
            assertThat(db.single("SELECT count(*) FROM databasechangelog WHERE id = ?", Long.class, CHANGESET)).isOne();
            assertThat(db.query("SELECT column_name || ' ' || data_type || ' ' || is_nullable FROM "
                    + "information_schema.columns WHERE table_schema = ? AND table_name = 'notification_deliveries' "
                    + "AND column_name LIKE 'followed_up_%' ORDER BY 1", row -> row.getString(1), db.schema()))
                    .containsExactly("followed_up_at timestamp with time zone YES", "followed_up_by uuid YES");
            assertThat(db.single("SELECT r.delete_rule || ' ' || u.table_name || '.' || u.column_name FROM "
                    + "information_schema.referential_constraints r JOIN information_schema.key_column_usage k "
                    + "ON k.constraint_name = r.constraint_name AND k.constraint_schema = r.constraint_schema "
                    + "JOIN information_schema.constraint_column_usage u ON u.constraint_name = r.constraint_name "
                    + "AND u.constraint_schema = r.constraint_schema WHERE r.constraint_schema = ? "
                    + "AND k.table_name = 'notification_deliveries' AND k.column_name = 'followed_up_by'",
                    String.class, db.schema())).isEqualTo("SET NULL users.id");
            assertThat(db.single("SELECT pg_get_constraintdef(c.oid) FROM pg_constraint c JOIN pg_namespace n "
                    + "ON n.oid = c.connamespace WHERE n.nspname = ? AND c.conname = 'ck_notification_deliveries_follow_up'",
                    String.class, db.schema())).contains("followed_up_by IS NULL").contains("followed_up_at IS NOT NULL");
            // 052 adds no index. Ticket 35's later 035 rebuilds uk_outbox_events_order with the refund types left out
            // of its predicate and adds uk_outbox_events_refund; Ticket 39's 039 rebuilds uk_outbox_events_order again
            // to also leave ORDER_REVISED out and Ticket 36's 036 (applied after 039) adds REFUND_COMPLETED to it;
            // every other index is as at 041.
            var latest = indexes(db);
            assertThat(latest.stream().filter(index -> !index.contains(" uk_outbox_events_")).toList())
                    .as("no new index").isEqualTo(indexesAt041.stream()
                            .filter(index -> !index.contains(" uk_outbox_events_order ")).toList());
            assertThat(latest).filteredOn(index -> index.contains(" uk_outbox_events_")).satisfiesExactly(
                    order -> assertThat(order).startsWith("CREATE UNIQUE INDEX uk_outbox_events_order ON outbox_events "
                            + "USING btree (order_id, event_type) WHERE").contains("'ORDER_OUT_FOR_DELIVERY'",
                            "'ORDER_DELIVERY_FAILED'", "'REFUND_REQUESTED'", "'REFUND_APPROVED'", "'REFUND_REJECTED'",
                            "'ORDER_REVISED'", "'REFUND_COMPLETED'"),
                    refund -> assertThat(refund).startsWith("CREATE UNIQUE INDEX uk_outbox_events_refund ON "
                            + "outbox_events USING btree (refund_request_id, event_type) WHERE")
                            .contains("refund_request_id IS NOT NULL"));

            long applied = db.single("SELECT count(*) FROM databasechangelog", Long.class);
            seedDeliveries(db);
            var before = snapshot(db);
            migrate(db, false);
            assertThat(db.single("SELECT count(*) FROM databasechangelog", Long.class)).isEqualTo(applied);
            assertThat(snapshot(db)).isEqualTo(before);
        }
    }

    @Test
    @DisplayName("IT-52-08 the check refuses a who without a when; a when alone and both together are allowed")
    void theCheckRefusesAWhoWithoutAWhen() throws Exception {
        try (var db = TestDatabase.create()) {
            migrate(db, false);
            UUID staff = user(db);
            String delivery = insertDelivery(db, event(db), "SMS", SHAPES.get(4));
            assertThatThrownBy(() -> db.update("UPDATE notification_deliveries SET followed_up_by = ? WHERE id = "
                    + delivery, staff)).isInstanceOf(SQLException.class).satisfies(e -> {
                assertThat(((SQLException) e).getSQLState()).isEqualTo("23514");
                assertThat(e.getMessage()).contains("ck_notification_deliveries_follow_up");
            });
            try (var connection = db.connect()) {
                connection.setAutoCommit(false);
                try (var statement = connection.createStatement()) {
                    statement.executeUpdate("UPDATE notification_deliveries SET followed_up_at = now() WHERE id = "
                            + delivery);
                    statement.executeUpdate("UPDATE notification_deliveries SET followed_up_at = now(), "
                            + "followed_up_by = '" + staff + "' WHERE id = " + delivery);
                } finally {
                    connection.rollback();
                }
            }
            assertThat(db.single("SELECT count(*) FROM notification_deliveries WHERE followed_up_at IS NOT NULL "
                    + "OR followed_up_by IS NOT NULL", Long.class)).isZero();
        }
    }

    @Test
    @DisplayName("IT-52-08 an upgrade from 041-delivery-outcomes keeps every delivery row, numbers repeated events")
    void anUpgradeKeepsEveryDeliveryRow() throws Exception {
        try (var db = TestDatabase.create()) {
            migrate(db, true);
            assertThat(db.single("SELECT id FROM databasechangelog ORDER BY orderexecuted DESC LIMIT 1", String.class))
                    .isEqualTo(PREVIOUS);
            assertThat(db.single("SELECT count(*) FROM information_schema.columns WHERE table_schema = ? "
                    + "AND table_name = 'notification_deliveries' AND column_name LIKE 'followed_up_%'", Long.class,
                    db.schema())).isZero();
            seedDeliveries(db);
            String repeated = repeatedEventsOrder(db);
            var before = snapshot(db);
            migrate(db, false);
            assertThat(snapshot(db)).as("rows unchanged apart from the new columns").isEqualTo(before);
            assertThat(db.single("SELECT count(*) FROM outbox_events WHERE refund_request_id IS NOT NULL", Long.class))
                    .as("Ticket 35: no pre-existing outbox row links a refund request").isZero();
            assertThat(db.single("SELECT count(*) FROM notification_deliveries WHERE followed_up_at IS NOT NULL "
                    + "OR followed_up_by IS NOT NULL", Long.class)).isZero();
            assertThat(db.single("SELECT count(DISTINCT e.order_id) FROM notification_deliveries d JOIN outbox_events e "
                    + "ON e.id = d.outbox_event_id WHERE d.state IN ('FAILED', 'UNKNOWN') AND d.followed_up_at IS NULL",
                    Long.class)).as("every failed Order still has an open failure").isEqualTo(7L);

            try (var application = TestApplication.start(CatalogTestApi.applicationProperties(
                    db.applicationProperties(), 3), MovableDiscountCalendar.class,
                    ControlledNotificationProviders.class)) {
                String token = NotificationTestApi.signIn(application, db, "MODERATOR");
                var headers = Map.of("Authorization", "Bearer " + token);
                UUID id = db.single("SELECT id FROM orders WHERE tracking_number = ?", UUID.class, repeated);
                var body = NotificationTestApi.messagesBody(application.send("GET",
                        NotificationTestApi.messagesPath(id), headers, null));
                assertThat(NotificationTestApi.tripleNames(body)).containsExactlyInAnyOrder("ORDER_PLACED/null#1",
                        "ORDER_OUT_FOR_DELIVERY/SMS#1", "ORDER_OUT_FOR_DELIVERY/SMS#2",
                        "ORDER_DELIVERY_FAILED/SMS#1");
                for (var item : DiscountTestApi.items(body, "items")) {
                    assertThat(item.get("followedUp")).isNull();
                }
                assertThat(NotificationTestApi.findAffected(page -> StaffOrderIT.queue(application.send("GET",
                        CheckoutApi.STAFF_ORDERS + "?messages=FAILED&page=" + page, headers, null)), repeated))
                        .as("the upgraded failed Order is listed").isPresent();
            }
        }
    }

    @Test
    @DisplayName("IT-52-08 deleting the user who followed up keeps the time, shows by null and keeps the Order delisted")
    void deletingTheFollowUpUserKeepsTheTime() throws Exception {
        try (var api = DiscountTestApi.start(3, ControlledNotificationProviders.class)) {
            var checkout = new CheckoutApi(api);
            var notifications = new NotificationTestApi(checkout);
            var dispatch = new DispatchTestApi(new ManualReviewTestApi(checkout));
            var reader = api.actor("MODERATOR");
            var staff = dispatch.person("MODERATOR");
            var order = notifications.guestOrder();
            UUID id = notifications.orderId(order.tracking());
            ControlledNotificationProviders.script("SMS", REJECT);
            notifications.runOnce(t0());
            notifications.followUp(staff.session(), id, triples("ORDER_PLACED/SMS"));
            var stored = notifications.storedFollowUp(order.tracking(), "ORDER_PLACED", "SMS");
            assertThat(stored.by()).isEqualTo(staff.id());

            api.database().update("WITH s AS (DELETE FROM user_sessions WHERE user_id = ?), "
                    + "r AS (DELETE FROM user_roles WHERE user_id = ?) DELETE FROM users WHERE id = ?",
                    staff.id(), staff.id(), staff.id());

            var after = notifications.storedFollowUp(order.tracking(), "ORDER_PLACED", "SMS");
            assertThat(after.by()).isNull();
            assertThat(after.at()).isEqualTo(stored.at());
            var followedUp = message(notifications.staffMessages(reader, id), "ORDER_PLACED", "SMS").get("followedUp");
            assertThat(followedUp).asInstanceOf(org.assertj.core.api.InstanceOfAssertFactories.MAP)
                    .containsEntry("by", null).containsKey("at");
            assertThat(notifications.listed(reader, order.tracking())).isFalse();
        } finally {
            ControlledNotificationProviders.reset();
        }
    }

    // ---- helpers ----

    /** One guest Order per delivery shape, its row on SMS. */
    private static void seedDeliveries(TestDatabase db) throws Exception {
        for (var shape : SHAPES) insertDelivery(db, event(db), "SMS", shape);
    }

    /**
     * A guest Order at the {@code 041} head holding two {@code ORDER_OUT_FOR_DELIVERY} and one
     * {@code ORDER_DELIVERY_FAILED} event (as a failed attempt and retry write them) in advancing time, each with a
     * refused SMS; its {@code ORDER_PLACED} event stays queued. Returns the Tracking Number.
     */
    private static String repeatedEventsOrder(TestDatabase db) throws Exception {
        String tracking;
        try (var connection = db.connect()) {
            tracking = seedOrder(connection, null, t0().minusSeconds(600));
        }
        int minutes = 3;
        for (String type : List.of("ORDER_OUT_FOR_DELIVERY", "ORDER_DELIVERY_FAILED", "ORDER_OUT_FOR_DELIVERY")) {
            String event = "'" + UUID.randomUUID() + "'";
            db.update("INSERT INTO outbox_events (id, event_type, order_id, created_at) SELECT " + event + ", '" + type
                    + "', id, now() - interval '" + minutes-- + " minutes' FROM orders WHERE tracking_number = ?",
                    tracking);
            insertDelivery(db, event, "SMS", SHAPES.get(4));
        }
        return tracking;
    }

    private static String insertDelivery(TestDatabase db, String event, String channel, String[] shape)
            throws SQLException {
        String id = "'" + UUID.randomUUID() + "'";
        db.update("INSERT INTO notification_deliveries (id, outbox_event_id, channel, dedupe_key, state, attempts, "
                + "next_attempt_at, claimed_until, outcome, created_at, updated_at) VALUES (" + id + ", " + event + ", '"
                + channel + "', " + key() + ", '" + shape[0] + "', " + shape[2] + ", " + shape[3] + ", " + shape[4]
                + ", " + shape[1] + ", now(), now())");
        return id;
    }

    /** One seeded guest Order's {@code ORDER_PLACED} outbox id, quoted for SQL. */
    private static String event(TestDatabase db) throws Exception {
        String tracking;
        try (var connection = db.connect()) {
            tracking = seedOrder(connection, null, t0());
        }
        return "'" + db.single("SELECT e.id::text FROM outbox_events e JOIN orders o ON o.id = e.order_id "
                + "WHERE o.tracking_number = ?", String.class, tracking) + "'";
    }

    private static List<String> indexes(TestDatabase db) throws SQLException {
        return db.query("SELECT indexdef FROM pg_indexes WHERE schemaname = ? "
                + "AND tablename IN ('notification_deliveries', 'outbox_events') ORDER BY 1",
                row -> row.getString(1).replace(db.schema() + ".", ""), db.schema());
    }

    /**
     * Delivery rows without the two new columns, then the Order-side rows ({@code orders} without Ticket 39's
     * {@code revision_number} and {@code outbox_events} without Ticket 35's {@code refund_request_id}, which changesets
     * 039 and 035 add as 1 and null, and {@code users} without Ticket 46's {@code closure_requested_at}, null from 046).
     */
    private static List<String> snapshot(TestDatabase db) throws SQLException {
        var rows = new ArrayList<>(db.query("SELECT (to_jsonb(d) - 'followed_up_at' - 'followed_up_by')::text "
                + "FROM notification_deliveries d ORDER BY 1", row -> row.getString(1)));
        for (String table : List.of("orders", "order_lines", "outbox_events", "users")) {
            rows.addAll(db.query("SELECT (to_jsonb(r) - 'revision_number' - 'refund_request_id' - 'closure_requested_at' - 'closed_at')::text FROM " + table
                    + " r ORDER BY 1", row -> table + "|" + row.getString(1)));
        }
        return rows;
    }

    private static UUID user(TestDatabase db) throws SQLException {
        UUID id = UUID.randomUUID();
        db.update("WITH u AS (INSERT INTO users(id, username, mobile, password_hash, created_at) "
                + "VALUES (?, ?, '01700000001', 'synthetic-verifier', now()) RETURNING id) "
                + "INSERT INTO user_roles(user_id, role) SELECT id, 'MODERATOR' FROM u", id, "migration_" + id);
        return id;
    }

    private static String key() {
        var symbols = new StringBuilder("'");
        for (int i = 0; i < 20; i++) {
            symbols.append(KEY_SYMBOLS.charAt(ThreadLocalRandom.current().nextInt(KEY_SYMBOLS.length())));
        }
        return symbols.append('\'').toString();
    }

    /** {@code beforeChangeset} stops just before 052 by its own id, as {@code DispatchMigrationIT} for 040. */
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
                    assertThat(index).as("changeset %s exists", CHANGESET).isLessThan(changes.size());
                    assertThat(changes.get(index - 1).getId()).as("the changeset before 052").isEqualTo(PREVIOUS);
                    migrations.update(index, new Contexts(), new LabelExpression());
                } else migrations.update(new Contexts(), new LabelExpression());
            }
        }
    }
}
