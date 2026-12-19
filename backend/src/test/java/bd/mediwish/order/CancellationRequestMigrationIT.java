package bd.mediwish.order;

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
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.ThreadLocalRandom;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

/**
 * Ticket 43 IT-43-08 (K13): changeset {@code 043-cancellation-requests} on an empty schema, applied once by id, with a
 * no-op rerun; as an upgrade from the changeset that precedes it (found by id in the changelog) over
 * Orders in every status, Failed Orders with notes, Ticket 38 cancellations, Ticket 39 revisions, Ticket 42
 * collections, Ticket 35 refund requests and outbox rows: every row unchanged and no request or note row. Every new or
 * widened constraint is probed by name with an accepted and a refused row (the DDL is the implementation plan's
 * section 6): the request's unique Order, reason, note and version checks, the notes' unique version, note and
 * version checks, both foreign keys (the notes' key targets {@code cancellation_requests(order_id)}) and both actor
 * keys {@code ON DELETE SET NULL}, and the transition check, which now accepts {@code OUT_FOR_DELIVERY} to
 * {@code RETURNED} while {@code OUT_FOR_DELIVERY} and {@code FAILED_DELIVERY} to {@code CANCELLED} stay refused.
 */
@Tag("integration") @Tag("migration")
@DisplayName("IT-43-08 cancellation request migration")
class CancellationRequestMigrationIT {
    private static final String CHANGESET = "043-cancellation-requests";
    private static final String VERIFIER = "'$argon2id$v=19$m=19456,t=2,p=1$synthetic$synthetic'";
    private static final List<String> STATUSES = List.of("PLACED", "CONFIRMED", "READY_FOR_DELIVERY",
            "OUT_FOR_DELIVERY", "FAILED_DELIVERY", "DELIVERED", "RETURNED", "CANCELLED");
    private static final List<String> REQUEST_COLUMNS = List.of("id", "order_id", "reason", "note", "order_version",
            "actor_user_id", "requested_at", "request_id");
    private static final List<String> NOTE_COLUMNS = List.of("id", "order_id", "note", "order_version",
            "actor_user_id", "noted_at", "request_id");

    // IT-43-08: empty schema, applied once by id, rerun
    @Test
    @DisplayName("IT-43-08 the changelog installs on an empty schema once and a rerun is a no-op")
    void theCompleteChangelogInstallsOnAnEmptySchemaAndARerunIsANoOp() throws Exception {
        try (var db = TestDatabase.create()) {
            migrate(db, false);
            assertThat(db.single("SELECT count(*) FROM databasechangelog WHERE id = ?", Long.class, CHANGESET)).isOne();
            assertThat(db.query("SELECT column_name FROM information_schema.columns WHERE table_schema = ? "
                    + "AND table_name = 'cancellation_requests' ORDER BY ordinal_position", r -> r.getString(1),
                    db.schema())).containsExactlyElementsOf(REQUEST_COLUMNS);
            assertThat(db.query("SELECT column_name FROM information_schema.columns WHERE table_schema = ? "
                    + "AND table_name = 'cancellation_request_notes' ORDER BY ordinal_position", r -> r.getString(1),
                    db.schema())).containsExactlyElementsOf(NOTE_COLUMNS);
            for (String table : List.of("cancellation_requests", "cancellation_request_notes")) {
                assertThat(db.single("SELECT character_maximum_length FROM information_schema.columns WHERE "
                        + "table_schema = ? AND table_name = ? AND column_name = 'note'", Integer.class, db.schema(),
                        table)).as(table + ".note length").isEqualTo(500);
                assertThat(db.query("SELECT column_name FROM information_schema.columns WHERE table_schema = ? "
                        + "AND table_name = ? AND is_nullable = 'YES' ORDER BY column_name", r -> r.getString(1),
                        db.schema(), table)).as(table + " nullable columns")
                        .containsExactly("actor_user_id", "request_id");
            }
            assertThat(db.query("SELECT indexname FROM pg_indexes WHERE schemaname = ? AND indexname IN "
                    + "('uk_cancellation_requests_order', 'uk_cancellation_request_notes_version') ORDER BY 1",
                    r -> r.getString(1), db.schema()))
                    .containsExactly("uk_cancellation_request_notes_version", "uk_cancellation_requests_order");
            assertThat(db.single("SELECT count(*) FROM cancellation_requests", Long.class)).isZero();
            assertThat(db.single("SELECT count(*) FROM cancellation_request_notes", Long.class)).isZero();
            long applied = db.single("SELECT count(*) FROM databasechangelog", Long.class);
            String order = dispatched(db, user(db, "01700000002", "DELIVERY_PERSON"), "OUT_FOR_DELIVERY");
            insertRequest(db, order, Map.of());
            insertNote(db, order, Map.of());
            var before = snapshot(db);
            migrate(db, false);
            assertThat(db.single("SELECT count(*) FROM databasechangelog", Long.class)).isEqualTo(applied);
            assertThat(snapshot(db)).isEqualTo(before);
        }
    }

