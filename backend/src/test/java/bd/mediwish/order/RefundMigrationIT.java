package bd.mediwish.order;

import bd.mediwish.testsupport.Migrations;
import bd.mediwish.testsupport.TestDatabase;
import org.assertj.core.api.SoftAssertions;
import org.junit.jupiter.api.AfterAll;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.Tag;
import org.junit.jupiter.api.Test;

import java.sql.SQLException;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;

import static bd.mediwish.testsupport.Migrations.refused;
import static bd.mediwish.testsupport.OrderRows.collection;
import static bd.mediwish.testsupport.OrderRows.insert;
import static bd.mediwish.testsupport.OrderRows.literal;
import static bd.mediwish.testsupport.OrderRows.orderIn;
import static bd.mediwish.testsupport.OrderRows.outbox;
import static bd.mediwish.testsupport.OrderRows.refund;
import static bd.mediwish.testsupport.OrderRows.refundRequest;
import static bd.mediwish.testsupport.OrderRows.user;
import static bd.mediwish.testsupport.OrderRows.with;
import static org.assertj.core.api.Assertions.assertThat;

/**
 * The money tables (COD collections, refund requests and Refunds): the backfill of the upgrade, their contract and what
 * the database refuses. No application is started; all tests but the upgrade share one migrated schema and create their
 * own Orders and Users. A refused row has exactly one fault.
 */
@Tag("integration")
@Tag("regression")
@Tag("migration")
class RefundMigrationIT {
    private static TestDatabase db;

    @BeforeAll
    static void migrateTheSharedSchema() throws Exception {
        db = TestDatabase.create();
        Migrations.applyAll(db);
    }

    @AfterAll
    static void dropTheSharedSchema() throws SQLException {
        if (db != null) db.close();
    }

    // IT-35-08, Q11, Q18
    @Test
    void upgradeBackfillsOnePendingExcessRequestPerActiveExcessCollection() throws Exception {
        try (var old = TestDatabase.create()) {
            Migrations.applyBefore(old, "035-refund-requests");
            UUID person = user(old, "DELIVERY_PERSON");
            // Every Order totals 117.25. X collected 4.00 too much.
            String x = delivered(old, person);
            insert(old, "cod_collections", with(collection(x), Map.of("amount", "121.25",
                    "recorded_at", "TIMESTAMPTZ '2026-11-02 10:15:00+06'",
                    "collected_at", "TIMESTAMPTZ '2026-11-02 10:00:00+06'",
                    "request_id", "'synthetic-request-x'")));
            String y = delivered(old, person); // exact
            insert(old, "cod_collections", collection(y));
            String z = delivered(old, person); // 9.00 too much, voided, then exact
            insert(old, "cod_collections", with(collection(z), Map.of("amount", "126.25", "voided_at", "now()",
                    "void_reason", "'Synthetic void'", "void_order_version", "5")));
            insert(old, "cod_collections", with(collection(z), Map.of("order_version", "6")));
            old.update("UPDATE orders SET version = 6 WHERE id = " + z);
            String w = delivered(old, person); // 16.00 too little
            insert(old, "cod_collections", with(collection(w), Map.of("amount", "101.25")));
            for (String order : List.of(x, y, z, w)) insert(old, "outbox_events", outbox(order, "ORDER_DELIVERED"));

            Migrations.applyAll(old);

            assertThat(old.query("SELECT concat_ws('|', order_id, source, state, requested_amount, "
                    + "customer_reason IS NULL, order_version, request_id, "
                    + "requested_at = TIMESTAMPTZ '2026-11-02 10:15:00+06', "
                    + "num_nonnulls(decided_at, decided_by_user_id, decided_order_version, approved_amount, "
                    + "decision_reason)) FROM refund_requests", row -> row.getString(1)))
                    .as("one request for X, none for Y, Z or W")
                    .containsExactly(x.substring(1, x.length() - 1)
                            + "|COLLECTION_EXCESS|PENDING_REVIEW|4.00|t|4|synthetic-request-x|t|0");
            assertThat(old.single("SELECT count(*) FROM outbox_events WHERE event_type LIKE 'REFUND_%' "
                    + "OR refund_request_id IS NOT NULL", Long.class)).as("no notice for a backfilled request").isZero();
        }
    }

