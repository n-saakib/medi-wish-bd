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
import java.util.Set;
import java.util.UUID;

import static bd.mediwish.testsupport.Migrations.refused;
import static bd.mediwish.testsupport.OrderRows.VERIFIER;
import static bd.mediwish.testsupport.OrderRows.account;
import static bd.mediwish.testsupport.OrderRows.assignment;
import static bd.mediwish.testsupport.OrderRows.cancellationRequest;
import static bd.mediwish.testsupport.OrderRows.delivery;
import static bd.mediwish.testsupport.OrderRows.guest;
import static bd.mediwish.testsupport.OrderRows.insert;
import static bd.mediwish.testsupport.OrderRows.line;
import static bd.mediwish.testsupport.OrderRows.literal;
import static bd.mediwish.testsupport.OrderRows.outbox;
import static bd.mediwish.testsupport.OrderRows.refundRequest;
import static bd.mediwish.testsupport.OrderRows.revision;
import static bd.mediwish.testsupport.OrderRows.statusChange;
import static bd.mediwish.testsupport.OrderRows.user;
import static bd.mediwish.testsupport.OrderRows.with;

/**
 * What the database refuses for Orders and every record that hangs from an Order. No application is started; all tests
 * share one migrated schema and create their own Orders and Users. A refused row has exactly one fault, because
 * PostgreSQL reports the first failing check in name order.
 */
@Tag("integration")
@Tag("regression")
@Tag("migration")
class OrderMigrationIT {
    private static final List<String> STATUSES = List.of("PLACED", "CONFIRMED", "READY_FOR_DELIVERY",
            "OUT_FOR_DELIVERY", "FAILED_DELIVERY", "DELIVERED", "RETURNED", "CANCELLED");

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

    // IT-9, IT-4 (027), IT-37-08, IT-39-08, IT-40-08, IT-41-08
    @Test
    void orderConstraintsRefuseInvalidRows() throws Exception {
        UUID customer = user(db, "CUSTOMER");
        var account = account(customer);
        var guest = guest();
        insert(db, "orders", account);
        insert(db, "orders", guest);
        var softly = new SoftAssertions();
        check(softly, "orders", account, "ck_orders_tracking", "tracking_number", "'MW-ABCD-EFGI'"); // I is excluded
        check(softly, "orders", account, "ck_orders_tracking", "tracking_number", "'mw-abcd-efgh'");
        check(softly, "orders", account, "ck_orders_status", "status", "'SHIPPED'");
        check(softly, "orders", account, "ck_orders_payment", "payment_method", "'CARD'");
        check(softly, "orders", account, "ck_orders_recipient", "recipient_name", "' '");
        check(softly, "orders", account, "ck_orders_mobile", "mobile", "'0170000000'");
        check(softly, "orders", account, "ck_orders_address", "address_line", "' '");
        check(softly, "orders", account, "ck_orders_city", "city", "' '");
        check(softly, "orders", account, "ck_orders_items", "items_total", "0.00", "original_total", "17.25");
        check(softly, "orders", account, "ck_orders_saving", "saving_total", "-0.01");
        check(softly, "orders", account, "ck_orders_fee", "delivery_fee", "-0.01", "original_total", "99.99");
        check(softly, "orders", account, "ck_orders_total", "original_total", "117.26");
        // Exactly one owner, and a guest always has an Argon2id verifier.
        check(softly, "orders", guest, "ck_orders_actor", "guest_password_verifier", "NULL");
        check(softly, "orders", guest, "ck_orders_actor", "guest_password_verifier", "'{noop}synthetic'");
        check(softly, "orders", account, "ck_orders_actor", "guest_binding_hash", "'" + "b".repeat(64) + "'");
        check(softly, "orders", account, "ck_orders_actor", "guest_password_verifier", VERIFIER);
        check(softly, "orders", guest, "ck_orders_actor", "customer_user_id", literal(customer));
        check(softly, "orders", account, "ck_orders_actor", "customer_user_id", "NULL");

        refusedRow(softly, "orders", account, "23505", "uk_orders_tracking",
                "tracking_number", account.get("tracking_number"));
        refusedRow(softly, "orders", account, "23505", "uk_orders_account_placement",
                "placement_id", account.get("placement_id"));
        refusedRow(softly, "orders", guest, "23505", "uk_orders_guest_placement",
                "placement_id", guest.get("placement_id"));
        // The same placement id in another scope is its own placement.
        accepted(softly, "orders", account, "customer_user_id", literal(user(db, "CUSTOMER")),
                "placement_id", account.get("placement_id"));
        accepted(softly, "orders", guest, "guest_binding_hash", "'" + "c".repeat(64) + "'",
                "placement_id", guest.get("placement_id"));
        accepted(softly, "orders", guest, "placement_id", account.get("placement_id"));

        // An insert that names only the columns of 025 gets the later columns' defaults.
        String order = account.get("id");
        softly.assertThat(db.single("SELECT concat_ws(' ', guest_credential_version, version, contents_revision, "
                        + "revision_number) FROM orders WHERE id = " + order, String.class))
                .as("credential version, version, contents revision and revision number").isEqualTo("1 0 1 1");
        checkUpdate(softly, "orders", order, "ck_orders_guest_credential_version",
                "guest_credential_version = 0", "guest_credential_version = -1");
        acceptedUpdate(softly, "orders", order, "guest_credential_version = 2");
        checkUpdate(softly, "orders", order, "ck_orders_version", "version = -1");
        checkUpdate(softly, "orders", order, "ck_orders_contents_revision", "contents_revision = 0");
        checkUpdate(softly, "orders", order, "ck_orders_revision_number",
                "revision_number = 0", "revision_number = 22", "revision_number = -1");
        acceptedUpdate(softly, "orders", order, "revision_number = 1", "revision_number = 21");
        for (String column : List.of("guest_credential_version", "version", "contents_revision", "revision_number")) {
            refused(softly, "orders " + column + " = NULL", () -> update("orders", order, column + " = NULL"),
                    "23502", column);
        }

        // Ready and later need a Delivery person; Out and later also need the dispatched snapshot.
        String person = literal(user(db, "DELIVERY_PERSON"));
        check(softly, "orders", account, "ck_orders_assignee", "status", "'READY_FOR_DELIVERY'");
        for (String status : List.of("FAILED_DELIVERY", "DELIVERED", "RETURNED")) {
            check(softly, "orders", account, "ck_orders_assignee", "status", "'" + status + "'",
                    "dispatched_contents_revision", "1", "dispatched_at", "now()");
            check(softly, "orders", account, "ck_orders_dispatch", "status", "'" + status + "'",
                    "delivery_person_user_id", person);
        }
        String out = "'OUT_FOR_DELIVERY'";
        check(softly, "orders", account, "ck_orders_dispatch", "status", out, "delivery_person_user_id", person);
        check(softly, "orders", account, "ck_orders_dispatch", "status", out, "delivery_person_user_id", person,
                "dispatched_contents_revision", "2", "dispatched_at", "now()");
        check(softly, "orders", account, "ck_orders_dispatch", "status", out, "delivery_person_user_id", person,
                "dispatched_contents_revision", "1");
        check(softly, "orders", account, "ck_orders_dispatch", "status", out, "delivery_person_user_id", person,
                "dispatched_at", "now()");
        check(softly, "orders", account, "ck_orders_dispatch", "status", "'CONFIRMED'",
                "dispatched_contents_revision", "1", "dispatched_at", "now()");
        var ready = with(account, Map.of("status", "'READY_FOR_DELIVERY'", "delivery_person_user_id", person));
        accepted(softly, "Ready with a Delivery person", () -> insert(db, "orders", ready));
        acceptedUpdate(softly, "orders", ready.get("id"),
                "status = 'OUT_FOR_DELIVERY', dispatched_contents_revision = 1, dispatched_at = now()");
        softly.assertAll();
    }

