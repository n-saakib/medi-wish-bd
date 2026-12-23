package bd.mediwish.catalog;

import bd.mediwish.closure.ClosureSweep;
import bd.mediwish.order.MostSoldJob;
import bd.mediwish.testsupport.Migrations;
import bd.mediwish.testsupport.OrderRows;
import bd.mediwish.testsupport.TestApplication;
import bd.mediwish.testsupport.TestDatabase;
import org.assertj.core.api.SoftAssertions;
import org.hibernate.exception.ConstraintViolationException;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Tag;
import org.junit.jupiter.api.Test;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.support.TransactionTemplate;

import java.math.BigDecimal;
import java.sql.SQLException;
import java.time.Duration;
import java.time.Instant;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.UUID;

import static bd.mediwish.catalog.DiscountTestApi.items;
import static bd.mediwish.catalog.EnvironmentTestApi.assertClaimRefused;
import static bd.mediwish.catalog.EnvironmentTestApi.changesets;
import static bd.mediwish.catalog.EnvironmentTestApi.holdClaimLock;
import static bd.mediwish.catalog.EnvironmentTestApi.identity;
import static bd.mediwish.catalog.EnvironmentTestApi.refusedStart;
import static bd.mediwish.catalog.EnvironmentTestApi.rows;
import static bd.mediwish.catalog.EnvironmentTestApi.tableExists;
import static bd.mediwish.catalog.MostSoldTestApi.T0;
import static bd.mediwish.catalog.MostSoldTestApi.W_END;
import static bd.mediwish.catalog.MostSoldTestApi.W_START;
import static bd.mediwish.catalog.NotificationTestApi.seedCustomer;
import static bd.mediwish.catalog.NotificationTestApi.seedOrder;
import static bd.mediwish.catalog.NotificationTestApi.t0;
import static bd.mediwish.environment.DeploymentEnvironment.PRODUCTION;
import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.catchThrowable;

/**
 * Upgrades that only a running application finishes: each test writes rows on an older schema (or breaks one on the
 * installed schema), starts the application on it and checks what the application then does with them.
 */
@Tag("integration")
@Tag("migration")
class ApplicationUpgradeMigrationIT {

    @BeforeEach
    void resetProviders() {
        ControlledNotificationProviders.reset();
    }