    // IT-42-07, IT-35-08, IT-36-07
    @Test
    void theMoneyTablesHaveTheContractColumnsKeysAndIndexes() throws Exception {
        var softly = new SoftAssertions();
        softly.assertThat(db.query("SELECT table_name FROM information_schema.tables WHERE table_schema = ? "
                        + "AND table_name ~ '(refund|collection|payment)' ORDER BY 1",
                row -> row.getString(1), db.schema())).as("the money tables")
                .containsExactly("cod_collections", "refund_requests", "refunds");
        // name|type|nullable|length|precision|scale
        softly.assertThat(columns("cod_collections")).as("cod_collections").containsExactlyInAnyOrder("id|uuid|NO|||",
                "order_id|uuid|NO|||", "amount|numeric|NO||13|2", "collected_at|timestamp with time zone|NO|||",
                "note|character varying|YES|500||", "order_version|bigint|NO||64|0", "actor_user_id|uuid|YES|||",
                "recorded_at|timestamp with time zone|NO|||", "request_id|character varying|YES|64||",
                "voided_at|timestamp with time zone|YES|||", "voided_by_user_id|uuid|YES|||",
                "void_reason|character varying|YES|500||", "void_order_version|bigint|YES||64|0");
        softly.assertThat(columns("refund_requests")).as("refund_requests").containsExactlyInAnyOrder("id|uuid|NO|||",
                "order_id|uuid|NO|||", "source|character varying|NO|24||", "state|character varying|NO|16||",
                "requested_amount|numeric|NO||13|2", "customer_reason|character varying|YES|500||",
                "requested_at|timestamp with time zone|NO|||", "order_version|bigint|NO||64|0",
                "request_id|character varying|YES|64||", "approved_amount|numeric|YES||13|2",
                "decision_reason|character varying|YES|500||", "decided_by_user_id|uuid|YES|||",
                "decided_at|timestamp with time zone|YES|||", "decided_order_version|bigint|YES||64|0");
        softly.assertThat(columns("refunds")).as("refunds").containsExactlyInAnyOrder("id|uuid|NO|||",
                "order_id|uuid|NO|||", "refund_request_id|uuid|NO|||", "amount|numeric|NO||13|2",
                "refunded_on|date|NO|||", "reference|character varying|NO|100||", "note|character varying|YES|500||",
                "recorded_by_user_id|uuid|YES|||", "recorded_at|timestamp with time zone|NO|||",
                "order_version|bigint|NO||64|0", "request_id|character varying|YES|64||");
        softly.assertThat(columns("outbox_events")).as("outbox_events").contains("refund_request_id|uuid|YES|||");

        softly.assertThat(db.query("SELECT conname FROM pg_constraint WHERE connamespace = ?::regnamespace "
                        + "AND conrelid::regclass::text ~ '(cod_collections|refund_requests|refunds)$' "
                        + "AND contype IN ('c', 'u')", row -> row.getString(1), db.schema()))
                .as("every CHECK and UNIQUE constraint of the money tables").containsExactlyInAnyOrder(
                        "ck_cod_collections_amount", "ck_cod_collections_version", "ck_cod_collections_note",
                        "ck_cod_collections_time", "ck_cod_collections_void", "uk_cod_collections_version",
                        "ck_refund_requests_source", "ck_refund_requests_state", "ck_refund_requests_requested",
                        "ck_refund_requests_version", "ck_refund_requests_customer", "ck_refund_requests_decision",
                        "ck_refunds_amount", "ck_refunds_reference", "ck_refunds_note", "ck_refunds_version");
        // column > referenced table, with the delete rule: a = none, n = SET NULL.
        softly.assertThat(db.query("SELECT t.relname || '.' || a.attname || ' > ' || r.relname || ' ' "
                        + "|| c.confdeltype::text FROM pg_constraint c JOIN pg_class t ON t.oid = c.conrelid "
                        + "JOIN pg_class r ON r.oid = c.confrelid "
                        + "JOIN pg_attribute a ON a.attrelid = t.oid AND a.attnum = c.conkey[1] "
                        + "WHERE c.contype = 'f' AND t.relnamespace = ?::regnamespace "
                        + "AND t.relname IN ('cod_collections', 'refund_requests', 'refunds')",
                row -> row.getString(1), db.schema())).as("foreign keys and delete rules").containsExactlyInAnyOrder(
                        "cod_collections.order_id > orders a", "cod_collections.actor_user_id > users n",
                        "cod_collections.voided_by_user_id > users n", "refund_requests.order_id > orders a",
                        "refund_requests.decided_by_user_id > users n", "refunds.order_id > orders a",
                        "refunds.refund_request_id > refund_requests a", "refunds.recorded_by_user_id > users n");

        index(softly, "uk_cod_collections_active").contains("UNIQUE", "(order_id)")
                .containsIgnoringCase("voided_at IS NULL");
        index(softly, "uk_refund_requests_open").contains("UNIQUE", "(order_id)", "PENDING_REVIEW", "APPROVED");
        index(softly, "ix_refund_requests_order").contains("(order_id, order_version)");
        index(softly, "ix_refund_requests_pending").contains("(requested_at, order_id)", "PENDING_REVIEW");
        index(softly, "ix_refund_requests_approved").contains("(decided_at, order_id)", "APPROVED")
                .doesNotContain("PENDING_REVIEW");
        index(softly, "uk_refunds_request").contains("UNIQUE", "(refund_request_id)");
        index(softly, "ix_refunds_order").contains("(order_id)");
        softly.assertAll();
    }