    // IT-9
    @Test
    void orderLineConstraintsRefuseInvalidRows() throws Exception {
        String order = guestOrder();
        var first = line(order, 1);
        insert(db, "order_lines", first);
        var third = line(order, 3);
        var softly = new SoftAssertions();
        accepted(softly, "order_lines", line(order, 2), "mrp", "NULL", "generic_name", "NULL", "discount_id", "NULL",
                "discount_target_type", "NULL", "discount_kind", "NULL", "discount_value", "NULL",
                "unit_price", "10.00", "unit_saving", "0.00", "line_total", "20.00");
        for (int number : new int[] {0, 51}) {
            refused(softly, "line number " + number, () -> insert(db, "order_lines", line(order, number)),
                    "23514", "ck_order_lines_number");
        }
        check(softly, "order_lines", third, "ck_order_lines_item_type", "item_type", "'SERVICE'");
        check(softly, "order_lines", third, "ck_order_lines_quantity", "quantity", "0", "line_total", "0.00");
        check(softly, "order_lines", third, "ck_order_lines_quantity", "quantity", "100", "line_total", "900.00");
        // No consistent row has a zero selling price; "selling" precedes "unit" in name order.
        check(softly, "order_lines", third, "ck_order_lines_selling", "selling_price", "0.00");
        check(softly, "order_lines", third, "ck_order_lines_price",
                "unit_price", "0.00", "unit_saving", "10.00", "line_total", "0.00");
        check(softly, "order_lines", third, "ck_order_lines_saving",
                "unit_saving", "-1.00", "unit_price", "11.00", "line_total", "22.00");
        check(softly, "order_lines", third, "ck_order_lines_unit", "unit_saving", "2.00");
        check(softly, "order_lines", third, "ck_order_lines_total", "line_total", "18.01");
        for (String column : List.of("discount_id", "discount_target_type", "discount_kind", "discount_value")) {
            check(softly, "order_lines", third, "ck_order_lines_discount", column, "NULL");
        }
        refused(softly, "one line number twice", () -> insert(db, "order_lines", line(order, 1)),
                "23505", "pk_order_lines");
        refusedRow(softly, "order_lines", third, "23505", "uk_order_lines_item", "item_id", first.get("item_id"));
        softly.assertAll();
    }