    // IT-26-07
    @Test
    void anUpgradeFrom025KeepsEveryRowAndDeliversLegacyIntentsOnce() throws Exception {
        try (var db = TestDatabase.create()) {
            Migrations.applyBefore(db, "026-notification-deliveries");
            assertThat(tableExists(db, "notification_deliveries")).isFalse();
            UUID customer = seedCustomer(db, "legacy." + PublicCatalogIT.token() + "@example.test");
            db.update("INSERT INTO saved_addresses(user_id, id, label, recipient_name, mobile, address_line, city, "
                    + "is_default, version, created_at, updated_at) VALUES (?, ?, 'Home', 'Recipient', '01700000002', "
                    + "'House 1', 'City', true, 0, now(), now())", customer, UUID.randomUUID());
            String guest, account, mixed;
            try (var connection = db.connect()) {
                guest = seedOrder(connection, null, t0());
                account = seedOrder(connection, customer, t0());
                mixed = seedOrder(connection, null, t0());
            }
            var columns = Migrations.columns(db);
            columns.keySet().retainAll(Set.of("orders", "order_lines", "outbox_events", "users", "saved_addresses"));
            var before = Migrations.rows(db, columns);
            var outboxColumns = new ArrayList<>(outboxColumns(db));

            Migrations.applyAll(db);

            assertThat(Migrations.rows(db, columns)).as("legacy rows").isEqualTo(before);
            assertThat(db.single("SELECT count(*) FROM orders WHERE version <> 0", Long.class)).isZero();
            assertThat(db.query("SELECT guest_credential_version FROM orders", row -> row.getInt(1)))
                    .as("027 gives existing Orders version 1").containsExactly(1, 1, 1);
            outboxColumns.add("refund_request_id uuid");
            assertThat(outboxColumns(db)).as("still payload-free: only the refund request link is added")
                    .isEqualTo(outboxColumns);
            assertThat(db.single("SELECT count(*) FROM outbox_events WHERE refund_request_id IS NOT NULL", Long.class))
                    .isZero();

            db.update("ALTER TABLE outbox_events DROP CONSTRAINT ck_outbox_events_type, ADD CONSTRAINT "
                    + "ck_outbox_events_type CHECK (event_type IN ('ORDER_PLACED', 'TEST_UNSUPPORTED'))");
            UUID unsupported = UUID.randomUUID();
            db.update("INSERT INTO outbox_events(id, event_type, order_id, created_at) SELECT ?, 'TEST_UNSUPPORTED', id, "
                    + "now() FROM orders WHERE tracking_number = ?", unsupported, mixed);
            var beforePass = Migrations.rows(db, columns);

            var softly = new SoftAssertions();
            try (var application = TestApplication.start(CatalogTestApi.applicationProperties(db.applicationProperties(),
                    3), MovableDiscountCalendar.class, ControlledNotificationProviders.class)) {
                application.bean(MovableDiscountCalendar.Calendar.class).set(DiscountTestApi.TODAY);
                String token = NotificationTestApi.signIn(application, db, "MODERATOR");
                for (String tracking : List.of(guest, account, mixed)) {
                    var status = NotificationTestApi.statusBody(
                            NotificationTestApi.statusResponse(application, token, tracking), tracking);
                    assertThat(NotificationTestApi.event(status, "ORDER_PLACED")).containsEntry("state", "QUEUED")
                            .containsEntry("deliveries", List.of());
                }
                NotificationTestApi.runOnce(application, t0());

                var events = items(NotificationTestApi.statusBody(
                        NotificationTestApi.statusResponse(application, token, mixed), mixed), "events");
                softly.assertThat(events).extracting(event -> event.get("type") + "/" + event.get("state"))
                        .as("an event type this build does not know")
                        .containsExactlyInAnyOrder("ORDER_PLACED/PROCESSED", "TEST_UNSUPPORTED/QUEUED");
                softly.assertThat(events).filteredOn(event -> "TEST_UNSUPPORTED".equals(event.get("type")))
                        .extracting(event -> event.get("deliveries"))
                        .as("an event type this build does not know").containsExactly(List.of());
            }
            softly.assertThat(db.single("SELECT count(*) FROM notification_deliveries WHERE outbox_event_id = ?",
                    Long.class, unsupported)).as("an event type this build does not know").isZero();
            softly.assertThat(deliveries(db, guest)).as("the Guest Order").containsExactly("SMS SENT");
            softly.assertThat(deliveries(db, account)).as("the account Order").containsExactly("SMS SENT", "EMAIL SENT");
            softly.assertThat(deliveries(db, mixed)).as("the Order with both events").containsExactly("SMS SENT");
            softly.assertThat(ControlledNotificationProviders.calls()).as("provider calls").hasSize(4)
                    .extracting(ControlledNotificationProviders.Call::dedupeKey).doesNotHaveDuplicates();
            for (String table : List.of("orders", "order_lines", "outbox_events")) {
                softly.assertThat(Migrations.rows(db, Map.of(table, columns.get(table))).get(table))
                        .as("%s after processing", table).isEqualTo(beforePass.get(table));
            }
            softly.assertAll();
        }
    }

    // M-54-01
    @Test
    @Tag("recovery")
    void aPre054SchemaIsClaimedOnItsFirstStartAndKeepsItsOwner() throws Exception {
        String[] kept = {"users", "orders", "order_lines", "outbox_events"};
        try (var db = TestDatabase.create()) {
            Migrations.applyBefore(db, "054-environment-identity");
            var customer = seedCustomer(db, "t54-testing-" + PublicCatalogIT.token() + "@example.test");
            try (var connection = db.connect()) {
                seedOrder(connection, null, t0());
                seedOrder(connection, customer, t0());
            }
            var columns = Migrations.columns(db);
            columns.keySet().retainAll(Set.of(kept));
            var before = Migrations.rows(db, columns);
            assertThat(before.get("orders")).isNotEmpty();
            assertThat(before.get("outbox_events")).isNotEmpty();
            assertThat(tableExists(db, "environment_identity")).as("pre-054").isFalse();

            try (var testing = TestApplication.start(db.applicationProperties())) {
                assertThat(identity(db)).containsExactly("testing");
                assertThat(Migrations.appliedIds(db)).contains("054-environment-identity");
                assertThat(Migrations.rows(db, columns)).isEqualTo(before);
            }

            long changesets = changesets(db);
            var claimed = rows(db, kept);
            Throwable refused;
            try (var lock = holdClaimLock(db)) {
                refused = refusedStart(db.applicationProperties(PRODUCTION));
            }
            assertClaimRefused(refused);
            assertThat(identity(db)).containsExactly("testing");
            assertThat(changesets(db)).isEqualTo(changesets);
            assertThat(rows(db, kept)).isEqualTo(claimed);

            Migrations.applyAll(db);
            assertThat(identity(db)).as("a direct migration leaves the claim").containsExactly("testing");
            assertThat(changesets(db)).isEqualTo(changesets);
        }
    }