    // IT-43-08: upgrade from the preceding changeset
    @Test
    @DisplayName("IT-43-08 an upgrade keeps every row and writes no request or note")
    void upgradeKeepsEveryRowAndWritesNoRequestOrNote() throws Exception {
        try (var db = TestDatabase.create()) {
            String previous = migrate(db, true);   // the changeset before 043, whichever the changelog order puts there
            assertThat(db.single("SELECT id FROM databasechangelog ORDER BY orderexecuted DESC LIMIT 1", String.class))
                    .as("the last applied changeset is the one before 043").isEqualTo(previous);
            assertThat(db.single("SELECT count(*) FROM information_schema.tables WHERE table_schema = ? "
                    + "AND table_name IN ('cancellation_requests', 'cancellation_request_notes')", Long.class,
                    db.schema())).isZero();
            UUID customer = user(db, "01700000001", "CUSTOMER");
            UUID person = user(db, "01700000002", "DELIVERY_PERSON");
            UUID staff = user(db, "01700000003", "MODERATOR");
            var orders = new ArrayList<String>();
            for (String status : STATUSES) {
                String order = orderIn(db, customer, person, status);
                insertOutbox(db, order, "'ORDER_PLACED'");
                orders.add(order);
            }
            // A flagged Order approved by staff, and a Ticket 37 rejection (Cancelled with a review row).
            String flagged = insertOrder(db, customer, "PLACED");
            insertLine(db, flagged, true, 1);
            db.update("INSERT INTO order_reviews (id, order_id, decision, contents_revision, order_version, reason, "
                    + "actor_user_id, occurred_at, request_id) VALUES ('" + UUID.randomUUID() + "', " + flagged
                    + ", 'APPROVED', 1, 1, NULL, '" + staff + "', now(), 'synthetic-request')");
            String rejected = insertOrder(db, null, "PLACED");
            insertLine(db, rejected, true, 1);
            db.update("UPDATE orders SET status = 'CANCELLED', version = 1 WHERE id = " + rejected);
            insertChange(db, rejected, 1, "PLACED", "CANCELLED", "NULL", staff);
            db.update("INSERT INTO order_reviews (id, order_id, decision, contents_revision, order_version, reason, "
                    + "actor_user_id, occurred_at, request_id) VALUES ('" + UUID.randomUUID() + "', " + rejected
                    + ", 'REJECTED', 1, 1, 'Synthetic rejection reason.', '" + staff + "', now(), 'synthetic-request')");
            insertOutbox(db, rejected, "'ORDER_REJECTED'");
            // A Ticket 38 customer cancellation.
            String selfCancelled = insertOrder(db, customer, "PLACED");
            insertLine(db, selfCancelled, false, 1);
            db.update("UPDATE orders SET status = 'CANCELLED', version = 1 WHERE id = " + selfCancelled);
            db.update("INSERT INTO order_status_changes (id, order_id, from_status, to_status, order_version, "
                    + "actor_user_id, occurred_at, request_id, note, by_customer) VALUES ('" + UUID.randomUUID() + "', "
                    + selfCancelled + ", 'PLACED', 'CANCELLED', 1, NULL, now(), 'synthetic-request', NULL, TRUE)");
            insertOutbox(db, selfCancelled, "'ORDER_CANCELLED'");
            // Ticket 42 collections on Delivered Orders, one active and one voided.
            String collected = orderIn(db, customer, person, "DELIVERED");
            insertCollection(db, collected, Map.of("order_version", "4"));
            String voided = orderIn(db, customer, person, "DELIVERED");
            insertCollection(db, voided, Map.of("order_version", "6", "voided_at", "now()", "void_reason", "'Reason'",
                    "void_order_version", "7", "voided_by_user_id", "'" + person + "'"));
            // Ticket 39: a revised Order with its revision line and notice.
            String revised = orderIn(db, customer, person, "CONFIRMED");
            insertRevision(db, revised);
            db.update("UPDATE orders SET revision_number = 2 WHERE id = " + revised);
            db.update("INSERT INTO order_revision_lines (order_id, revision_number, line_number, previous_quantity, "
                    + "quantity, line_total) VALUES (" + revised + ", 2, 1, 2, 1, 50.00)");
            insertOutbox(db, revised, "'ORDER_REVISED'");
            // Ticket 35: a Customer refund request on a Delivered Order.
            String refunded = orderIn(db, customer, person, "DELIVERED");
            insertRefund(db, refunded);

            // Before 043: Out to Returned is refused by the Ticket 41 transition check, and writes nothing.
            String out = dispatched(db, person, "OUT_FOR_DELIVERY");
            failure(() -> insertChange(db, out, 10, "OUT_FOR_DELIVERY", "RETURNED", "NULL", null), "23514",
                    "ck_order_status_changes_transition");

            var before = snapshot(db);
            migrate(db, false);
            assertThat(snapshot(db)).as("rows unchanged").isEqualTo(before);
            assertThat(db.single("SELECT count(*) FROM cancellation_requests", Long.class)).as("no backfill").isZero();
            assertThat(db.single("SELECT count(*) FROM cancellation_request_notes", Long.class)).isZero();
            assertThat(db.single("SELECT count(*) FROM orders", Long.class)).isEqualTo((long) orders.size() + 8);
            assertThat(db.single("SELECT count(*) FROM order_status_changes WHERE to_status = 'FAILED_DELIVERY' "
                    + "AND note IS NOT NULL", Long.class)).isEqualTo(2);
            assertThat(db.single("SELECT count(*) FROM cod_collections WHERE voided_at IS NULL", Long.class)).isOne();
            assertThat(db.single("SELECT count(*) FROM cod_collections WHERE voided_at IS NOT NULL", Long.class)).isOne();
            assertThat(db.single("SELECT count(*) FROM outbox_events WHERE event_type = 'ORDER_REVISED'", Long.class))
                    .isOne();
            assertThat(db.single("SELECT count(*) FROM refund_requests", Long.class)).isOne();

            // After 043 the same transition is accepted.
            insertChange(db, out, 10, "OUT_FOR_DELIVERY", "RETURNED", "NULL", null);
        }
    }