    // IT-34-05, IT-37-08, IT-38-08, IT-40-08, IT-41-08, IT-43-08
    @Test
    void statusChangeConstraintsRefuseInvalidRows() throws Exception {
        var allowed = Set.of("PLACED>CONFIRMED", "PLACED>CANCELLED", "CONFIRMED>CANCELLED",
                "READY_FOR_DELIVERY>CANCELLED", "CONFIRMED>READY_FOR_DELIVERY", "READY_FOR_DELIVERY>OUT_FOR_DELIVERY",
                "OUT_FOR_DELIVERY>DELIVERED", "OUT_FOR_DELIVERY>FAILED_DELIVERY", "OUT_FOR_DELIVERY>RETURNED",
                "FAILED_DELIVERY>OUT_FOR_DELIVERY", "FAILED_DELIVERY>RETURNED");
        String order = guestOrder();
        long version = 0;
        var softly = new SoftAssertions();
        for (String from : STATUSES) {
            for (String to : STATUSES) {
                var change = statusChange(order, from, to, ++version);
                // A failed attempt needs its note, so that only the transition can refuse the row.
                if (to.equals("FAILED_DELIVERY")) change.put("note", "'Synthetic note'");
                if (allowed.contains(from + ">" + to)) {
                    accepted(softly, from + " to " + to, () -> insert(db, "order_status_changes", change));
                } else {
                    refused(softly, from + " to " + to, () -> insert(db, "order_status_changes", change),
                            "23514", "ck_order_status_changes_transition");
                }
            }
        }
        var failed = statusChange(order, "OUT_FOR_DELIVERY", "FAILED_DELIVERY", 100);
        var delivered = statusChange(order, "OUT_FOR_DELIVERY", "DELIVERED", 101);
        var returned = statusChange(order, "FAILED_DELIVERY", "RETURNED", 102);
        var confirmed = statusChange(order, "PLACED", "CONFIRMED", 103);
        var cancelled = statusChange(order, "CONFIRMED", "CANCELLED", 104);
        var byCustomer = statusChange(order, "PLACED", "CANCELLED", 105);
        check(softly, "order_status_changes", confirmed, "ck_order_status_changes_transition",
                "to_status", "'SHIPPED'");

        String table = "order_status_changes", note = "ck_order_status_changes_note";
        check(softly, table, failed, note, "note", "NULL");
        check(softly, table, failed, note, "note", "'   '");
        accepted(softly, table, failed, "note", "'" + "n".repeat(500) + "'");
        refused(softly, "a note of 501 characters",
                () -> insert(db, table, with(failed, Map.of("note", "'" + "n".repeat(501) + "'"))), "22001", null);
        check(softly, table, delivered, note, "note", "'a note'");
        check(softly, table, returned, note, "note", "'a note'");
        check(softly, table, confirmed, note, "note", "'a note'");
        check(softly, table, cancelled, note, "note", "'   '");
        accepted(softly, table, cancelled, "note", "'Synthetic reason'");
        check(softly, table, byCustomer, note, "note", "'Synthetic reason'", "by_customer", "TRUE");

        String customer = "ck_order_status_changes_by_customer";
        check(softly, table, confirmed, customer, "by_customer", "TRUE");
        check(softly, table, byCustomer, customer, "by_customer", "TRUE",
                "actor_user_id", literal(user(db, "MODERATOR")));
        accepted(softly, table, byCustomer, "by_customer", "TRUE");

        check(softly, table, confirmed, "ck_order_status_changes_version", "order_version", "0");
        refusedRow(softly, table, confirmed, "23505", "uk_order_status_changes_version", "order_version", "2");
        refusedRow(softly, table, confirmed, "23503", "order_status_changes_order_id_fkey",
                "order_id", literal(UUID.randomUUID()));
        refusedRow(softly, table, confirmed, "23503", "order_status_changes_actor_user_id_fkey",
                "actor_user_id", literal(UUID.randomUUID()));
        softly.assertAll();
    }