    // IT-42-07
    @Test
    void collectionConstraintsRefuseInvalidRows() throws Exception {
        UUID person = user(db, "DELIVERY_PERSON");
        String order = delivered(db, person), table = "cod_collections";
        var probe = with(collection(order), Map.of("order_version", "9"));
        var softly = new SoftAssertions();
        for (String amount : List.of("0", "0.00", "-1", "-0.01")) {
            check(softly, table, probe, "ck_cod_collections_amount", "amount", amount);
        }
        refusedRow(softly, table, probe, "22003", "numeric field overflow", "amount", "100000000000.00");
        var largest = with(collection(delivered(db, person)), Map.of("amount", "99999999999.99"));
        insert(db, table, largest);
        softly.assertThat(db.single("SELECT amount::text FROM cod_collections WHERE id = " + largest.get("id"),
                String.class)).as("the largest amount").isEqualTo("99999999999.99");
        for (String version : List.of("0", "-1")) {
            check(softly, table, probe, "ck_cod_collections_version", "order_version", version);
        }
        for (String note : List.of("''", "'   '")) {
            check(softly, table, probe, "ck_cod_collections_note", "note", note);
        }
        refused(softly, "a note of 501 characters",
                () -> insert(db, table, with(probe, Map.of("note", "'" + "n".repeat(501) + "'"))), "22001", null);
        check(softly, table, probe, "ck_cod_collections_time",
                "collected_at", "now() + interval '1 hour'", "recorded_at", "now()");
        // A void has its time, reason and a later version together; who voided never comes alone.
        for (var shape : List.of(
                Map.of("voided_at", "now()"),
                Map.of("void_reason", "'Reason'"),
                Map.of("void_order_version", "10"),
                Map.of("voided_at", "now()", "void_reason", "'Reason'"),
                Map.of("voided_at", "now()", "void_order_version", "10"),
                Map.of("void_reason", "'Reason'", "void_order_version", "10"),
                Map.of("voided_at", "now()", "void_reason", "'Reason'", "void_order_version", "9"),
                Map.of("voided_at", "now()", "void_reason", "'Reason'", "void_order_version", "8"),
                Map.of("voided_at", "now()", "void_reason", "'   '", "void_order_version", "10"),
                Map.of("voided_at", "now()", "void_reason", "''", "void_order_version", "10"),
                Map.of("voided_by_user_id", literal(person)))) {
            refused(softly, "a void of " + shape, () -> insert(db, table, with(probe, shape)),
                    "23514", "ck_cod_collections_void");
        }
        refused(softly, "a void reason of 501 characters", () -> insert(db, table, with(probe, Map.of(
                "voided_at", "now()", "void_order_version", "10", "void_reason", "'" + "r".repeat(501) + "'"))),
                "22001", null);

        // One active collection per Order; after a void there can be a new one.
        insert(db, table, collection(order));
        refusedRow(softly, table, collection(order), "23505", "uk_cod_collections_active", "order_version", "5");
        refusedRow(softly, table, collection(order), "23505", "uk_cod_collections_version",
                "voided_at", "now()", "void_reason", "'Reason'", "void_order_version", "5");
        insert(db, table, with(collection(order), Map.of("order_version", "6", "voided_at", "now()",
                "void_reason", "'Reason'", "void_order_version", "7", "voided_by_user_id", literal(person))));
        db.update("UPDATE cod_collections SET voided_at = now(), void_reason = 'Reason', void_order_version = 5, "
                + "voided_by_user_id = ? WHERE order_id = " + order + " AND order_version = 4", person);
        insert(db, table, with(collection(order), Map.of("order_version", "8")));
        softly.assertThat(db.single("SELECT count(*) || ' of which active ' || count(*) FILTER (WHERE voided_at "
                        + "IS NULL) FROM cod_collections WHERE order_id = " + order, String.class))
                .as("collections of the Order").isEqualTo("3 of which active 1");
        refused(softly, "removing only the void time", () -> db.update("UPDATE cod_collections SET voided_at = NULL "
                + "WHERE order_id = " + order + " AND order_version = 4"), "23514", "ck_cod_collections_void");
        softly.assertAll();
    }