    // IT-43-08: constraint probes by name, each with an accepted and a refused row
    @Test
    @DisplayName("IT-43-08 every new or widened constraint is probed by name with an accepted and a refused row")
    void constraintsBoundTheRequestsTheNotesAndTheTransitions() throws Exception {
        try (var db = TestDatabase.create()) {
            migrate(db, false);
            UUID staff = user(db, "01700000001", "MODERATOR");
            UUID person = user(db, "01700000002", "DELIVERY_PERSON");

            // cancellation_requests: reason, note, version, one per Order, the Order foreign key.
            String order = dispatched(db, person, "OUT_FOR_DELIVERY");
            insertRequest(db, order, Map.of("reason", "'CUSTOMER_REQUEST'", "order_version", "1"));
            String second = dispatched(db, person, "OUT_FOR_DELIVERY");
            insertRequest(db, second, Map.of("reason", "'STORE_CAUSED'", "note", "'" + "n".repeat(500) + "'"));
            String failed = dispatched(db, person, "FAILED_DELIVERY");
            insertRequest(db, failed, Map.of("note", "'  padded  '"));                  // the application strips it
            failure(() -> insertRequest(db, order, Map.of("reason", "'STORE_CAUSED'")), "23505",
                    "uk_cancellation_requests_order");
            String third = dispatched(db, person, "OUT_FOR_DELIVERY");
            for (String reason : List.of("'OTHER'", "'customer_request'", "''", "'CUSTOMER_REQUEST '")) {
                failure(() -> insertRequest(db, third, Map.of("reason", reason)), "23514",
                        "ck_cancellation_requests_reason");
            }
            for (String note : List.of("''", "'   '")) {
                failure(() -> insertRequest(db, third, Map.of("note", note)), "23514", "ck_cancellation_requests_note");
            }
            for (String version : List.of("0", "-1")) {
                failure(() -> insertRequest(db, third, Map.of("order_version", version)), "23514",
                        "ck_cancellation_requests_version");
            }
            assertThatThrownBy(() -> insertRequest(db, third, Map.of("note", "'" + "n".repeat(501) + "'")))
                    .as("note over 500 characters").isInstanceOf(SQLException.class)
                    .satisfies(e -> assertThat(((SQLException) e).getSQLState()).isEqualTo("22001"));
            failureOn(db, () -> insertRequest(db, "'" + UUID.randomUUID() + "'", Map.of()), "23503",
                    "cancellation_requests", 'f');                                       // the Order foreign key
            failure(() -> insertRequest(db, third, Map.of("reason", "NULL")), "23502", "reason");
            assertThat(db.single("SELECT count(*) FROM cancellation_requests", Long.class))
                    .as("every refused probe wrote nothing").isEqualTo(3);
            insertRequest(db, third, Map.of());                                          // accepted once clean

            // cancellation_request_notes: note, version, one write per version, the request foreign key.
            insertNote(db, order, Map.of("order_version", "2"));
            insertNote(db, order, Map.of("order_version", "3", "note", "'" + "n".repeat(500) + "'"));
            insertNote(db, second, Map.of("order_version", "2"));                        // the same version, other Order
            failure(() -> insertNote(db, order, Map.of("order_version", "2")), "23505",
                    "uk_cancellation_request_notes_version");
            for (String note : List.of("''", "'   '")) {
                failure(() -> insertNote(db, order, Map.of("order_version", "9", "note", note)), "23514",
                        "ck_cancellation_request_notes_note");
            }
            for (String version : List.of("0", "-1")) {
                failure(() -> insertNote(db, order, Map.of("order_version", version)), "23514",
                        "ck_cancellation_request_notes_version");
            }
            assertThatThrownBy(() -> insertNote(db, order, Map.of("order_version", "9", "note",
                    "'" + "n".repeat(501) + "'"))).as("note over 500 characters").isInstanceOf(SQLException.class)
                    .satisfies(e -> assertThat(((SQLException) e).getSQLState()).isEqualTo("22001"));
            String noRequest = dispatched(db, person, "OUT_FOR_DELIVERY");
            failure(() -> insertNote(db, noRequest, Map.of()), "23503", "cancellation_request_notes_order_id_fkey");
            failure(() -> db.update("DELETE FROM cancellation_requests WHERE order_id = " + order), "23503",
                    "cancellation_request_notes_order_id_fkey");                         // a request with notes stays
            assertThat(db.single("SELECT count(*) FROM cancellation_request_notes", Long.class))
                    .as("every refused probe wrote nothing").isEqualTo(3);
            db.update("DELETE FROM cancellation_requests WHERE order_id = " + failed);   // one without notes can go

            // The primary keys.
            String id = "'" + UUID.randomUUID() + "'";
            insertRequest(db, noRequest, Map.of("id", id));
            String keyed = dispatched(db, person, "OUT_FOR_DELIVERY");                   // one fault: the repeated id
            failureOn(db, () -> insertRequest(db, keyed, Map.of("id", id)), "23505", "cancellation_requests", 'p');
            insertNote(db, noRequest, Map.of("id", id, "order_version", "5"));
            failureOn(db, () -> insertNote(db, noRequest, Map.of("id", id, "order_version", "6")), "23505",
                    "cancellation_request_notes", 'p');

            // Both actor foreign keys keep the record when the User is deleted.
            String actorOrder = dispatched(db, person, "OUT_FOR_DELIVERY");
            insertRequest(db, actorOrder, Map.of("actor_user_id", "'" + staff + "'"));
            insertNote(db, actorOrder, Map.of("actor_user_id", "'" + staff + "'"));
            db.update("DELETE FROM users WHERE id = '" + staff + "'");
            assertThat(db.single("SELECT actor_user_id::text FROM cancellation_requests WHERE order_id = " + actorOrder,
                    String.class)).as("ON DELETE SET NULL keeps the request").isNull();
            assertThat(db.single("SELECT actor_user_id::text FROM cancellation_request_notes WHERE order_id = "
                    + actorOrder, String.class)).as("ON DELETE SET NULL keeps the note").isNull();

            // Transitions: Ticket 40's six, Ticket 41's four and Ticket 43's Out to Returned are accepted; the rest stay
            // refused, Out and Failed to Cancelled included.
            String history = dispatched(db, person, "OUT_FOR_DELIVERY");
            long version = 10;
            for (String[] pair : new String[][]{{"PLACED", "CONFIRMED"}, {"PLACED", "CANCELLED"},
                    {"CONFIRMED", "CANCELLED"}, {"READY_FOR_DELIVERY", "CANCELLED"},
                    {"CONFIRMED", "READY_FOR_DELIVERY"}, {"READY_FOR_DELIVERY", "OUT_FOR_DELIVERY"},
                    {"OUT_FOR_DELIVERY", "DELIVERED"}, {"OUT_FOR_DELIVERY", "FAILED_DELIVERY"},
                    {"FAILED_DELIVERY", "OUT_FOR_DELIVERY"}, {"FAILED_DELIVERY", "RETURNED"},
                    {"OUT_FOR_DELIVERY", "RETURNED"}}) {
                insertChange(db, history, version++, pair[0], pair[1], note(pair[1]), null);
            }
            for (String[] pair : new String[][]{{"OUT_FOR_DELIVERY", "CANCELLED"}, {"FAILED_DELIVERY", "CANCELLED"},
                    {"DELIVERED", "OUT_FOR_DELIVERY"}, {"DELIVERED", "FAILED_DELIVERY"}, {"DELIVERED", "RETURNED"},
                    {"DELIVERED", "CANCELLED"}, {"RETURNED", "OUT_FOR_DELIVERY"}, {"RETURNED", "DELIVERED"},
                    {"RETURNED", "CANCELLED"}, {"FAILED_DELIVERY", "DELIVERED"}, {"READY_FOR_DELIVERY", "DELIVERED"},
                    {"READY_FOR_DELIVERY", "RETURNED"}, {"CONFIRMED", "RETURNED"}, {"PLACED", "RETURNED"},
                    {"CANCELLED", "OUT_FOR_DELIVERY"}}) {
                long v = version++;
                failure(() -> insertChange(db, history, v, pair[0], pair[1], note(pair[1]), null), "23514",
                        "ck_order_status_changes_transition");
            }
            // Unchanged: the note rule (required exactly for a failed attempt) and the status list.
            long v1 = version++;
            failure(() -> insertChange(db, history, v1, "OUT_FOR_DELIVERY", "RETURNED", "'a note'", null), "23514",
                    "ck_order_status_changes_note");
            long v2 = version++;
            failure(() -> insertChange(db, history, v2, "OUT_FOR_DELIVERY", "FAILED_DELIVERY", "NULL", null), "23514",
                    "ck_order_status_changes_note");
            failure(() -> insertOrder(db, null, "SHIPPED"), "23514", "ck_orders_status");
        }
    }