    // IT-9, IT-34-05, IT-35-08, IT-36-07, IT-38-08, IT-39-08, IT-41-08
    @Test
    void outboxConstraintsRefuseInvalidRows() throws Exception {
        String order = guestOrder();
        var softly = new SoftAssertions();
        for (String type : List.of("ORDER_PLACED", "ORDER_CONFIRMED", "ORDER_REJECTED", "ORDER_DELIVERED",
                "ORDER_RETURNED", "ORDER_CANCELLED")) {
            accepted(softly, type, () -> insert(db, "outbox_events", outbox(order, type)));
            refused(softly, "a second " + type, () -> insert(db, "outbox_events", outbox(order, type)),
                    "23505", "uk_outbox_events_order");
        }
        for (String type : List.of("ORDER_OUT_FOR_DELIVERY", "ORDER_DELIVERY_FAILED", "ORDER_REVISED")) {
            for (String which : List.of("a first ", "a second ")) {
                accepted(softly, which + type, () -> insert(db, "outbox_events", outbox(order, type)));
            }
        }

        var first = refundRequest(order);
        insert(db, "refund_requests", first);
        var types = List.of("REFUND_REQUESTED", "REFUND_APPROVED", "REFUND_REJECTED", "REFUND_COMPLETED");
        for (String type : types) {
            var row = refundOutbox(order, type, first.get("id"));
            refused(softly, type + " without a request", () -> insert(db, "outbox_events", outbox(order, type)),
                    "23514", "ck_outbox_events_refund");
            accepted(softly, type, () -> insert(db, "outbox_events", row));
            refused(softly, "a second " + type + " of one request",
                    () -> insert(db, "outbox_events", with(row, Map.of())), "23505", "uk_outbox_events_refund");
        }
        // A second request of the same Order has its own notices.
        acceptedUpdate(softly, "refund_requests", first.get("id"), "state = 'REJECTED', decision_reason = 'R', "
                + "decided_at = now(), decided_order_version = 6");
        var second = refundRequest(order);
        insert(db, "refund_requests", second);
        for (String type : types) {
            accepted(softly, type + " of a second request",
                    () -> insert(db, "outbox_events", refundOutbox(order, type, second.get("id"))));
        }

        check(softly, "outbox_events", outbox(order, "ORDER_SHIPPED"), "ck_outbox_events_type");
        check(softly, "outbox_events", outbox(order, "REFUND_PAID"), "ck_outbox_events_type");
        refused(softly, "a request on ORDER_CONFIRMED",
                () -> insert(db, "outbox_events", refundOutbox(guestOrder(), "ORDER_CONFIRMED", second.get("id"))),
                "23514", "ck_outbox_events_refund");
        refused(softly, "an unknown request", () -> insert(db, "outbox_events",
                        refundOutbox(order, "REFUND_REQUESTED", literal(UUID.randomUUID()))),
                "23503", "outbox_events_refund_request_id");
        refused(softly, "an unknown Order",
                () -> insert(db, "outbox_events", outbox(literal(UUID.randomUUID()), "ORDER_PLACED")),
                "23503", "outbox_events_order_id_fkey");
        softly.assertAll();
    }

    // IT-26-07, IT-52-08
    @Test
    void deliveryConstraintsRefuseInvalidRows() throws Exception {
        String event = event(), table = "notification_deliveries", shape = "ck_notification_deliveries_shape";
        var valid = delivery(event);
        insert(db, table, valid);
        var other = delivery(event());
        var softly = new SoftAssertions();
        refusedRow(softly, table, valid, "23505", "uk_notification_deliveries_event_channel");
        refusedRow(softly, table, valid, "23505", "uk_notification_deliveries_key",
                "channel", "'EMAIL'", "dedupe_key", valid.get("dedupe_key"));
        refusedRow(softly, table, valid, "23503", "notification_deliveries_outbox_event_id_fkey",
                "outbox_event_id", literal(UUID.randomUUID()));
        softly.assertThat(db.single("SELECT confupdtype::text || confdeltype::text FROM pg_constraint "
                        + "WHERE conname = 'notification_deliveries_outbox_event_id_fkey' "
                        + "AND connamespace = ?::regnamespace", String.class, db.schema()))
                .as("NO ACTION on update and delete").isEqualTo("aa");
        refused(softly, "deleting an event that has a delivery",
                () -> db.update("DELETE FROM outbox_events WHERE id = " + event),
                "23503", "notification_deliveries_outbox_event_id_fkey");

        check(softly, table, other, "ck_notification_deliveries_channel", "channel", "'PUSH'");
        check(softly, table, other, "ck_notification_deliveries_key", "dedupe_key", "'" + "I".repeat(20) + "'");
        check(softly, table, other, "ck_notification_deliveries_attempts", "attempts", "-1");
        check(softly, table, other, "ck_notification_deliveries_outcome", "outcome", "'TIMEOUT'");
        for (String outcome : List.of("REJECTED", "NO_RECIPIENT", "LOCAL_FAILURE", "PROVIDER_UNAVAILABLE",
                "PROVIDER_UNKNOWN", "INTERRUPTED")) {
            acceptedUpdate(softly, table, valid.get("id"), "outcome = '" + outcome + "'");
        }
        check(softly, table, other, shape, "state", "'SENT'");
        check(softly, table, other, shape, "state", "'SENDING'", "next_attempt_at", "NULL", "claimed_until", "now()");
        check(softly, table, other, shape, "state", "'UNKNOWN'", "next_attempt_at", "NULL", "attempts", "5",
                "outcome", "'PROVIDER_UNAVAILABLE'");
        check(softly, table, other, shape, "state", "'FAILED'", "next_attempt_at", "NULL");
        // The shape check names any bad state first; without it the state check does. Rolled back: the schema is shared.
        refused(softly, "an unknown state", () -> {
            try (var connection = db.connect(); var statement = connection.createStatement()) {
                connection.setAutoCommit(false);
                try {
                    statement.execute("ALTER TABLE notification_deliveries DROP CONSTRAINT " + shape);
                    statement.execute("UPDATE notification_deliveries SET state = 'DONE' WHERE id = " + valid.get("id"));
                } finally {
                    connection.rollback();
                }
            }
        }, "23514", "ck_notification_deliveries_state");

        // A follow-up names a User only together with its time.
        String staff = literal(user(db, "MODERATOR"));
        checkUpdate(softly, table, valid.get("id"), "ck_notification_deliveries_follow_up",
                "followed_up_by = " + staff);
        acceptedUpdate(softly, table, valid.get("id"), "followed_up_at = now()",
                "followed_up_at = now(), followed_up_by = " + staff);
        softly.assertAll();
    }