    // IT-35-08, IT-36-07
    @Test
    void everyRefundRequestConstraintRefusesItsViolation() throws Exception {
        UUID person = user(db, "DELIVERY_PERSON");
        String table = "refund_requests", decision = "ck_refund_requests_decision";
        String order = delivered(db, person);
        var pending = refundRequest(order);
        var softly = new SoftAssertions();
        check(softly, table, pending, "ck_refund_requests_source", "source", "'MANUAL'", "customer_reason", "NULL");
        refused(softly, "state OPEN", () -> insert(db, table, decided(pending, "OPEN")),
                "23514", "ck_refund_requests_state");
        for (String amount : List.of("0", "0.00", "-0.01")) {
            check(softly, table, pending, "ck_refund_requests_requested", "requested_amount", amount);
        }
        for (String version : List.of("0", "-1")) {
            check(softly, table, pending, "ck_refund_requests_version", "order_version", version);
        }
        String customer = "ck_refund_requests_customer";
        check(softly, table, pending, customer, "customer_reason", "NULL");
        check(softly, table, pending, customer, "source", "'COLLECTION_EXCESS'");
        check(softly, table, pending, customer, "customer_reason", "''");
        check(softly, table, pending, customer, "customer_reason", "'   '");

        // A pending request carries nothing of a decision.
        check(softly, table, pending, decision, "decided_at", "now()");
        check(softly, table, pending, decision, "decided_by_user_id", literal(person));
        check(softly, table, pending, decision, "state", "'REJECTED'", "decision_reason", "'Reason'",
                "decided_at", "now()");
        // A rejection is decided on a later version of the Order.
        for (String version : List.of("5", "4")) {
            check(softly, table, pending, decision, "state", "'REJECTED'", "decision_reason", "'R'",
                    "decided_at", "now()", "decided_order_version", version);
        }
        var approved = decided(pending, "APPROVED");
        check(softly, table, approved, decision, "decision_reason", "'Reason'");
        check(softly, table, approved, decision, "approved_amount", "1.00");
        check(softly, table, approved, decision, "approved_amount", "0", "decision_reason", "'R'");
        var rejected = decided(pending, "REJECTED");
        check(softly, table, rejected, decision);
        check(softly, table, rejected, decision, "decision_reason", "'  '");
        check(softly, table, rejected, decision, "decision_reason", "'R'", "approved_amount", "1.00");
        var withdrawn = decided(pending, "WITHDRAWN");
        check(softly, table, withdrawn, decision);
        check(softly, table, withdrawn, decision, "decision_reason", "'R'", "source", "'COLLECTION_EXCESS'",
                "customer_reason", "NULL");
        // A completed request keeps its whole approval.
        var completed = decided(pending, "COMPLETED");
        check(softly, table, completed, decision);
        check(softly, table, completed, decision, "approved_amount", "100.00");
        check(softly, table, completed, decision, "decision_reason", "'R'");
        check(softly, table, completed, decision, "approved_amount", "0", "decision_reason", "'R'");
        check(softly, table, completed, decision, "approved_amount", "100.00", "decision_reason", "'  '");
        check(softly, table, pending, decision, "state", "'COMPLETED'", "approved_amount", "100.00",
                "decision_reason", "'R'");
        refused(softly, "a customer reason of 501 characters", () -> insert(db, table,
                with(pending, Map.of("customer_reason", "'" + "r".repeat(501) + "'"))), "22001", null);
        refusedRow(softly, table, pending, "23503", "refund_requests_order_id",
                "order_id", literal(UUID.randomUUID()));

        // One open request per Order: pending or approved.
        var open = refundRequest(order);
        insert(db, table, open);
        refusedRow(softly, table, open, "23505", "uk_refund_requests_open", "order_version", "7");
        softly.assertThat(db.update("UPDATE refund_requests SET state = 'APPROVED', approved_amount = 0.01, "
                        + "decision_reason = 'R', decided_at = now(), decided_order_version = 6, "
                        + "decided_by_user_id = ? WHERE id = " + open.get("id"), person))
                .as("approved for 0.01").isOne();
        refusedRow(softly, table, open, "23505", "uk_refund_requests_open", "order_version", "7",
                "state", "'PENDING_REVIEW'");
        insert(db, table, with(rejected, Map.of("decision_reason", "'R'")));
        insert(db, table, with(withdrawn, Map.of("source", "'COLLECTION_EXCESS'", "customer_reason", "NULL")));
        // A completed request is not open.
        String other = delivered(db, person);
        insert(db, table, with(decided(refundRequest(other), "COMPLETED"),
                Map.of("approved_amount", "100.00", "decision_reason", "'R'")));
        var beside = with(refundRequest(other), Map.of("order_version", "7"));
        insert(db, table, beside);
        refusedRow(softly, table, beside, "23505", "uk_refund_requests_open", "order_version", "8");
        softly.assertThat(db.single("SELECT string_agg(state, ',' ORDER BY state) FROM refund_requests "
                        + "WHERE order_id IN (" + order + ", " + other + ")", String.class))
                .as("the accepted requests").isEqualTo("APPROVED,COMPLETED,PENDING_REVIEW,REJECTED,WITHDRAWN");
        softly.assertAll();
    }