    // E2E-49-21c
    @Test
    void anUpgradeKeepsEveryRowAndTheFirstRunCountsHistory() throws Exception {
        try (var db = TestDatabase.create()) {
            Migrations.applyBefore(db, "049-most-sold");
            UUID customer = OrderRows.user(db, "CUSTOMER"), person = OrderRows.user(db, "DELIVERY_PERSON");
            UUID a = product(db, "Upgrade A"), b = product(db, "Upgrade B");
            Instant inside = W_START.plus(Duration.ofHours(1));
            // counted: A in three paid Delivered Orders (2 each), B in two (2 each)
            paid(db, order(db, customer, person, "DELIVERED", inside, a));
            paid(db, order(db, customer, person, "DELIVERED", W_END.minus(Duration.ofHours(1)), a));
            paid(db, order(db, customer, person, "DELIVERED", inside.plus(Duration.ofDays(3)), a));
            paid(db, order(db, customer, person, "DELIVERED", inside.plus(Duration.ofDays(4)), b));
            paid(db, order(db, customer, person, "DELIVERED", inside.plus(Duration.ofDays(5)), b));
            // not counted: before the window, at its end, unpaid, voided, and a Cancelled Order
            paid(db, order(db, customer, person, "DELIVERED", W_START.minus(Duration.ofHours(1)), a));
            paid(db, order(db, customer, person, "DELIVERED", W_END, a));
            order(db, customer, person, "DELIVERED", inside.plus(Duration.ofDays(6)), a);
            String voided = order(db, customer, person, "DELIVERED", inside.plus(Duration.ofDays(7)), b);
            OrderRows.insert(db, "cod_collections", OrderRows.with(OrderRows.collection(voided), Map.of(
                    "order_version", "3", "voided_at", "now()", "void_reason", "'Reason'", "void_order_version", "7",
                    "voided_by_user_id", OrderRows.literal(person))));
            order(db, customer, person, "CANCELLED", inside.plus(Duration.ofDays(8)), b);

            try (var application = TestApplication.start(CatalogTestApi.applicationProperties(db.applicationProperties(),
                    3), MovableDiscountCalendar.class, ControlledNotificationProviders.class)) {
                assertThat(Migrations.appliedIds(db)).as("the application's start applied 049")
                        .contains("049-most-sold");
                assertThat(db.single("SELECT business_date IS NULL FROM most_sold_runs", Boolean.class)).isTrue();
                assertThat(db.single("SELECT count(*) FROM most_sold_products", Long.class)).isZero();

                assertThat(application.bean(MostSoldJob.class).runIfDue(T0)).as("a never-calculated row is due").isTrue();

                assertThat(db.query("SELECT product_id::text, units FROM most_sold_products",
                        row -> Map.entry(row.getString(1), row.getLong(2)))).as("hand-counted from the historical rows")
                        .containsExactlyInAnyOrder(Map.entry(a.toString(), 6L), Map.entry(b.toString(), 4L));
                assertThat(db.single("SELECT to_char(business_date, 'YYYY-MM-DD') FROM most_sold_runs", String.class))
                        .isEqualTo("2026-12-13");
                assertThat(db.single("SELECT window_start = TIMESTAMPTZ '" + W_START + "' AND window_end = TIMESTAMPTZ '"
                        + W_END + "' AND computed_at = TIMESTAMPTZ '" + T0 + "' FROM most_sold_runs", Boolean.class))
                        .isTrue();
            }
        }
    }