    // IT-37-08, IT-40-08
    @Test
    void reviewAndAssignmentConstraintsRefuseInvalidRows() throws Exception {
        String order = guestOrder(), table = "order_reviews", reason = "ck_order_reviews_reason";
        var softly = new SoftAssertions();
        var approved = review(order, "APPROVED", 1, 1);
        check(softly, table, approved, "ck_order_reviews_decision", "decision", "'WITHDRAWN'");
        check(softly, table, approved, reason, "reason", "'Synthetic'");
        check(softly, table, approved, reason, "decision", "'REJECTED'", "reason", "'   '");
        check(softly, table, approved, reason, "decision", "'REJECTED'");
        check(softly, table, approved, "ck_order_reviews_revision", "contents_revision", "0");
        check(softly, table, approved, "ck_order_reviews_version", "order_version", "0");
        refused(softly, "a reason of 501 characters", () -> insert(db, table, with(review(order, "REJECTED", 1, 1),
                Map.of("reason", "'" + "x".repeat(501) + "'"))), "22001", "character varying(500)");
        accepted(softly, "an approval", () -> insert(db, table, approved));
        refusedRow(softly, table, review(order, "REJECTED", 1, 1), "23505", "uk_order_reviews_version",
                "reason", "'Synthetic'");
        refusedRow(softly, table, review(order, "APPROVED", 1, 2), "23505", "uk_order_reviews_approval");
        accepted(softly, table, review(order, "APPROVED", 2, 2));
        accepted(softly, table, review(order, "REJECTED", 2, 3), "reason", "'" + "y".repeat(500) + "'");
        refusedRow(softly, table, review(order, "REJECTED", 2, 4), "23505", "uk_order_reviews_rejection",
                "reason", "'Synthetic'");
        refusedRow(softly, table, approved, "23503", "order_reviews_order_id_fkey",
                "order_id", literal(UUID.randomUUID()));

        var unassigned = assignment(order, null, 1);
        check(softly, "order_assignments", unassigned, "ck_order_assignments_version", "order_version", "0");
        accepted(softly, "an assignment without a person", () -> insert(db, "order_assignments", unassigned));
        refusedRow(softly, "order_assignments", unassigned, "23505", "uk_order_assignments_version");
        softly.assertAll();
    }

    // IT-39-08
    @Test
    void revisionConstraintsRefuseInvalidRows() throws Exception {
        String order = guestOrder(), table = "order_revisions";
        insert(db, "order_lines", line(order, 1));
        var softly = new SoftAssertions();
        for (String number : List.of("2", "21")) {
            accepted(softly, table, revision(order), "revision_number", number, "order_version", number);
        }
        db.update("DELETE FROM order_revisions WHERE order_id = " + order);
        for (String number : List.of("1", "22", "0")) {
            check(softly, table, revision(order), "ck_order_revisions_number", "revision_number", number);
        }
        insert(db, table, revision(order));
        var next = with(revision(order), Map.of("revision_number", "3", "order_version", "2"));
        refusedRow(softly, table, next, "23505", "uk_order_revisions_number", "revision_number", "2");
        refusedRow(softly, table, next, "23505", "uk_order_revisions_version", "order_version", "1");
        check(softly, table, next, "ck_order_revisions_version", "order_version", "0");
        check(softly, table, next, "ck_order_revisions_version", "order_version", "-1");
        check(softly, table, next, "ck_order_revisions_money", "items_total", "0.00", "total", "17.25");
        check(softly, table, next, "ck_order_revisions_money", "saving_total", "-0.01");
        check(softly, table, next, "ck_order_revisions_money", "delivery_fee", "-1.00", "total", "49.00");
        check(softly, table, next, "ck_order_revisions_total", "total", "67.26");
        check(softly, table, next, "ck_order_revisions_note", "note", "''");
        check(softly, table, next, "ck_order_revisions_note", "note", "'   '");
        accepted(softly, table, next, "delivery_fee", "0.00", "total", "50.00");

        String lines = "order_revision_lines", quantity = "ck_order_revision_lines_quantity";
        accepted(softly, "an unchanged line", () -> revisionLine(order, 2, 1, 2, 2, "100.00"));
        refused(softly, "one line twice in a revision", () -> revisionLine(order, 2, 1, 2, 2, "100.00"),
                "23505", "pk_order_revision_lines");
        accepted(softly, "a reduced line", () -> revisionLine(order, 3, 1, 2, 1, "50.00"));
        String second = guestOrder();
        insert(db, "order_lines", line(second, 1));
        insert(db, "order_lines", line(second, 2));
        insert(db, table, revision(second));
        accepted(softly, "a removed line", () -> revisionLine(second, 2, 1, 2, 0, "0.00"));
        for (int[] pair : new int[][] {{2, 3}, {2, -1}, {100, 100}, {100, 99}}) {
            refused(softly, lines + " from " + pair[0] + " to " + pair[1],
                    () -> revisionLine(second, 2, 2, pair[0], pair[1], "10.00"), "23514", quantity);
        }
        for (String total : List.of("10.00", "0.01")) {
            refused(softly, "a removed line with total " + total, () -> revisionLine(second, 2, 2, 2, 0, total),
                    "23514", "ck_order_revision_lines_total");
        }
        refused(softly, "a negative line total", () -> revisionLine(second, 2, 2, 2, 1, "-1.00"),
                "23514", "ck_order_revision_lines_total");
        refused(softly, "a line of an unknown revision", () -> revisionLine(second, 9, 1, 2, 1, "50.00"),
                "23503", "fk_order_revision_lines_revision");
        refused(softly, "a revision of an unknown line", () -> revisionLine(second, 2, 7, 2, 1, "50.00"),
                "23503", "fk_order_revision_lines_line");
        softly.assertAll();
    }