    // IT-36-07
    @Test
    void everyRefundConstraintRefusesItsViolation() throws Exception {
        UUID person = user(db, "DELIVERY_PERSON"), recorder = user(db, "MODERATOR");
        String order = delivered(db, person), table = "refunds";
        var request = with(decided(refundRequest(order), "APPROVED"),
                Map.of("approved_amount", "100.00", "decision_reason", "'R'"));
        insert(db, "refund_requests", request);
        var probe = refund(order, request.get("id"));
        var softly = new SoftAssertions();
        for (String amount : List.of("0", "0.00", "-0.01")) {
            check(softly, table, probe, "ck_refunds_amount", "amount", amount);
        }
        for (String text : List.of("''", "'   '")) {
            check(softly, table, probe, "ck_refunds_reference", "reference", text);
            check(softly, table, probe, "ck_refunds_note", "note", text);
        }
        for (String version : List.of("0", "-1")) {
            check(softly, table, probe, "ck_refunds_version", "order_version", version);
        }
        refused(softly, "a reference of 101 characters", () -> insert(db, table,
                with(probe, Map.of("reference", "'" + "r".repeat(101) + "'"))), "22001", null);
        refused(softly, "a note of 501 characters", () -> insert(db, table,
                with(probe, Map.of("note", "'" + "n".repeat(501) + "'"))), "22001", null);
        refusedRow(softly, table, probe, "23503", "refunds_order_id", "order_id", literal(UUID.randomUUID()));
        refusedRow(softly, table, probe, "23503", "refunds_refund_request_id",
                "refund_request_id", literal(UUID.randomUUID()));
        refusedRow(softly, table, probe, "23503", "refunds_recorded_by_user_id",
                "recorded_by_user_id", literal(UUID.randomUUID()));
        softly.assertThat(insert(db, table, with(probe, Map.of("amount", "0.01",
                "reference", "'" + "r".repeat(100) + "'", "note", "'" + "n".repeat(500) + "'",
                "recorded_by_user_id", literal(recorder), "request_id", "'synthetic-request'"))))
                .as("the lowest amount and the longest texts").isOne();
        refusedRow(softly, table, probe, "23505", "uk_refunds_request");
        softly.assertAll();
    }