    // IT-47-08 d, e: accounts that were closing before 047, half of them without a request time
    @Test
    void theFirstPassAfterTheUpgradeCompletesTheZeroCountClosingAccounts() throws Exception {
        try (var db = TestDatabase.create()) {
            Migrations.applyBefore(db, "047-account-closed");
            UUID person = OrderRows.user(db, "DELIVERY_PERSON"), product = product(db, "Closure");
            UUID routeZero = closing(db, true, product), sqlZero = closing(db, false, product);
            UUID routeOpen = closing(db, true, product), sqlOpen = closing(db, false, product);
            var zero = List.of(routeZero, sqlZero);
            var open = List.of(routeOpen, sqlOpen);
            // nothing open: only Cancelled and settled Delivered Orders
            for (UUID id : zero) {
                OrderRows.orderIn(db, id, person, "CANCELLED");
                paid(db, OrderRows.orderIn(db, id, person, "DELIVERED"));
            }
            // open work: a Placed Order and a pending refund request
            OrderRows.orderIn(db, routeOpen, person, "PLACED");
            String requested = OrderRows.orderIn(db, sqlOpen, person, "DELIVERED");
            paid(db, requested);
            OrderRows.insert(db, "refund_requests", OrderRows.refundRequest(requested));
            var kept = new ArrayList<String>();
            for (UUID id : open) kept.add(accountRows(db, id));
            var orders = new ArrayList<String>();
            for (UUID id : zero) orders.add(orderRows(db, id));

            // The application's own Liquibase run applies 047 on this database; the sweep then meets 046-era rows.
            try (var app = TestApplication.start(db.applicationProperties())) {
                assertThat(Migrations.appliedIds(db)).as("the application applied 047").contains("047-account-closed");
                assertThat(db.single("SELECT count(*) FROM users WHERE closed_at IS NOT NULL", Long.class)).isZero();
                var sweep = app.bean(ClosureSweep.class);
                sweep.runOnce();

                for (UUID id : zero) {
                    assertThat(db.single("SELECT account_state FROM users WHERE id = ?", String.class, id))
                            .as("completed: %s", id).isEqualTo("CLOSED");
                    assertThat(db.single("SELECT closed_at IS NOT NULL FROM users WHERE id = ?", Boolean.class, id))
                            .isTrue();
                    assertThat(db.single("SELECT mobile IS NULL AND email IS NULL AND full_name IS NULL "
                            + "AND date_of_birth IS NULL FROM users WHERE id = ?", Boolean.class, id))
                            .as("personal data removed").isTrue();
                    assertThat(db.single("SELECT username FROM users WHERE id = ?", String.class, id))
                            .isEqualTo("closed:" + id.toString().replace("-", ""));
                    assertThat(db.single("SELECT password_hash FROM users WHERE id = ?", String.class, id))
                            .isEqualTo("!closed");
                    for (String table : List.of("saved_addresses", "saved_address_changes",
                            "current_password_attempt_limits", "cart_lines", "cart_merges")) {
                        assertThat(db.single("SELECT count(*) FROM " + table + " WHERE user_id = ?", Long.class, id))
                                .as(table).isZero();
                    }
                    assertThat(db.single("SELECT count(*) FROM user_sessions WHERE user_id = ? AND (revoked_at IS NULL "
                            + "OR revoked_reason <> 'account-closed')", Long.class, id)).as("sessions revoked").isZero();
                    assertThat(db.single("SELECT count(*) FROM security_audit_events WHERE subject_user_id = ? "
                            + "AND event_type = 'ACCOUNT_CLOSED' AND session_id IS NULL", Long.class, id))
                            .as("one ACCOUNT_CLOSED audit row").isOne();
                }
                assertThat(db.single("SELECT closure_requested_at IS NOT NULL FROM users WHERE id = ?", Boolean.class,
                        routeZero)).as("the request time of the route account is kept").isTrue();
                for (int i = 0; i < zero.size(); i++) {
                    assertThat(orderRows(db, zero.get(i))).as("every retained Order of a completed account")
                            .isEqualTo(orders.get(i));
                }
                for (int i = 0; i < open.size(); i++) {
                    UUID id = open.get(i);
                    assertThat(db.single("SELECT account_state FROM users WHERE id = ?", String.class, id))
                            .as("waits: %s", id).isEqualTo("CLOSURE_REQUESTED");
                    assertThat(accountRows(db, id)).as("an account with open work is untouched").isEqualTo(kept.get(i));
                }

                var columns = Migrations.columns(db);
                columns.keySet().retainAll(Set.of("users", "security_audit_events", "user_sessions",
                        "saved_addresses", "cart_lines", "orders"));
                var all = Migrations.rows(db, columns);
                sweep.runOnce();
                assertThat(Migrations.rows(db, columns)).as("a second pass is a no-op").isEqualTo(all);
                for (UUID id : zero) {
                    assertThat(db.single("SELECT count(*) FROM security_audit_events WHERE subject_user_id = ? "
                            + "AND event_type = 'ACCOUNT_CLOSED'", Long.class, id)).isOne();
                }
            }
        }
    }