    // IT-38-08, IT-43-08
    @Test
    void cancellationConstraintsRefuseInvalidRows() throws Exception {
        String requests = "cancellation_requests", notes = "cancellation_request_notes";
        String first = guestOrder(), second = guestOrder(), third = guestOrder();
        var softly = new SoftAssertions();
        accepted(softly, requests, cancellationRequest(first), "order_version", "1");
        accepted(softly, requests, cancellationRequest(second), "reason", "'STORE_CAUSED'",
                "note", "'" + "n".repeat(500) + "'");
        String padded = guestOrder(); // the application strips the note, the database keeps it
        accepted(softly, requests, cancellationRequest(padded), "note", "'  padded  '");
        refusedRow(softly, requests, cancellationRequest(first), "23505", "uk_cancellation_requests_order",
                "reason", "'STORE_CAUSED'");
        var request = cancellationRequest(third);
        for (String reason : List.of("'OTHER'", "'customer_request'", "''", "'CUSTOMER_REQUEST '")) {
            check(softly, requests, request, "ck_cancellation_requests_reason", "reason", reason);
        }
        check(softly, requests, request, "ck_cancellation_requests_note", "note", "''");
        check(softly, requests, request, "ck_cancellation_requests_note", "note", "'   '");
        check(softly, requests, request, "ck_cancellation_requests_version", "order_version", "0");
        check(softly, requests, request, "ck_cancellation_requests_version", "order_version", "-1");
        refused(softly, "a request note of 501 characters",
                () -> insert(db, requests, with(request, Map.of("note", "'" + "n".repeat(501) + "'"))), "22001", null);
        refusedRow(softly, requests, request, "23503", "cancellation_requests_order_id_fkey",
                "order_id", literal(UUID.randomUUID()));
        refusedRow(softly, requests, request, "23502", "reason", "reason", "NULL");
        accepted(softly, "the third request once clean", () -> insert(db, requests, request));

        accepted(softly, notes, requestNote(first), "order_version", "2");
        accepted(softly, notes, requestNote(first), "order_version", "3", "note", "'" + "n".repeat(500) + "'");
        accepted(softly, "the same version on another Order",
                () -> insert(db, notes, with(requestNote(second), Map.of("order_version", "2"))));
        var note = requestNote(first);
        refusedRow(softly, notes, note, "23505", "uk_cancellation_request_notes_version", "order_version", "2");
        check(softly, notes, note, "ck_cancellation_request_notes_note", "note", "''");
        check(softly, notes, note, "ck_cancellation_request_notes_note", "note", "'   '");
        check(softly, notes, note, "ck_cancellation_request_notes_version", "order_version", "0");
        check(softly, notes, note, "ck_cancellation_request_notes_version", "order_version", "-1");
        refused(softly, "a coordination note of 501 characters",
                () -> insert(db, notes, with(note, Map.of("note", "'" + "n".repeat(501) + "'"))), "22001", null);
        String unasked = guestOrder();
        refused(softly, "a note without a request", () -> insert(db, notes, requestNote(unasked)),
                "23503", "cancellation_request_notes_order_id_fkey");
        refused(softly, "deleting a request that has notes",
                () -> db.update("DELETE FROM cancellation_requests WHERE order_id = " + first),
                "23503", "cancellation_request_notes_order_id_fkey");
        softly.assertThat(db.update("DELETE FROM cancellation_requests WHERE order_id = " + padded))
                .as("a request without notes can be deleted").isOne();

        var keyed = cancellationRequest(unasked);
        insert(db, requests, keyed);
        refused(softly, "a repeated request id", () -> insert(db, requests,
                        with(cancellationRequest(guestOrder()), Map.of("id", keyed.get("id")))),
                "23505", "cancellation_requests_pkey");
        var keyedNote = requestNote(unasked);
        insert(db, notes, keyedNote);
        refused(softly, "a repeated note id", () -> insert(db, notes,
                        with(requestNote(unasked), Map.of("id", keyedNote.get("id"), "order_version", "7"))),
                "23505", "cancellation_request_notes_pkey");

        // The store's cutoff is one of the three states before dispatch; the schema is shared, so it ends at Ready.
        for (String value : List.of("CONFIRMED", "OUT_FOR_DELIVERY", "READY_FOR_DELIVERY")) {
            acceptedUpdate(softly, "store_settings", "1", "cancellation_cutoff = '" + value + "'");
        }
        for (String value : List.of("PLACED", "DELIVERED", "confirmed")) {
            checkUpdate(softly, "store_settings", "1", "ck_store_settings_cancellation_cutoff",
                    "cancellation_cutoff = '" + value + "'");
        }
        String changes = "cancellation_cutoff_changes";
        var change = cutoffChange();
        for (String column : List.of("old_cutoff", "new_cutoff", "occurred_at")) {
            refusedRow(softly, changes, change, "23502", column, column, "NULL");
        }
        check(softly, changes, change, "ck_cancellation_cutoff_changes_old", "old_cutoff", "'PLACED'");
        check(softly, changes, change, "ck_cancellation_cutoff_changes_new", "new_cutoff", "'DELIVERED'");
        check(softly, changes, change, "ck_cancellation_cutoff_changes_differ", "old_cutoff", "'CONFIRMED'");
        accepted(softly, "a cutoff change", () -> insert(db, changes, change));
        softly.assertAll();
    }