    private static String note(String to) { return to.equals("FAILED_DELIVERY") ? "'Synthetic note'" : "NULL"; }

    /** A row as text; {@code users} without Ticket 46's {@code closure_requested_at} (changeset 046 adds it as null). */
    private static String rowText(String table) {
        return table.equals("users") ? "(to_jsonb(r) - 'closure_requested_at' - 'closed_at')::text" : "r::text";
    }

    /** Every row of the tables 043 must not change and of its own (empty before 043 is applied or used). */
    private static List<String> snapshot(TestDatabase db) throws SQLException {
        var rows = new ArrayList<String>();
        for (String table : List.of("orders", "order_lines", "order_reviews", "order_assignments",
                "order_status_changes", "outbox_events", "cod_collections", "refund_requests", "order_revisions",
                "order_revision_lines", "store_settings", "users", "user_roles")) {
            rows.addAll(db.query("SELECT " + rowText(table) + " FROM " + table + " r ORDER BY 1",
                    r -> table + "|" + r.getString(1)));
        }
        if (db.single("SELECT count(*) FROM information_schema.tables WHERE table_schema = ? AND table_name = "
                + "'cancellation_requests'", Long.class, db.schema()) > 0) {
            for (String table : List.of("cancellation_requests", "cancellation_request_notes")) {
                rows.addAll(db.query("SELECT r::text FROM " + table + " r ORDER BY 1",
                        r -> table + "|" + r.getString(1)));
            }
        }
        return rows;
    }

