package bd.mediwish.catalog;

import java.util.LinkedHashMap;
import java.util.Map;
import java.util.Set;
import java.util.TreeSet;

/**
 * Ticket 47 implementation plan 8.2 (test scope): what happens to each column that points at a User when the User's
 * closing account completes. {@link AccountClosureCompletionRetentionIT} (IT-47-10 a) compares this list with the
 * schema's catalog (every {@code users(id)} reference in {@code pg_constraint}, and every {@code *user_id} column
 * without a foreign key), so a column added by a later ticket must be classified here before the build passes.
 *
 * <p>The list was read from {@code db.changelog-master.yaml} (43 foreign keys to {@code users(id)}, none of the
 * {@code *user_id} columns is without one). Keys are {@code table.column}.
 */
final class ClosureRetentionClassification {
    /** How completion treats the rows a column of this kind points from. */
    enum Treatment {
        /** The completing User's own rows are deleted ({@code ClosureDataRemoval}, plus the attempt counter). */
        DELETED,
        /** Not deleted: ended or revoked in place (sessions, live recovery codes). */
        REVOKED,
        /** Kept: the account itself (its role row). */
        ACCOUNT,
        /** Kept: the Order evidence of the Customer ({@code orders.customer_user_id}). */
        TRANSACTION_EVIDENCE,
        /** Kept: a security audit row about the User as its subject. */
        SECURITY_AUDIT,
        /** Kept: a staff User (or the User acting as staff) who did something; naming them is the evidence. */
        STAFF_ACTOR
    }

    private static final Map<String, Treatment> COLUMNS = new LinkedHashMap<>();

    static {
        // Removed by ClosureDataRemoval, and the current-password attempt counter.
        put(Treatment.DELETED, "saved_address_changes.user_id", "saved_addresses.user_id", "cart_lines.user_id",
                "cart_merges.user_id", "current_password_attempt_limits.user_id");
        // Ended in place: sessions are revoked with reason account-closed, live recovery codes are ended.
        put(Treatment.REVOKED, "user_sessions.user_id", "account_recovery_checks.target_user_id");
        // The account's own role row.
        put(Treatment.ACCOUNT, "user_roles.user_id");
        // The Customer's Orders.
        put(Treatment.TRANSACTION_EVIDENCE, "orders.customer_user_id");
        // Audit rows about the User as subject; completion adds one ACCOUNT_CLOSED row.
        put(Treatment.SECURITY_AUDIT, "security_audit_events.subject_user_id",
                "admin_profile_access_events.subject_user_id", "user_role_changes.target_user_id");
        // Staff references: every actor, creator, updater, decider, recorder, assignee and the bootstrap Super Admin.
        put(Treatment.STAFF_ACTOR,
                "staff_bootstrap.super_admin_user_id",
                "user_role_changes.actor_user_id",
                "account_recovery_checks.actor_user_id",
                "admin_profile_access_events.actor_user_id",
                "product_categories.created_by", "product_categories.updated_by",
                "products.created_by", "products.updated_by",
                "product_changes.actor_user_id",
                "product_images.created_by", "product_images.updated_by",
                "discounts.created_by", "discounts.updated_by",
                "discount_changes.actor_user_id",
                "catalog_imports.actor_user_id",
                "store_settings.updated_by",
                "order_status_changes.actor_user_id",
                "guest_password_regenerations.actor_user_id",
                "order_reviews.actor_user_id",
                "orders.delivery_person_user_id",
                "order_assignments.delivery_person_user_id", "order_assignments.actor_user_id",
                "notification_deliveries.followed_up_by",
                "cod_collections.actor_user_id", "cod_collections.voided_by_user_id",
                "cancellation_cutoff_changes.actor_user_id",
                "refund_requests.decided_by_user_id",
                "order_revisions.actor_user_id",
                "refunds.recorded_by_user_id",
                "cancellation_requests.actor_user_id",
                "cancellation_request_notes.actor_user_id");
    }

    private ClosureRetentionClassification() {}

    private static void put(Treatment treatment, String... columns) {
        for (String column : columns) {
            if (COLUMNS.put(column, treatment) != null) throw new IllegalStateException("classified twice: " + column);
        }
    }

    /** Every classified {@code table.column}, in a stable order. */
    static Set<String> columns() { return new TreeSet<>(COLUMNS.keySet()); }

    /** The treatment of {@code table.column}, or {@code null} when it is not classified. */
    static Treatment treatment(String column) { return COLUMNS.get(column); }

    /** The columns of one treatment, in a stable order. */
    static Set<String> columns(Treatment treatment) {
        var matching = new TreeSet<String>();
        COLUMNS.forEach((column, kind) -> {
            if (kind == treatment) matching.add(column);
        });
        return matching;
    }
}