    @Test
    void statementTimeOrderFailureHasTheHibernateConstraintCauseAndCatalogStillEdits() throws Exception {
        try (var database = TestDatabase.create()) {
            Migrations.applyAll(database);
            UUID product = product(database, "Image order"), image = UUID.randomUUID();
            try (var app = TestApplication.start(database.applicationProperties())) {
                var images = app.bean(ProductImageRepository.class);
                var products = app.bean(ProductRepository.class);
                var transaction = new TransactionTemplate(app.bean(PlatformTransactionManager.class));
                Instant now = Instant.now();
                transaction.executeWithoutResult(status -> images.insertIfAbsent(image, product,
                        ProductImageRules.objectKey(product, image, "image/png"), "image/png", 1, 1, 1, "a".repeat(64),
                        null, 0, now, null));
                Throwable failure = catchThrowable(() -> transaction.executeWithoutResult(status -> {
                    UUID duplicate = UUID.randomUUID();
                    images.insertIfAbsent(duplicate, product,
                            ProductImageRules.objectKey(product, duplicate, "image/png"), "image/png", 1, 1, 1,
                            "a".repeat(64), null, 0, now, null);
                    images.checkOrderNow();
                }));
                assertThat(failure).isNotNull();
                Throwable cause = failure;
                while (cause != null && !(cause instanceof ConstraintViolationException)) cause = cause.getCause();
                assertThat(cause).isInstanceOf(ConstraintViolationException.class);
                // ApiExceptionHandler turns exactly this constraint name into STALE_UPDATE.
                assertThat(((ConstraintViolationException) cause).getConstraintName())
                        .isEqualTo("uk_product_images_order");
                String imageBefore = database.single("SELECT to_jsonb(i)::text FROM product_images i WHERE id = ?",
                        String.class, image);
                transaction.executeWithoutResult(status -> {
                    var stored = products.findByIdForUpdate(product).orElseThrow();
                    stored.updatePricing(Money.parse("10.50"), null, null, now);
                    products.flush();
                });
                assertThat(database.single("SELECT selling_price FROM products WHERE id = ?", BigDecimal.class,
                        product)).isEqualByComparingTo("10.50");
                assertThat(database.single("SELECT to_jsonb(i)::text FROM product_images i WHERE id = ?", String.class,
                        image)).isEqualTo(imageBefore);
            }
        }
    }

    /** The {@code ORDER_PLACED} deliveries of one Order, as channel and state. */
    private static List<String> deliveries(TestDatabase db, String tracking) throws SQLException {
        return NotificationTestApi.deliveries(db, tracking).stream()
                .map(delivery -> delivery.channel() + " " + delivery.state()).toList();
    }

    private static List<String> outboxColumns(TestDatabase db) throws SQLException {
        return db.query("SELECT column_name || ' ' || data_type FROM information_schema.columns WHERE table_schema = ? "
                + "AND table_name = 'outbox_events' ORDER BY ordinal_position", row -> row.getString(1), db.schema());
    }

    /** An unpriced Medicine in a Category of its own, written with the columns of 013. */
    private static UUID product(TestDatabase db, String name) throws SQLException {
        UUID category = UUID.randomUUID(), product = UUID.randomUUID();
        db.update("INSERT INTO product_categories(id, name, created_at, updated_at) VALUES (?, ?, now(), now())",
                category, "Upgrade " + category);
        db.update("INSERT INTO products(id, kind, name, generic_name, dosage_form, sale_unit, category_id, created_at, "
                + "updated_at) VALUES (?, 'MEDICINE', ?, 'Synthetic generic', 'Tablet', 'Strip', ?, now(), now())",
                product, name, category);
        return product;
    }