    /** A request row of the quoted Order; {@code overrides} replace the defaults (SQL literals). */
    private static void insertRequest(TestDatabase db, String order, Map<String, String> overrides)
            throws SQLException {
        var values = new LinkedHashMap<String, String>();
        values.put("id", "'" + UUID.randomUUID() + "'");
        values.put("order_id", order);
        values.put("reason", "'CUSTOMER_REQUEST'");
        values.put("note", "'Synthetic request note'");
        values.put("order_version", "5");
        values.put("requested_at", "now()");
        values.put("request_id", "'synthetic-request'");
        values.putAll(overrides);
        db.update("INSERT INTO cancellation_requests (" + String.join(", ", values.keySet()) + ") VALUES ("
                + String.join(", ", values.values()) + ")");
    }

    /** A coordination note row of the quoted Order; {@code overrides} replace the defaults (SQL literals). */
    private static void insertNote(TestDatabase db, String order, Map<String, String> overrides) throws SQLException {
        var values = new LinkedHashMap<String, String>();
        values.put("id", "'" + UUID.randomUUID() + "'");
        values.put("order_id", order);
        values.put("note", "'Synthetic coordination note'");
        values.put("order_version", "6");
        values.put("noted_at", "now()");
        values.put("request_id", "'synthetic-request'");
        values.putAll(overrides);
        db.update("INSERT INTO cancellation_request_notes (" + String.join(", ", values.keySet()) + ") VALUES ("
                + String.join(", ", values.values()) + ")");
    }