    // C9, IT-26-07, IT-34-05, IT-40-08, IT-41-08, IT-52-08
    @Test
    void theOrderIndexesAreAsTheContractSays() throws Exception {
        var softly = new SoftAssertions();
        index(softly, "ix_orders_guest_mobile").contains("(mobile, placed_at, id)", "WHERE (customer_user_id IS NULL)")
                .doesNotContain("UNIQUE");
        index(softly, "ix_orders_status_placed").endsWith("(status, placed_at, id)");
        index(softly, "ix_orders_delivery_person").contains("READY_FOR_DELIVERY", "OUT_FOR_DELIVERY")
                .doesNotContain("FAILED_DELIVERY", "'DELIVERED'", "RETURNED");
        index(softly, "ix_outbox_events_order").contains("(order_id)").doesNotContain("UNIQUE");
        index(softly, "ix_notification_deliveries_due").contains("(next_attempt_at)", "'PENDING'");
        index(softly, "ix_notification_deliveries_lease").contains("(claimed_until)", "'SENDING'");
        index(softly, "ix_cancellation_cutoff_changes_occurred").endsWith("(occurred_at DESC, id DESC)");
        softly.assertAll();
    }

    // IT-26-07, IT-37-08, IT-38-08, IT-39-08, IT-40-08, IT-43-08, IT-52-08
    @Test
    void deletingAUserKeepsEveryOrderRecordWithoutTheUser() throws Exception {
        UUID staff = user(db, "MODERATOR");
        String actor = literal(staff), order = guestOrder();
        var records = new LinkedHashMap<String, Map<String, String>>();
        records.put("order_status_changes", statusChange(order, "PLACED", "CONFIRMED", 1));
        records.put("order_reviews", review(order, "APPROVED", 1, 1));
        records.put("order_assignments", assignment(order, staff, 1));
        records.put("order_revisions", revision(order));
        records.put("cancellation_requests", cancellationRequest(order));
        records.put("cancellation_request_notes", requestNote(order));
        records.put("cancellation_cutoff_changes", cutoffChange());
        records.put("notification_deliveries", delivery(event()));
        var reads = new LinkedHashMap<String, String>();
        var before = new LinkedHashMap<String, String>();
        for (var entry : records.entrySet()) {
            String table = entry.getKey();
            var row = entry.getValue();
            String users = switch (table) {
                case "order_assignments" -> "actor_user_id,delivery_person_user_id";
                case "notification_deliveries" -> "followed_up_by";
                default -> "actor_user_id";
            };
            for (String column : users.split(",")) row.put(column, actor);
            if (table.equals("notification_deliveries")) row.put("followed_up_at", "now()");
            insert(db, table, row);
            // How many of the User columns are set, then every other column.
            reads.put(table, "SELECT num_nonnulls(" + users + ") || ' ' || (to_jsonb(r) - string_to_array('" + users
                    + "', ','))::text FROM " + table + " r WHERE id = " + row.get("id"));
            before.put(table, db.single(reads.get(table), String.class));
        }

        db.update("WITH roles AS (DELETE FROM user_roles WHERE user_id = ?) DELETE FROM users WHERE id = ?",
                staff, staff);

        var softly = new SoftAssertions();
        for (var read : reads.entrySet()) {
            String kept = before.get(read.getKey());
            softly.assertThat(db.query(read.getValue(), row -> row.getString(1)))
                    .as("%s keeps the record and only loses the User", read.getKey())
                    .containsExactly("0" + kept.substring(kept.indexOf(' ')));
        }
        softly.assertAll();
    }