    /** An account Order of two packs of {@code product}, placed at {@code placed} and moved to {@code status}. */
    private static String order(TestDatabase db, UUID customer, UUID person, String status, Instant placed,
            UUID product) throws SQLException {
        String order = OrderRows.orderIn(db, customer, person, status);
        db.update("UPDATE orders SET placed_at = TIMESTAMPTZ '" + placed + "' WHERE id = " + order);
        db.update("UPDATE order_lines SET item_id = ? WHERE order_id = " + order, product);
        return order;
    }

    private static void paid(TestDatabase db, String order) throws SQLException {
        OrderRows.insert(db, "cod_collections", OrderRows.collection(order));
    }

    /** A closing Customer with a full profile, an address with a change, an attempt counter, a cart and a session. */
    private static UUID closing(TestDatabase db, boolean withTime, UUID product) throws SQLException {
        UUID id = OrderRows.user(db, "CUSTOMER");
        db.update("UPDATE users SET email = ?, full_name = 'Synthetic Name', date_of_birth = DATE '1990-05-17', "
                + "account_state = 'CLOSURE_REQUESTED', closure_requested_at = " + (withTime ? "now()" : "NULL")
                + " WHERE id = ?", "k47." + id + "@example.test", id);
        db.update("INSERT INTO saved_addresses(user_id, id, label, recipient_name, mobile, address_line, city, "
                + "is_default, version, created_at, updated_at) VALUES (?, ?, 'Home', 'Synthetic Recipient', "
                + "'01700000009', 'House 1', 'City', true, 0, now(), now())", id, UUID.randomUUID());
        db.update("INSERT INTO saved_address_changes(id, user_id, changed_at) VALUES (?, ?, now())",
                UUID.randomUUID(), id);
        db.update("INSERT INTO current_password_attempt_limits(user_id, window_started_at, attempts) "
                + "VALUES (?, now(), 1)", id);
        db.update("INSERT INTO cart_lines(user_id, product_id, quantity, position, seen_price, created_at, updated_at) "
                + "VALUES (?, ?, 1, 1, 50.00, now(), now())", id, product);
        db.update("INSERT INTO cart_merges(user_id, merge_id, outcome, applied_at) "
                + "VALUES (?, ?, CAST('{}' AS jsonb), now())", id, UUID.randomUUID());
        db.update("INSERT INTO user_sessions(id, user_id, created_at, expires_at, last_used_at) "
                + "VALUES (?, ?, now(), now() + interval '30 days', now())", UUID.randomUUID(), id);
        return id;
    }

    /** The users row, address, change, attempt, cart, session, role and audit rows of one account, as text. */
    private static String accountRows(TestDatabase db, UUID id) throws SQLException {
        var rows = new ArrayList<>(db.query("SELECT (to_jsonb(r) - 'closed_at')::text FROM users r WHERE id = ?",
                row -> row.getString(1), id));   // compared across the upgrade, so without the new closed_at
        for (String table : List.of("saved_addresses", "saved_address_changes", "current_password_attempt_limits",
                "cart_lines", "user_sessions", "user_roles")) {
            rows.addAll(db.query("SELECT r::text FROM " + table + " r WHERE user_id = ? ORDER BY 1",
                    row -> table + "|" + row.getString(1), id));
        }
        rows.addAll(db.query("SELECT r::text FROM security_audit_events r WHERE subject_user_id = ? ORDER BY 1",
                row -> "audit|" + row.getString(1), id));
        return String.join("\n", rows);
    }

    /** The Orders of one account with their lines, status changes, collections and refund requests, as text. */
    private static String orderRows(TestDatabase db, UUID id) throws SQLException {
        var rows = new ArrayList<>(db.query("SELECT r::text FROM orders r WHERE customer_user_id = ? ORDER BY 1",
                row -> "orders|" + row.getString(1), id));
        for (String table : List.of("order_lines", "order_status_changes", "cod_collections", "refund_requests")) {
            rows.addAll(db.query("SELECT r::text FROM " + table + " r WHERE order_id IN (SELECT id FROM orders "
                    + "WHERE customer_user_id = ?) ORDER BY 1", row -> table + "|" + row.getString(1), id));
        }
        return String.join("\n", rows);
    }
}