    /** A Ticket 39 revision row (revision 2 at Order version 1) of the quoted Order. */
    private static void insertRevision(TestDatabase db, String order) throws SQLException {
        db.update("INSERT INTO order_revisions (id, order_id, revision_number, order_version, items_total, saving_total, "
                + "delivery_fee, total, note, occurred_at, request_id) VALUES ('" + UUID.randomUUID() + "', " + order
                + ", 2, 1, 50.00, 0.00, 17.25, 67.25, 'Synthetic agreement', now(), 'synthetic-request')");
    }

    /** A Ticket 35 pending Customer refund request of the quoted Order (the defaults of {@code RefundMigrationIT}). */
    private static void insertRefund(TestDatabase db, String order) throws SQLException {
        db.update("INSERT INTO refund_requests (id, order_id, source, state, requested_amount, customer_reason, "
                + "requested_at, order_version) VALUES ('" + UUID.randomUUID() + "', " + order
                + ", 'CUSTOMER', 'PENDING_REVIEW', 117.25, 'Synthetic reason', now(), 5)");
    }

    private static void insertCollection(TestDatabase db, String order, Map<String, String> overrides)
            throws SQLException {
        var values = new LinkedHashMap<String, String>();
        values.put("id", "'" + UUID.randomUUID() + "'");
        values.put("order_id", order);
        values.put("amount", "117.25");
        values.put("collected_at", "now() - interval '1 minute'");
        values.put("order_version", "3");
        values.put("recorded_at", "now()");
        values.putAll(overrides);
        db.update("INSERT INTO cod_collections (" + String.join(", ", values.keySet()) + ") VALUES ("
                + String.join(", ", values.values()) + ")");
    }