    // IT-42-07, IT-35-08, IT-36-07
    @Test
    void deletingAUserKeepsTheMoneyRowsWithoutTheUser() throws Exception {
        UUID staff = user(db, "MODERATOR");
        String order = delivered(db, user(db, "DELIVERY_PERSON"));
        var collection = with(collection(order), Map.of("actor_user_id", literal(staff), "voided_at", "now()",
                "void_reason", "'Reason'", "void_order_version", "5", "voided_by_user_id", literal(staff)));
        insert(db, "cod_collections", collection);
        var request = with(decided(refundRequest(order), "APPROVED"), Map.of("approved_amount", "100.00",
                "decision_reason", "'R'", "decided_by_user_id", literal(staff)));
        insert(db, "refund_requests", request);
        var refund = with(refund(order, request.get("id")), Map.of("recorded_by_user_id", literal(staff)));
        insert(db, "refunds", refund);
        // How many of the User columns are set, then every other column.
        var reads = new LinkedHashMap<String, String>();
        reads.put("cod_collections", read("cod_collections", collection.get("id"),
                "actor_user_id,voided_by_user_id"));
        reads.put("refund_requests", read("refund_requests", request.get("id"), "decided_by_user_id"));
        reads.put("refunds", read("refunds", refund.get("id"), "recorded_by_user_id"));
        var before = new LinkedHashMap<String, String>();
        for (var entry : reads.entrySet()) before.put(entry.getKey(), db.single(entry.getValue(), String.class));

        db.update("WITH roles AS (DELETE FROM user_roles WHERE user_id = ?) DELETE FROM users WHERE id = ?",
                staff, staff);

        var softly = new SoftAssertions();
        for (var entry : reads.entrySet()) {
            String kept = before.get(entry.getKey());
            softly.assertThat(db.query(entry.getValue(), row -> row.getString(1)))
                    .as("%s keeps the record and only loses the User", entry.getKey())
                    .containsExactly("0" + kept.substring(kept.indexOf(' ')));
        }
        softly.assertAll();
    }

    private static String read(String table, String id, String users) {
        return "SELECT num_nonnulls(" + users + ") || ' ' || (to_jsonb(r) - string_to_array('" + users
                + "', ','))::text FROM " + table + " r WHERE id = " + id;
    }

    /** A Delivered guest Order of 117.25, as an SQL literal of its id. */
    private static String delivered(TestDatabase database, UUID person) throws SQLException {
        return orderIn(database, null, person, "DELIVERED");
    }

    /** The request moved to {@code state} on version 6, still without an amount or a reason. */
    private static Map<String, String> decided(Map<String, String> request, String state) {
        return with(request, Map.of("state", "'" + state + "'", "decided_at", "now()", "decided_order_version", "6"));
    }

    /** Inserts a copy of {@code base} with the columns and literals in turn and expects the refusal. */
    private static void refusedRow(SoftAssertions softly, String table, Map<String, String> base, String sqlState,
                                   String name, String... changes) {
        var changed = new LinkedHashMap<String, String>();
        for (int i = 0; i < changes.length; i += 2) changed.put(changes[i], changes[i + 1]);
        String label = table + " " + base.getOrDefault("state", "") + " " + String.join(" ", changes);
        refused(softly, label, () -> insert(db, table, with(base, changed)), sqlState, name);
    }

    private static void check(SoftAssertions softly, String table, Map<String, String> base, String constraint,
                              String... changes) {
        refusedRow(softly, table, base, "23514", constraint, changes);
    }

    private static List<String> columns(String table) throws SQLException {
        return db.query("SELECT column_name || '|' || data_type || '|' || is_nullable || '|' || "
                + "COALESCE(character_maximum_length::text, '') || '|' || COALESCE(numeric_precision::text, '') "
                + "|| '|' || COALESCE(numeric_scale::text, '') FROM information_schema.columns "
                + "WHERE table_schema = ? AND table_name = ?", row -> row.getString(1), db.schema(), table);
    }

    private static org.assertj.core.api.AbstractStringAssert<?> index(SoftAssertions softly, String name)
            throws SQLException {
        return softly.assertThat(db.single("SELECT coalesce(max(indexdef), 'missing') FROM pg_indexes "
                + "WHERE schemaname = ? AND indexname = ?", String.class, db.schema(), name)).as(name);
    }
}