    /** Inserts a copy of {@code base} with the columns and literals in turn and expects the refusal. */
    private static void refusedRow(SoftAssertions softly, String table, Map<String, String> base, String sqlState,
                                   String name, String... changes) {
        refused(softly, table + " " + String.join(" ", changes), () -> insert(db, table, changed(base, changes)),
                sqlState, name);
    }

    private static void check(SoftAssertions softly, String table, Map<String, String> base, String constraint,
                              String... changes) {
        refusedRow(softly, table, base, "23514", constraint, changes);
    }

    private static void accepted(SoftAssertions softly, String table, Map<String, String> base, String... changes) {
        accepted(softly, table + " " + String.join(" ", changes), () -> insert(db, table, changed(base, changes)));
    }

    private static void accepted(SoftAssertions softly, String label, Migrations.Statement statement) {
        try {
            statement.run();
        } catch (SQLException refusal) {
            softly.collectAssertionError(
                    new AssertionError(label + " is accepted, but was refused: " + refusal.getMessage()));
        }
    }

    private static Map<String, String> changed(Map<String, String> base, String... pairs) {
        var changes = new LinkedHashMap<String, String>();
        for (int i = 0; i < pairs.length; i += 2) changes.put(pairs[i], pairs[i + 1]);
        return with(base, changes);
    }

    private static int update(String table, String id, String change) throws SQLException {
        return db.update("UPDATE " + table + " SET " + change + " WHERE id = " + id);
    }

    private static void checkUpdate(SoftAssertions softly, String table, String id, String constraint,
                                    String... changes) {
        for (String change : changes) {
            refused(softly, table + " " + change, () -> update(table, id, change), "23514", constraint);
        }
    }

    private static void acceptedUpdate(SoftAssertions softly, String table, String id, String... changes) {
        for (String change : changes) {
            String label = table + " " + change;
            accepted(softly, label, () -> softly.assertThat(update(table, id, change)).as(label).isOne());
        }
    }

    /** A new guest Order, as an SQL literal of its id. */
    private static String guestOrder() throws SQLException {
        var row = guest();
        insert(db, "orders", row);
        return row.get("id");
    }

    /** The id of a new Order's {@code ORDER_PLACED} event, as an SQL literal. */
    private static String event() throws SQLException {
        var row = outbox(guestOrder(), "ORDER_PLACED");
        insert(db, "outbox_events", row);
        return row.get("id");
    }

    private static Map<String, String> refundOutbox(String order, String type, String request) {
        var row = outbox(order, type);
        row.put("refund_request_id", request);
        return row;
    }

    private static Map<String, String> review(String order, String decision, int revision, int version) {
        return new LinkedHashMap<>(Map.of("id", literal(UUID.randomUUID()), "order_id", order,
                "decision", "'" + decision + "'", "contents_revision", String.valueOf(revision),
                "order_version", String.valueOf(version), "occurred_at", "now()",
                "request_id", "'synthetic-request'"));
    }

    private static Map<String, String> requestNote(String order) {
        return new LinkedHashMap<>(Map.of("id", literal(UUID.randomUUID()), "order_id", order,
                "note", "'Synthetic coordination note'", "order_version", "6", "noted_at", "now()",
                "request_id", "'synthetic-request'"));
    }

    private static Map<String, String> cutoffChange() {
        return new LinkedHashMap<>(Map.of("id", literal(UUID.randomUUID()), "old_cutoff", "'READY_FOR_DELIVERY'",
                "new_cutoff", "'CONFIRMED'", "occurred_at", "now()", "request_id", "'synthetic-request'"));
    }

    private static void revisionLine(String order, int revision, int line, int previous, int quantity, String total)
            throws SQLException {
        db.update("INSERT INTO order_revision_lines (order_id, revision_number, line_number, previous_quantity, "
                + "quantity, line_total) VALUES (" + order + ", " + revision + ", " + line + ", " + previous + ", "
                + quantity + ", " + total + ")");
    }

    private static org.assertj.core.api.AbstractStringAssert<?> index(SoftAssertions softly, String name)
            throws SQLException {
        return softly.assertThat(db.single("SELECT coalesce(max(indexdef), 'missing') FROM pg_indexes "
                + "WHERE schemaname = ? AND indexname = ?", String.class, db.schema(), name)).as(name);
    }
}