    /** An account Order moved by SQL into {@code status} with the status rows earlier changesets would have written. */
    private static String orderIn(TestDatabase db, UUID customer, UUID person, String status) throws SQLException {
        String order = insertOrder(db, customer, "PLACED");
        insertLine(db, order, false, 1);
        if (status.equals("PLACED")) return order;
        if (status.equals("CANCELLED")) {
            db.update("UPDATE orders SET status = 'CANCELLED', version = 1 WHERE id = " + order);
            insertChange(db, order, 1, "PLACED", "CANCELLED", "NULL", null);
            return order;
        }
        db.update("UPDATE orders SET status = 'CONFIRMED', version = 1 WHERE id = " + order);
        insertChange(db, order, 1, "PLACED", "CONFIRMED", "NULL", null);
        insertOutbox(db, order, "'ORDER_CONFIRMED'");
        if (status.equals("CONFIRMED")) return order;
        db.update("UPDATE orders SET status = 'READY_FOR_DELIVERY', delivery_person_user_id = ?, version = 2 WHERE id = "
                + order, person);
        insertChange(db, order, 2, "CONFIRMED", "READY_FOR_DELIVERY", "NULL", null);
        insertAssignment(db, order, person, 2);
        if (status.equals("READY_FOR_DELIVERY")) return order;
        db.update("UPDATE orders SET status = 'OUT_FOR_DELIVERY', version = 3, dispatched_contents_revision = 1, "
                + "dispatched_at = now() WHERE id = " + order);
        insertChange(db, order, 3, "READY_FOR_DELIVERY", "OUT_FOR_DELIVERY", "NULL", null);
        insertOutbox(db, order, "'ORDER_OUT_FOR_DELIVERY'");
        if (status.equals("OUT_FOR_DELIVERY")) return order;
        if (status.equals("DELIVERED")) {
            db.update("UPDATE orders SET status = 'DELIVERED', version = 4 WHERE id = " + order);
            insertChange(db, order, 4, "OUT_FOR_DELIVERY", "DELIVERED", "NULL", null);
            insertOutbox(db, order, "'ORDER_DELIVERED'");
            return order;
        }
        db.update("UPDATE orders SET status = 'FAILED_DELIVERY', version = 4 WHERE id = " + order);
        insertChange(db, order, 4, "OUT_FOR_DELIVERY", "FAILED_DELIVERY", "'Synthetic note'", null);
        insertOutbox(db, order, "'ORDER_DELIVERY_FAILED'");
        if (status.equals("FAILED_DELIVERY")) return order;
        db.update("UPDATE orders SET status = 'RETURNED', version = 5 WHERE id = " + order);
        insertChange(db, order, 5, "FAILED_DELIVERY", "RETURNED", "NULL", null);
        insertOutbox(db, order, "'ORDER_RETURNED'");
        return order;
    }

    /** A guest Order with one line moved by SQL into {@code status} after pickup by {@code person}. */
    private static String dispatched(TestDatabase db, UUID person, String status) throws SQLException {
        String order = insertOrder(db, null, "CONFIRMED");
        insertLine(db, order, false, 1);
        db.update("UPDATE orders SET status = 'READY_FOR_DELIVERY', delivery_person_user_id = ? WHERE id = " + order,
                person);
        db.update("UPDATE orders SET status = '" + status + "', dispatched_contents_revision = 1, dispatched_at = now() "
                + "WHERE id = " + order);
        return order;
    }

    /** An account Order of {@code user}, or a guest Order when it is null; returns its quoted id. */
    private static String insertOrder(TestDatabase db, UUID user, String status) throws SQLException {
        String id = "'" + UUID.randomUUID() + "'";
        String owner = user == null ? "NULL, '" + "a".repeat(64) + "', " + VERIFIER : "'" + user + "', NULL, NULL";
        db.update("INSERT INTO orders (id, tracking_number, status, payment_method, customer_user_id, guest_binding_hash, "
                + "guest_password_verifier, placement_id, request_fingerprint, recipient_name, mobile, address_line, city, "
                + "items_total, saving_total, delivery_fee, original_total, priced_on, placed_at) VALUES (" + id + ", "
                + tracking() + ", '" + status + "', 'COD', " + owner + ", '" + UUID.randomUUID() + "', '"
                + "f".repeat(64) + "', 'Recipient', '01700000009', 'House 1', 'City', 100.00, 0.00, 17.25, 117.25, "
                + "DATE '2020-01-15', now())");
        return id;
    }

    /** Line {@code line} of the Order: quantity 2 at 50.00. */
    private static void insertLine(TestDatabase db, String order, boolean flagged, int line) throws SQLException {
        db.update("INSERT INTO order_lines (order_id, line_number, item_type, item_id, name, generic_name, sale_unit, "
                + "require_validation, quantity, selling_price, mrp, unit_price, unit_saving, line_total) VALUES ("
                + order + ", " + line + ", 'PRODUCT', '" + UUID.randomUUID() + "', 'Synthetic Product', NULL, '1 piece', "
                + flagged + ", 2, 50.00, NULL, 50.00, 0.00, 100.00)");
    }

    private static void insertAssignment(TestDatabase db, String order, UUID person, long version)
            throws SQLException {
        db.update("INSERT INTO order_assignments (id, order_id, delivery_person_user_id, order_version, actor_user_id, "
                + "occurred_at, request_id) VALUES ('" + UUID.randomUUID() + "', " + order + ", '" + person + "', "
                + version + ", NULL, now(), 'synthetic-request')");
    }

    /** A status row without {@code by_customer} (as earlier changesets and staff write it). */
    private static void insertChange(TestDatabase db, String order, long version, String from, String to, String note,
                                     UUID actor) throws SQLException {
        db.update("INSERT INTO order_status_changes (id, order_id, from_status, to_status, order_version, actor_user_id, "
                + "occurred_at, request_id, note) VALUES ('" + UUID.randomUUID() + "', " + order + ", '" + from + "', '"
                + to + "', " + version + ", " + (actor == null ? "NULL" : "'" + actor + "'")
                + ", now(), 'synthetic-request', " + note + ")");
    }

    private static void insertOutbox(TestDatabase db, String order, String type) throws SQLException {
        db.update("INSERT INTO outbox_events (id, event_type, order_id, created_at) VALUES ('" + UUID.randomUUID()
                + "', " + type + ", " + order + ", now())");
    }

    private interface Statement { void run() throws SQLException; }

    private static void failure(Statement statement, String state, String constraint) {
        assertThatThrownBy(statement::run).as(constraint).isInstanceOf(SQLException.class).satisfies(e -> {
            assertThat(((SQLException) e).getSQLState()).isEqualTo(state);
            assertThat(e.getMessage()).contains(constraint);
        });
    }

    /**
     * Like {@link #failure} for a constraint the plan leaves unnamed (PostgreSQL's default name is an implementation
     * detail): the SQLSTATE must match and the violated constraint, looked up in {@code pg_constraint}, must be of
     * {@code type} ({@code p} primary key, {@code f} foreign key) on {@code table}.
     */
    private static void failureOn(TestDatabase db, Statement statement, String state, String table, char type)
            throws SQLException {
        SQLException refused = null;
        try {
            statement.run();
        } catch (SQLException e) {
            refused = e;
        }
        assertThat((Object) refused).as("%s %s probe is refused", table, type).isNotNull();
        assertThat(refused.getSQLState()).isEqualTo(state);
        var named = java.util.regex.Pattern.compile("constraint \"([^\"]+)\"").matcher(refused.getMessage());
        assertThat(named.find()).as("the refusal names its constraint").isTrue();
        assertThat(db.single("SELECT contype::text FROM pg_constraint WHERE conname = ? AND conrelid = ?::regclass",
                String.class, named.group(1), db.schema() + "." + table))
                .as("constraint %s belongs to %s", named.group(1), table).isEqualTo(String.valueOf(type));
    }

    private static String tracking() {
        String alphabet = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";
        var symbols = new StringBuilder("'MW-");
        for (int i = 0; i < 8; i++) {
            if (i == 4) symbols.append('-');
            symbols.append(alphabet.charAt(ThreadLocalRandom.current().nextInt(alphabet.length())));
        }
        return symbols.append('\'').toString();
    }

    private static UUID user(TestDatabase db, String mobile, String role) throws SQLException {
        UUID id = UUID.randomUUID();
        db.update("WITH u AS (INSERT INTO users(id, username, mobile, password_hash, created_at) "
                + "VALUES (?, ?, ?, 'synthetic-verifier', now()) RETURNING id) "
                + "INSERT INTO user_roles(user_id, role) SELECT id, ? FROM u", id, "migration_" + id, mobile, role);
        return id;
    }

    /**
     * {@code beforeChangeset} stops just before 043 by its own id and returns the id of the changeset before it (found
     * in the changelog, so a changeset another ticket merges ahead of 043, such as {@code 036-refund-records}, needs no
     * edit here); otherwise the whole changelog is applied and {@code null} is returned.
     */
    private static String migrate(TestDatabase db, boolean beforeChangeset) throws Exception {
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
                    migrations.update(index, new Contexts(), new LabelExpression());
                    return changes.get(index - 1).getId();
                }
                migrations.update(new Contexts(), new LabelExpression());
                return null;
            }
        }
    }
}
