package bd.mediwish.order;

import bd.mediwish.user.AccountState;
import bd.mediwish.user.UserRole;
import jakarta.persistence.EntityManager;
import jakarta.persistence.Query;
import org.springframework.stereotype.Repository;

import java.math.BigDecimal;
import java.sql.Timestamp;
import java.time.Instant;
import java.time.OffsetDateTime;
import java.util.List;
import java.util.Optional;
import java.util.UUID;

/**
 * Ticket 34 native SQL for the staff Order queue, details and confirmation, Ticket 37's manual review and Ticket 40's
 * dispatch and Ticket 41's delivery outcomes, in the caller's transaction. Reads {@code orders}, {@code order_lines},
 * {@code order_status_changes}, {@code order_reviews} and {@code order_assignments}, and (Ticket 52, the
 * failed-messages filter only) whether an Order has an open failure in {@code outbox_events} and
 * {@code notification_deliveries}; {@code users} and {@code user_roles} are read only for actor and delivery-person
 * usernames, the assignee's eligibility inputs (role and account state), the delivery-people list and,
 * under the confirm lock, whether the Order's customer has an email. Only the detail header and Ticket 35's refund review
 * lock select the customer's user id, which is compared with the staff actor and never returned in a view (A7
 * {@code ownOrder}, OD13); no statement selects the guest password verifier, the placement identity or discount
 * internals; the detail reads only the guest credential
 * version (Ticket 45). The {@code UPDATE}s set only {@code status} ({@code CONFIRMED}, {@code READY_FOR_DELIVERY},
 * {@code OUT_FOR_DELIVERY}, {@code CANCELLED} and, Ticket 41, {@code DELIVERED}, {@code FAILED_DELIVERY},
 * {@code RETURNED}), {@code delivery_person_user_id}, the dispatched snapshot columns
 * ({@code dispatched_contents_revision} from the locked row's own {@code contents_revision}, {@code dispatched_at}; set
 * once, at the first pickup, never by a retry), {@code version} and (Ticket 39, one support-agreed revision) the
 * {@code revision_number} and, when a flagged line changed, {@code contents_revision}; {@code order_lines} and the
 * accepted money columns are never written. Ticket 39 reads the current figures through {@link RevisionSql} and inserts
 * only {@code order_revisions} and {@code order_revision_lines} rows. Ticket 41 status changes carry the failure note
 * (only for {@code FAILED_DELIVERY}), read back only into the staff history. Review state is derived (Ticket 37 D2)
 * from the line snapshot's {@code require_validation} and the recorded decisions, never from the catalog. Ticket 42
 * adds the collection lock ({@link #lockForCollection}) and the Cash to record filter; {@code cod_collections} rows
 * themselves belong to {@link CodCollectionRepository}. Ticket 35 adds the refund review lock and the Refunds filter;
 * {@code refund_requests} rows belong to {@link RefundRequestRepository}. Ticket 36 adds the Refunds to send filter and
 * orders the record command's lock with the same {@link #lockForRefundReview}. Ticket 43 reads and inserts
 * {@code cancellation_requests} and {@code cancellation_request_notes} (insert-only; the detail joins the request and
 * the notes read adds one statement only for an Order with a request, the queue page one {@code EXISTS}); the transition
 * {@code OUT_FOR_DELIVERY -> RETURNED} is the only status write it adds.
 */
@Repository
class StaffOrderRepository {
    private static final String STATUS_FILTER = "WHERE o.status = :status";
    /**
     * The Review queue (Ticket 37 D12, widened by Ticket 40 D6): {@code PLACED}, {@code CONFIRMED} or
     * {@code READY_FOR_DELIVERY}, a flagged line, no rejection and no approval of the current contents revision. The
     * only SQL copy of {@link ReviewState}'s {@code PENDING} rule.
     */
    private static final String PENDING_FILTER = """
            WHERE o.status IN ('PLACED', 'CONFIRMED', 'READY_FOR_DELIVERY')
              AND EXISTS (SELECT 1 FROM order_lines l WHERE l.order_id = o.id AND l.require_validation)
              AND NOT EXISTS (SELECT 1 FROM order_reviews r WHERE r.order_id = o.id
                  AND (r.decision = 'REJECTED'
                      OR (r.decision = 'APPROVED' AND r.contents_revision = o.contents_revision)))
            """;
    /**
     * Ticket 42 Cash to record (D14, OD9): {@code DELIVERED} Orders with no active collection. The only SQL copy of the
     * "collection due" rule.
     */
    private static final String COLLECTION_DUE_FILTER = """
            WHERE o.status = 'DELIVERED'
              AND NOT EXISTS (SELECT 1 FROM cod_collections c WHERE c.order_id = o.id AND c.voided_at IS NULL)
            """;
    /**
     * Ticket 52: Orders with at least one {@code FAILED} or {@code UNKNOWN} delivery not yet followed up; each probe
     * goes through {@code ix_outbox_events_order} and {@code uk_notification_deliveries_event_channel}.
     */
    private static final String FAILED_MESSAGES_FILTER = """
            WHERE EXISTS (SELECT 1 FROM outbox_events e
                JOIN notification_deliveries d ON d.outbox_event_id = e.id
                WHERE e.order_id = o.id AND d.state IN ('FAILED', 'UNKNOWN') AND d.followed_up_at IS NULL)
            """;
    /**
     * Ticket 35 Refunds (D17, OD9): Orders with a {@code PENDING_REVIEW} request. A join, so the page is driven from the
     * pending requests ({@code ix_refund_requests_pending}); D2 leaves at most one pending row per Order.
     */
    private static final String REFUND_PENDING_FILTER =
            "JOIN refund_requests rq ON rq.order_id = o.id AND rq.state = 'PENDING_REVIEW'";
    /** D17: the longest-waiting request first. */
    private static final String REFUND_PENDING_ORDER = "rq.requested_at, o.id";
    /**
     * Ticket 36 D17 Refunds to send: Orders with an {@code APPROVED} request not yet recorded, driven from
     * {@code ix_refund_requests_approved}; the oldest approval first.
     */
    private static final String REFUND_APPROVED_FILTER =
            "JOIN refund_requests rq ON rq.order_id = o.id AND rq.state = 'APPROVED'";
    private static final String REFUND_APPROVED_ORDER = "rq.decided_at, o.id";
    /** {@code %1$s} is the optional filter. */
    private static final String COUNT = "SELECT count(*) FROM orders o %1$s";
    /**
     * {@code %1$s} is the optional filter, {@code %2$s} the whole order clause, {@code %3$s} the payable total and
     * {@code %4$s} its join (Ticket 39).
     */
    private static final String PAGE = """
            SELECT o.id, o.tracking_number, o.placed_at, o.customer_user_id IS NULL, o.status,
                o.status IN ('OUT_FOR_DELIVERY', 'FAILED_DELIVERY')
                    AND EXISTS (SELECT 1 FROM cancellation_requests cr WHERE cr.order_id = o.id),
                EXISTS (SELECT 1 FROM order_lines l WHERE l.order_id = o.id AND l.require_validation),
                EXISTS (SELECT 1 FROM order_reviews r WHERE r.order_id = o.id AND r.decision = 'REJECTED'),
                EXISTS (SELECT 1 FROM order_reviews r WHERE r.order_id = o.id AND r.decision = 'APPROVED'
                    AND r.contents_revision = o.contents_revision),
                o.payment_method, %3$s
            FROM orders o %4$s %1$s ORDER BY %2$s LIMIT :limit OFFSET :offset
            """;
    /**
     * Ticket 40 adds the assignee's username, role and account state (one role per User, S6); Ticket 39 reads the
     * current totals ({@link RevisionSql}), the placed total and the revision number; Ticket 35 the customer's user id,
     * only for {@code ownOrder} (A7); Ticket 43 the Order's Cancellation Request (reason, note, time and the actor's
     * username) when there is one.
     */
    private static final String HEADER = """
            SELECT o.id, o.tracking_number, o.version, o.customer_user_id IS NULL, o.status, o.payment_method,
                o.placed_at, %1$s, %2$s, o.delivery_fee, %3$s, o.original_total, o.recipient_name, o.mobile,
                o.address_line, o.city, o.guest_credential_version, o.contents_revision, d.username, dr.role,
                d.account_state, o.revision_number, o.customer_user_id, cr.reason, cr.note, cr.requested_at,
                cu.username
            FROM orders o
            LEFT JOIN users d ON d.id = o.delivery_person_user_id
            LEFT JOIN user_roles dr ON dr.user_id = d.id
            LEFT JOIN cancellation_requests cr ON cr.order_id = o.id
            LEFT JOIN users cu ON cu.id = cr.actor_user_id
            %4$s
            WHERE o.id = :id
            """.formatted(RevisionSql.ITEMS, RevisionSql.SAVING, RevisionSql.PAYABLE, RevisionSql.REVISION_JOIN);
    /** Ticket 39: the current quantity and total beside the accepted ones, per placement line number. */
    private static final String LINES = """
            SELECT ol.line_number, ol.name, ol.generic_name, ol.sale_unit, %1$s, ol.quantity, ol.unit_price, %2$s,
                ol.line_total, ol.require_validation
            FROM order_lines ol %3$s
            WHERE ol.order_id = :id ORDER BY ol.line_number
            """.formatted(RevisionSql.QUANTITY, RevisionSql.LINE_TOTAL, RevisionSql.LINE_JOIN);
    /**
     * Ticket 39: the revisions oldest first, with the actor's username; their changed lines follow in
     * REVISION_CHANGES. Alias {@code rev} as in {@link RevisionSql} ({@code r} is {@code order_reviews}).
     */
    private static final String REVISIONS = """
            SELECT rev.revision_number, rev.occurred_at, u.username, rev.note FROM order_revisions rev
            LEFT JOIN users u ON u.id = rev.actor_user_id
            WHERE rev.order_id = :id ORDER BY rev.revision_number
            """;
    private static final String REVISION_CHANGES = """
            SELECT revision_number, line_number, previous_quantity, quantity FROM order_revision_lines
            WHERE order_id = :id AND quantity < previous_quantity ORDER BY revision_number, line_number
            """;
    /**
     * Ticket 39 D3 step 4: each line's current quantity beside its accepted unit values, the fee and the revision
     * number, read after the Order lock (Ticket 37 D7).
     */
    private static final String REVISION_INPUTS = """
            SELECT ol.line_number, %1$s, ol.unit_price, ol.unit_saving, ol.require_validation, o.delivery_fee,
                o.revision_number
            FROM order_lines ol %2$s
            WHERE ol.order_id = :id ORDER BY ol.line_number
            """.formatted(RevisionSql.QUANTITY, RevisionSql.LINE_JOIN);
    /** Ticket 42 D9, Ticket 39: the payable total, read after the collection lock. */
    private static final String PAYABLE = "SELECT " + RevisionSql.PAYABLE + " FROM orders o "
            + RevisionSql.REVISION_JOIN + " WHERE o.id = :id";
    /** Ticket 43 D19: the coordination notes oldest first, by the unique {@code (order_id, order_version)}. */
    private static final String CANCELLATION_NOTES = """
            SELECT n.note, n.noted_at, u.username FROM cancellation_request_notes n
            LEFT JOIN users u ON u.id = n.actor_user_id
            WHERE n.order_id = :id ORDER BY n.order_version
            """;
    /** Ticket 43 D3: whether a request exists; read after the lock, in its own statement. */
    private static final String CANCELLATION_REQUESTED =
            "SELECT EXISTS (SELECT 1 FROM cancellation_requests WHERE order_id = :id)";
    /** Ticket 43 D19: whether a request exists and how many notes it holds, in one statement after the lock. */
    private static final String CANCELLATION_NOTE_STATE = """
            SELECT EXISTS (SELECT 1 FROM cancellation_requests WHERE order_id = :id),
                (SELECT count(*) FROM cancellation_request_notes WHERE order_id = :id)
            """;
    private static final String HISTORY = """
            SELECT c.to_status, c.occurred_at, u.username, c.note, c.by_customer FROM order_status_changes c
            LEFT JOIN users u ON u.id = c.actor_user_id
            WHERE c.order_id = :id ORDER BY c.order_version
            """;
    private static final String REVIEWS = """
            SELECT r.decision, r.contents_revision, r.occurred_at, u.username, r.reason FROM order_reviews r
            LEFT JOIN users u ON u.id = r.actor_user_id
            WHERE r.order_id = :id ORDER BY r.occurred_at, r.order_version
            """;
    private static final String ASSIGNMENTS = """
            SELECT d.username, a.occurred_at, u.username FROM order_assignments a
            LEFT JOIN users d ON d.id = a.delivery_person_user_id
            LEFT JOIN users u ON u.id = a.actor_user_id
            WHERE a.order_id = :id ORDER BY a.occurred_at, a.order_version
            """;
    /** D17: the eligible delivery people (D7) by username; the window count is taken before the limit. */
    private static final String DELIVERY_PEOPLE = """
            SELECT u.id, u.username, count(*) OVER () FROM users u JOIN user_roles r ON r.user_id = u.id
            WHERE r.role = 'DELIVERY_PERSON' AND u.account_state = 'ACTIVE'
            ORDER BY u.username LIMIT :limit
            """;
    private static final String LOCK = """
            SELECT o.status, o.version, u.email IS NOT NULL FROM orders o
            LEFT JOIN users u ON u.id = o.customer_user_id
            WHERE o.id = :id FOR UPDATE OF o
            """;
    /** No sub-select: inputs read here would come from the statement's pre-wait snapshot (Ticket 37 D7). */
    private static final String LOCK_FOR_REVIEW = "SELECT status, version, contents_revision, delivery_person_user_id "
            + "FROM orders WHERE id = :id FOR UPDATE";
    /**
     * Ticket 42 D9: the Order's own columns only; the active collection and the payable total are read in later
     * statements (Ticket 37 D7).
     */
    private static final String LOCK_FOR_COLLECTION = "SELECT status, version, dispatched_at "
            + "FROM orders WHERE id = :id FOR UPDATE";
    /**
     * Ticket 35 D18: the collection lock that also reads the Order's customer, for the own-Order refusal (OD13). The
     * payable total is read afterwards by {@link #payable} (Ticket 39).
     */
    private static final String LOCK_FOR_REFUND_REVIEW = "SELECT status, version, dispatched_at, customer_user_id "
            + "FROM orders WHERE id = :id FOR UPDATE";
    private static final String REVIEW_INPUTS = """
            SELECT EXISTS (SELECT 1 FROM order_lines l WHERE l.order_id = :id AND l.require_validation),
                EXISTS (SELECT 1 FROM order_reviews r WHERE r.order_id = :id AND r.decision = 'REJECTED'),
                EXISTS (SELECT 1 FROM order_reviews r WHERE r.order_id = :id AND r.decision = 'APPROVED'
                    AND r.contents_revision = :revision)
            """;
    private static final String MARK_CONFIRMED =
            "UPDATE orders SET status = 'CONFIRMED', version = version + 1 WHERE id = :id";
    private static final String MARK_CANCELLED =
            "UPDATE orders SET status = 'CANCELLED', version = version + 1 WHERE id = :id";
    private static final String MARK_DELIVERED =
            "UPDATE orders SET status = 'DELIVERED', version = version + 1 WHERE id = :id";
    private static final String MARK_FAILED =
            "UPDATE orders SET status = 'FAILED_DELIVERY', version = version + 1 WHERE id = :id";
    private static final String MARK_RETURNED =
            "UPDATE orders SET status = 'RETURNED', version = version + 1 WHERE id = :id";
    /** Ticket 41 D7, D9: out again with the chosen assignee; the dispatched snapshot of the first pickup is kept. */
    private static final String MARK_RETRY = "UPDATE orders SET status = 'OUT_FOR_DELIVERY', "
            + "delivery_person_user_id = :person, version = version + 1 WHERE id = :id";
    private static final String BUMP_VERSION = "UPDATE orders SET version = version + 1 WHERE id = :id";
    /** Ticket 39 D4: a material revision (a flagged line changed) bumps the reviewed contents revision too. */
    private static final String MARK_REVISED = "UPDATE orders SET revision_number = revision_number + 1, "
            + "contents_revision = contents_revision + CASE WHEN :material THEN 1 ELSE 0 END, "
            + "version = version + 1 WHERE id = :id";
    private static final String MARK_READY = "UPDATE orders SET status = 'READY_FOR_DELIVERY', "
            + "delivery_person_user_id = :person, version = version + 1 WHERE id = :id";
    private static final String REASSIGN =
            "UPDATE orders SET delivery_person_user_id = :person, version = version + 1 WHERE id = :id";
    /** D8: the dispatched snapshot is the locked row's own contents revision, never a value read earlier. */
    private static final String MARK_OUT_FOR_DELIVERY = "UPDATE orders SET status = 'OUT_FOR_DELIVERY', "
            + "dispatched_contents_revision = contents_revision, dispatched_at = :at, version = version + 1 "
            + "WHERE id = :id";
    private static final String INSERT_ASSIGNMENT = """
            INSERT INTO order_assignments (id, order_id, delivery_person_user_id, order_version, actor_user_id,
                occurred_at, request_id)
            VALUES (:id, :orderId, :person, :version, :actor, :occurredAt, CAST(:requestId AS varchar))
            """;
    private static final String INSERT_STATUS_CHANGE = """
            INSERT INTO order_status_changes (id, order_id, from_status, to_status, order_version, actor_user_id,
                occurred_at, request_id, note, by_customer)
            VALUES (:id, :orderId, :fromStatus, :toStatus, :version, CAST(:actor AS uuid), :occurredAt,
                CAST(:requestId AS varchar), CAST(:note AS varchar), :byCustomer)
            """;
    private static final String INSERT_REVISION = """
            INSERT INTO order_revisions (id, order_id, revision_number, order_version, items_total, saving_total,
                delivery_fee, total, note, actor_user_id, occurred_at, request_id)
            VALUES (:id, :orderId, :number, :version, :items, :saving, :fee, :total, :note, :actor, :occurredAt,
                CAST(:requestId AS varchar))
            """;
    private static final String INSERT_REVISION_LINES = "INSERT INTO order_revision_lines (order_id, "
            + "revision_number, line_number, previous_quantity, quantity, line_total) VALUES ";
    private static final String REVISION_LINE_VALUES = "(:orderId, :number, :line%1$d, :previous%1$d, :quantity%1$d, "
            + ":total%1$d)";
    private static final String INSERT_CANCELLATION_REQUEST = """
            INSERT INTO cancellation_requests (id, order_id, reason, note, order_version, actor_user_id, requested_at,
                request_id)
            VALUES (:id, :orderId, :reason, :note, :version, :actor, :at, CAST(:requestId AS varchar))
            """;
    private static final String INSERT_CANCELLATION_NOTE = """
            INSERT INTO cancellation_request_notes (id, order_id, note, order_version, actor_user_id, noted_at,
                request_id)
            VALUES (:id, :orderId, :note, :version, :actor, :at, CAST(:requestId AS varchar))
            """;
    private static final String INSERT_REVIEW = """
            INSERT INTO order_reviews (id, order_id, decision, contents_revision, order_version, reason, actor_user_id,
                occurred_at, request_id)
            VALUES (:id, :orderId, :decision, :revision, :version, CAST(:reason AS varchar), :actor, :occurredAt,
                CAST(:requestId AS varchar))
            """;
    private static final String INSERT_OUTBOX = """
            INSERT INTO outbox_events (id, event_type, order_id, created_at)
            VALUES (:id, :eventType, :orderId, :createdAt)
            """;

    private final EntityManager entities;

    StaffOrderRepository(EntityManager entities) {
        this.entities = entities;
    }

    /** The Order's state under its row lock; {@code customerHasEmail} is false for a guest Order. Never returned. */
    record ConfirmLock(String status, long version, boolean customerHasEmail) {}

    /**
     * Ticket 37: the Order's state under its row lock, before the review inputs are read; Ticket 40 adds the current
     * assignee ({@code null} until ready).
     */
    record ReviewLock(String status, long version, int contentsRevision, UUID deliveryPersonId) {}

    /**
     * Ticket 42: the Order's state under its row lock, before the active collection and (Ticket 39) the payable total
     * are read; {@code dispatchedAt} is {@code null} before the first pickup. The lock holds no amount, so its
     * default text form holds none (Ticket 35 D18).
     */
    record CollectionLock(String status, long version, Instant dispatchedAt) {}

    /**
     * Ticket 39 D3 step 4: the lines as they stand, the accepted fee and {@code orders.revision_number}, read after the
     * lock. The text form is a count only.
     */
    record RevisionInputs(List<RevisionRules.CurrentLine> lines, BigDecimal fee, int revisionNumber) {
        @Override
        public String toString() {
            return "RevisionInputs[lines=" + lines.size() + "]";
        }
    }

    /** Ticket 43 D19: whether the Order has a Cancellation Request and how many coordination notes it holds. */
    record NoteState(boolean requestExists, int notes) {}

    /**
     * Ticket 35 D18: the collection lock and the Order's customer ({@code null} for a guest Order). The text form holds
     * neither the amount nor the customer's id.
     */
    record RefundReviewLock(CollectionLock lock, UUID customerUserId) {
        @Override
        public String toString() {
            return "RefundReviewLock[" + lock + "]";
        }
    }

    /**
     * The Review queue when {@code reviewPending}, Ticket 42's Cash to record when {@code collectionDue}, the Orders
     * with an open failed customer message when {@code failedMessages} (Ticket 52), the Orders with a pending refund
     * request when {@code refund} is {@code PENDING} (Ticket 35) or an approved, unrecorded one when {@code APPROVED}
     * (Ticket 36), else Orders with {@code status}, or all Orders when it is {@code null}.
     */
    long count(String status, boolean reviewPending, boolean collectionDue, boolean failedMessages, String refund) {
        Query query = entities.createNativeQuery(COUNT.formatted(
                filter(status, reviewPending, collectionDue, failedMessages, refund)));
        if (byStatus(status, reviewPending, collectionDue, failedMessages, refund))
            query.setParameter("status", status);
        return ((Number) query.getSingleResult()).longValue();
    }

    /**
     * One page: {@code PLACED}, Ticket 41's {@code FAILED_DELIVERY}, the Review queue and Ticket 42's Cash to record
     * oldest first (the longest-waiting Order on top), {@code CONFIRMED}, {@code READY_FOR_DELIVERY}, failed messages
     * (Ticket 52 D8) and all newest first; Ticket 35's Refunds by the pending request's time and Ticket 36's Refunds to
     * send by the approval's time, oldest first (D17). {@code offset} is a {@code long} so the last valid page cannot
     * overflow.
     */
    List<StaffOrderViews.QueueItem> page(String status, boolean reviewPending, boolean collectionDue,
                                         boolean failedMessages, String refund, long offset, int limit) {
        String direction = !failedMessages
                && (reviewPending || collectionDue || "PLACED".equals(status) || DispatchRules.FAILED.equals(status))
                ? "ASC" : "DESC";
        String sql = PAGE.formatted(filter(status, reviewPending, collectionDue, failedMessages, refund),
                refund == null ? "o.placed_at " + direction + ", o.id " + direction
                        : "APPROVED".equals(refund) ? REFUND_APPROVED_ORDER : REFUND_PENDING_ORDER,
                RevisionSql.PAYABLE, RevisionSql.REVISION_JOIN);
        Query query = entities.createNativeQuery(sql).setParameter("limit", limit).setParameter("offset", offset);
        if (byStatus(status, reviewPending, collectionDue, failedMessages, refund))
            query.setParameter("status", status);
        List<?> rows = query.getResultList();
        return rows.stream().map(Object[].class::cast).map(row -> StaffOrderViews.QueueItem.of((UUID) row[0],
                (String) row[1], instant(row[2]), (Boolean) row[3], (String) row[4],
                (Boolean) row[5], ReviewState.of((Boolean) row[6], (Boolean) row[7], (Boolean) row[8]),
                (String) row[9], (BigDecimal) row[10])).toList();
    }

    private static String filter(String status, boolean reviewPending, boolean collectionDue, boolean failedMessages,
                                 String refund) {
        if (reviewPending) return PENDING_FILTER;
        if (collectionDue) return COLLECTION_DUE_FILTER;
        if (failedMessages) return FAILED_MESSAGES_FILTER;
        if (refund != null) return "APPROVED".equals(refund) ? REFUND_APPROVED_FILTER : REFUND_PENDING_FILTER;
        return status == null ? "" : STATUS_FILTER;
    }

    private static boolean byStatus(String status, boolean reviewPending, boolean collectionDue,
                                    boolean failedMessages, String refund) {
        return status != null && !reviewPending && !collectionDue && !failedMessages && refund == null;
    }

    Optional<StaffOrderViews.Header> header(UUID orderId) {
        List<?> rows = entities.createNativeQuery(HEADER).setParameter("id", orderId).getResultList();
        if (rows.isEmpty()) return Optional.empty();
        Object[] row = (Object[]) rows.getFirst();
        var deliveryPerson = row[18] == null ? null : new StaffOrderViews.DeliveryPerson((String) row[18],
                DispatchRules.eligible(UserRole.valueOf((String) row[19]), AccountState.valueOf((String) row[20])));
        return Optional.of(new StaffOrderViews.Header((UUID) row[0], (String) row[1], ((Number) row[2]).longValue(),
                (Boolean) row[3], (String) row[4], (String) row[5], instant(row[6]),
                OrderHistoryViews.Summary.of((BigDecimal) row[7], (BigDecimal) row[8], (BigDecimal) row[9],
                        (BigDecimal) row[10], (BigDecimal) row[11]),
                new OrderHistoryViews.Delivery((String) row[12], (String) row[13], (String) row[14],
                        (String) row[15]), ((Number) row[16]).intValue(), ((Number) row[17]).intValue(),
                ((Number) row[21]).intValue(), deliveryPerson, (UUID) row[22], row[23] == null ? null
                : StaffOrderViews.CancellationRequest.of((String) row[23], (String) row[24], instant(row[25]),
                (String) row[26], (String) row[4])));
    }

    /** The lines in placement order, with their current and accepted quantity and total (Ticket 39). */
    List<StaffOrderViews.OrderLine> lines(UUID orderId) {
        List<?> rows = entities.createNativeQuery(LINES).setParameter("id", orderId).getResultList();
        return rows.stream().map(Object[].class::cast).map(row -> StaffOrderViews.OrderLine.of(
                ((Number) row[0]).intValue(), (String) row[1], (String) row[2], (String) row[3],
                ((Number) row[4]).intValue(), ((Number) row[5]).intValue(), (BigDecimal) row[6], (BigDecimal) row[7],
                (BigDecimal) row[8], (Boolean) row[9])).toList();
    }

    /**
     * Ticket 39: the support-agreed revisions oldest first, each with the lines it lowered; two statements whatever the
     * number of revisions (the changes are grouped here).
     */
    List<StaffOrderViews.Revision> revisions(UUID orderId) {
        List<?> rows = entities.createNativeQuery(REVISIONS).setParameter("id", orderId).getResultList();
        List<?> changes = entities.createNativeQuery(REVISION_CHANGES).setParameter("id", orderId).getResultList();
        return rows.stream().map(Object[].class::cast).map(row -> {
            int number = ((Number) row[0]).intValue();
            var lowered = changes.stream().map(Object[].class::cast).filter(c -> ((Number) c[0]).intValue() == number)
                    .map(c -> new StaffOrderViews.Change(((Number) c[1]).intValue(), ((Number) c[2]).intValue(),
                            ((Number) c[3]).intValue())).toList();
            return StaffOrderViews.Revision.of(number, instant(row[1]), (String) row[2], (String) row[3], lowered);
        }).toList();
    }

    /**
     * The stored status changes by Order version (unique per Order and assigned under the row lock, so a clock step
     * back cannot reorder a repeated Failed/Out pair), with the actor's username ({@code null} once the actor is deleted) and the
     * Ticket 41 failure note ({@code null} except for {@code FAILED_DELIVERY} and, Ticket 38, a staff support
     * {@code CANCELLED}), and whether the customer cancelled ({@code by_customer}, Ticket 38).
     */
    List<StaffOrderViews.HistoryEntry> history(UUID orderId) {
        List<?> rows = entities.createNativeQuery(HISTORY).setParameter("id", orderId).getResultList();
        return rows.stream().map(Object[].class::cast).map(row -> StaffOrderViews.HistoryEntry.of((String) row[0],
                instant(row[1]), (String) row[2], (String) row[3], (Boolean) row[4])).toList();
    }

    /** Ticket 43 D19: the coordination notes oldest first, with the actor's username ({@code null} once deleted). */
    List<StaffOrderViews.CoordinationNoteEntry> cancellationNotes(UUID orderId) {
        List<?> rows = entities.createNativeQuery(CANCELLATION_NOTES).setParameter("id", orderId).getResultList();
        return rows.stream().map(Object[].class::cast).map(row -> StaffOrderViews.CoordinationNoteEntry.of(
                (String) row[0], instant(row[1]), (String) row[2])).toList();
    }

    /** Ticket 43 D3, D7: whether the Order has a Cancellation Request, read after the Order lock. */
    boolean cancellationRequested(UUID orderId) {
        return (Boolean) entities.createNativeQuery(CANCELLATION_REQUESTED).setParameter("id", orderId)
                .getSingleResult();
    }

    /** Ticket 43 D19: the request's existence and note count, read after the Order lock. */
    NoteState cancellationNoteState(UUID orderId) {
        Object[] row = (Object[]) entities.createNativeQuery(CANCELLATION_NOTE_STATE).setParameter("id", orderId)
                .getSingleResult();
        return new NoteState((Boolean) row[0], ((Number) row[1]).intValue());
    }

    /** The recorded review decisions oldest first, with the actor's username ({@code null} once deleted). */
    List<StaffOrderViews.ReviewEntry> reviews(UUID orderId) {
        List<?> rows = entities.createNativeQuery(REVIEWS).setParameter("id", orderId).getResultList();
        return rows.stream().map(Object[].class::cast).map(row -> StaffOrderViews.ReviewEntry.of((String) row[0],
                ((Number) row[1]).intValue(), instant(row[2]), (String) row[3], (String) row[4])).toList();
    }

    /** Ticket 40: the assignment history oldest first, with usernames ({@code null} once a User is deleted). */
    List<StaffOrderViews.AssignmentEntry> assignments(UUID orderId) {
        List<?> rows = entities.createNativeQuery(ASSIGNMENTS).setParameter("id", orderId).getResultList();
        return rows.stream().map(Object[].class::cast).map(row -> StaffOrderViews.AssignmentEntry.of(
                (String) row[0], instant(row[1]), (String) row[2])).toList();
    }

    /** D17: the eligible delivery people by username, at most {@code limit}, with the total. */
    StaffOrderViews.DeliveryPeople deliveryPeople(int limit) {
        List<?> rows = entities.createNativeQuery(DELIVERY_PEOPLE).setParameter("limit", limit).getResultList();
        var items = rows.stream().map(Object[].class::cast).map(row ->
                new StaffOrderViews.DeliveryPersonOption((UUID) row[0], (String) row[1])).toList();
        long total = rows.isEmpty() ? 0 : ((Number) ((Object[]) rows.getFirst())[2]).longValue();
        return new StaffOrderViews.DeliveryPeople(items, total);
    }

    /** Locks the Order row (not the customer's) until the transaction ends; empty when no Order has the id. */
    Optional<ConfirmLock> lockForConfirm(UUID orderId) {
        List<?> rows = entities.createNativeQuery(LOCK).setParameter("id", orderId).getResultList();
        if (rows.isEmpty()) return Optional.empty();
        Object[] row = (Object[]) rows.getFirst();
        return Optional.of(new ConfirmLock((String) row[0], ((Number) row[1]).longValue(), (Boolean) row[2]));
    }

    /**
     * Ticket 37: locks the Order row and reads only its own columns; the review inputs are read afterwards by
     * {@link #reviewState}, so they see every decision committed before the lock was granted (D7). Every writer of
     * {@code order_reviews} or {@code contents_revision} holds this lock and bumps {@code version}.
     */
    Optional<ReviewLock> lockForReview(UUID orderId) {
        List<?> rows = entities.createNativeQuery(LOCK_FOR_REVIEW).setParameter("id", orderId).getResultList();
        if (rows.isEmpty()) return Optional.empty();
        Object[] row = (Object[]) rows.getFirst();
        return Optional.of(new ReviewLock((String) row[0], ((Number) row[1]).longValue(),
                ((Number) row[2]).intValue(), (UUID) row[3]));
    }

    /**
     * Ticket 42 D9: locks the Order row and reads only its own columns; the active collection is read afterwards by
     * {@link CodCollectionRepository#active}. Every writer of {@code cod_collections} holds this lock and bumps
     * {@code version}.
     */
    Optional<CollectionLock> lockForCollection(UUID orderId) {
        List<?> rows = entities.createNativeQuery(LOCK_FOR_COLLECTION).setParameter("id", orderId).getResultList();
        if (rows.isEmpty()) return Optional.empty();
        Object[] row = (Object[]) rows.getFirst();
        return Optional.of(new CollectionLock((String) row[0], ((Number) row[1]).longValue(),
                row[2] == null ? null : instant(row[2])));
    }

    /** Ticket 39: the Order's current payable total, read after {@link #lockForCollection}. */
    BigDecimal payable(UUID orderId) {
        return (BigDecimal) entities.createNativeQuery(PAYABLE).setParameter("id", orderId).getSingleResult();
    }

    /**
     * Ticket 39 D3 step 4: the lines, fee and revision number of a locked Order, in a later statement. Every Order has
     * at least one line (placement invariant); one without is an {@link IllegalStateException}, not a bounded error.
     */
    RevisionInputs revisionInputs(UUID orderId) {
        List<?> rows = entities.createNativeQuery(REVISION_INPUTS).setParameter("id", orderId).getResultList();
        var lines = rows.stream().map(Object[].class::cast).map(row -> new RevisionRules.CurrentLine(
                ((Number) row[0]).intValue(), ((Number) row[1]).intValue(), (BigDecimal) row[2], (BigDecimal) row[3],
                (Boolean) row[4])).toList();
        if (rows.isEmpty()) throw new IllegalStateException("Order has no lines");
        Object[] first = (Object[]) rows.getFirst();
        return new RevisionInputs(lines, (BigDecimal) first[5], ((Number) first[6]).intValue());
    }

    /**
     * Ticket 35 D3, D18: the same Order row lock as {@link #lockForCollection}, also reading the Order's customer
     * ({@code null} for a guest Order) for the own-Order refusal; the collection and requests are read afterwards.
     */
    Optional<RefundReviewLock> lockForRefundReview(UUID orderId) {
        List<?> rows = entities.createNativeQuery(LOCK_FOR_REFUND_REVIEW).setParameter("id", orderId).getResultList();
        if (rows.isEmpty()) return Optional.empty();
        Object[] row = (Object[]) rows.getFirst();
        return Optional.of(new RefundReviewLock(new CollectionLock((String) row[0], ((Number) row[1]).longValue(),
                row[2] == null ? null : instant(row[2])), (UUID) row[3]));
    }

    /** The review state of the Order's contents {@code revision}, from its line snapshot and recorded decisions. */
    ReviewState reviewState(UUID orderId, int revision) {
        Object[] row = (Object[]) entities.createNativeQuery(REVIEW_INPUTS).setParameter("id", orderId)
                .setParameter("revision", revision).getSingleResult();
        return ReviewState.of((Boolean) row[0], (Boolean) row[1], (Boolean) row[2]);
    }

    void markConfirmed(UUID orderId) {
        update(MARK_CONFIRMED, orderId);
    }

    /** Ticket 37 rejection and Ticket 38 cancellation: the whole Order is cancelled. */
    void markCancelled(UUID orderId) {
        update(MARK_CANCELLED, orderId);
    }

    /**
     * Ticket 37 approval, Ticket 42 collection record and void, every Ticket 35 refund state change (D4) and Ticket 43's
     * Cancellation Request and coordination note:
     * staff-visible content, so each bumps the version without a transition.
     */
    void bumpVersion(UUID orderId) {
        update(BUMP_VERSION, orderId);
    }

    /**
     * Ticket 39: the Order has a new revision; {@code material} (a flagged line changed) also bumps the contents
     * revision so the review asks for a new approval (D4, D9). The status is unchanged.
     */
    void markRevised(UUID orderId, boolean material) {
        int rows = entities.createNativeQuery(MARK_REVISED).setParameter("id", orderId)
                .setParameter("material", material).executeUpdate();
        if (rows != 1) throw new IllegalStateException("Order was not updated");
    }

    /** Ticket 40 ready: {@code CONFIRMED -> READY_FOR_DELIVERY} with the assignee. */
    void markReady(UUID orderId, UUID deliveryPersonId) {
        assign(MARK_READY, orderId, deliveryPersonId);
    }

    /** Ticket 40 reassignment while {@code READY_FOR_DELIVERY}: a new assignee, status unchanged. */
    void reassign(UUID orderId, UUID deliveryPersonId) {
        assign(REASSIGN, orderId, deliveryPersonId);
    }

    /** Ticket 40 pickup: {@code OUT_FOR_DELIVERY} with the dispatched snapshot taken from the locked row (D8). */
    void markOutForDelivery(UUID orderId, Instant at) {
        int rows = entities.createNativeQuery(MARK_OUT_FOR_DELIVERY).setParameter("id", orderId)
                .setParameter("at", at).executeUpdate();
        if (rows != 1) throw new IllegalStateException("Order was not updated");
    }

    /** Ticket 41: {@code OUT_FOR_DELIVERY -> DELIVERED}. */
    void markDelivered(UUID orderId) {
        update(MARK_DELIVERED, orderId);
    }

    /** Ticket 41: {@code OUT_FOR_DELIVERY -> FAILED_DELIVERY}, by the assignee or (OD3) staff. */
    void markFailed(UUID orderId) {
        update(MARK_FAILED, orderId);
    }

    /** Ticket 41 retry: {@code FAILED_DELIVERY -> OUT_FOR_DELIVERY} with the chosen assignee; the snapshot is kept. */
    void markRetry(UUID orderId, UUID deliveryPersonId) {
        assign(MARK_RETRY, orderId, deliveryPersonId);
    }

    /**
     * Ticket 41: {@code FAILED_DELIVERY -> RETURNED}; Ticket 43 D7: or {@code OUT_FOR_DELIVERY -> RETURNED} for an Order
     * with a Cancellation Request.
     */
    void markReturned(UUID orderId) {
        update(MARK_RETURNED, orderId);
    }

    /** One {@code order_assignments} row; {@code version} is the Order's version after the change. */
    void insertAssignment(UUID id, UUID orderId, UUID deliveryPersonId, long version, UUID actor, Instant occurredAt,
                          String requestId) {
        entities.createNativeQuery(INSERT_ASSIGNMENT)
                .setParameter("id", id)
                .setParameter("orderId", orderId)
                .setParameter("person", deliveryPersonId)
                .setParameter("version", version)
                .setParameter("actor", actor)
                .setParameter("occurredAt", occurredAt)
                .setParameter("requestId", requestId)
                .executeUpdate();
    }

    /**
     * The audit row of {@code from -> to}; {@code version} is the Order's version after the change; {@code note} is the
     * stripped Ticket 41 failure note, required exactly when {@code to} is {@code FAILED_DELIVERY}, else {@code null}.
     */
    void insertStatusChange(UUID id, UUID orderId, String from, String to, long version, UUID actor,
                            Instant occurredAt, String requestId, String note) {
        insertStatusChange(id, orderId, from, to, version, actor, occurredAt, requestId, note, false);
    }

    /**
     * Ticket 38: as above, with {@code byCustomer} true only for a self-service {@code CANCELLED} row, whose actor and
     * note are then {@code null}; a staff support {@code CANCELLED} row holds the stripped reason in {@code note}.
     */
    void insertStatusChange(UUID id, UUID orderId, String from, String to, long version, UUID actor,
                            Instant occurredAt, String requestId, String note, boolean byCustomer) {
        entities.createNativeQuery(INSERT_STATUS_CHANGE)
                .setParameter("id", id)
                .setParameter("orderId", orderId)
                .setParameter("fromStatus", from)
                .setParameter("toStatus", to)
                .setParameter("version", version)
                .setParameter("actor", actor)
                .setParameter("occurredAt", occurredAt)
                .setParameter("requestId", requestId)
                .setParameter("note", note)
                .setParameter("byCustomer", byCustomer)
                .executeUpdate();
    }

    /**
     * Ticket 43 D4: the Order's one Cancellation Request; {@code version} is the Order's version after the request and
     * {@code note} the stripped request note. No status, money or line is written.
     */
    void insertCancellationRequest(UUID id, UUID orderId, CancellationRules.Reason reason, String note, long version,
                                   UUID actor, Instant at, String requestId) {
        entities.createNativeQuery(INSERT_CANCELLATION_REQUEST)
                .setParameter("id", id)
                .setParameter("orderId", orderId)
                .setParameter("reason", reason.name())
                .setParameter("note", note)
                .setParameter("version", version)
                .setParameter("actor", actor)
                .setParameter("at", at)
                .setParameter("requestId", requestId)
                .executeUpdate();
    }

    /** Ticket 43 D19: one coordination note; {@code version} is the Order's version after the note. */
    void insertCancellationNote(UUID id, UUID orderId, String note, long version, UUID actor, Instant at,
                                String requestId) {
        entities.createNativeQuery(INSERT_CANCELLATION_NOTE)
                .setParameter("id", id)
                .setParameter("orderId", orderId)
                .setParameter("note", note)
                .setParameter("version", version)
                .setParameter("actor", actor)
                .setParameter("at", at)
                .setParameter("requestId", requestId)
                .executeUpdate();
    }

    /**
     * Ticket 39: one revision record; {@code version} is the Order's version after the revision and {@code note} the
     * stripped agreement note.
     */
    void insertRevision(UUID id, UUID orderId, int number, long version, RevisionRules.Revised revised, String note,
                        UUID actor, Instant occurredAt, String requestId) {
        entities.createNativeQuery(INSERT_REVISION)
                .setParameter("id", id)
                .setParameter("orderId", orderId)
                .setParameter("number", number)
                .setParameter("version", version)
                .setParameter("items", revised.items())
                .setParameter("saving", revised.saving())
                .setParameter("fee", revised.fee())
                .setParameter("total", revised.total())
                .setParameter("note", note)
                .setParameter("actor", actor)
                .setParameter("occurredAt", occurredAt)
                .setParameter("requestId", requestId)
                .executeUpdate();
    }

    /** Ticket 39: the full line snapshot of revision {@code number} in one multi-row statement. */
    void insertRevisionLines(UUID orderId, int number, List<RevisionRules.RevisedLine> lines) {
        var sql = new StringBuilder(INSERT_REVISION_LINES);
        for (int i = 0; i < lines.size(); i++) sql.append(i == 0 ? "" : ", ").append(REVISION_LINE_VALUES.formatted(i));
        Query query = entities.createNativeQuery(sql.toString()).setParameter("orderId", orderId)
                .setParameter("number", number);
        for (int i = 0; i < lines.size(); i++) {
            var line = lines.get(i);
            query.setParameter("line" + i, (short) line.line())
                    .setParameter("previous" + i, line.previousQuantity())
                    .setParameter("quantity" + i, line.quantity())
                    .setParameter("total" + i, line.lineTotal());
        }
        if (query.executeUpdate() != lines.size()) throw new IllegalStateException("Revision lines were not inserted");
    }

    /**
     * One Ticket 37 decision row: {@code APPROVED} with a {@code null} reason or {@code REJECTED} with the stripped
     * reason; {@code version} is the Order's version after the decision.
     */
    void insertReview(UUID id, UUID orderId, ReviewState decision, int revision, long version, String reason,
                      UUID actor, Instant occurredAt, String requestId) {
        entities.createNativeQuery(INSERT_REVIEW)
                .setParameter("id", id)
                .setParameter("orderId", orderId)
                .setParameter("decision", decision.name())
                .setParameter("revision", revision)
                .setParameter("version", version)
                .setParameter("reason", reason)
                .setParameter("actor", actor)
                .setParameter("occurredAt", occurredAt)
                .setParameter("requestId", requestId)
                .executeUpdate();
    }

    /**
     * An {@code ORDER_CONFIRMED}, {@code ORDER_REJECTED}, (Ticket 39) {@code ORDER_REVISED}, (Ticket 40, at pickup;
     * Ticket 41, at each retry) {@code ORDER_OUT_FOR_DELIVERY} or (Ticket 41) {@code ORDER_DELIVERED},
     * {@code ORDER_DELIVERY_FAILED} or {@code ORDER_RETURNED} intent; as Ticket 25's, it carries no payload.
     */
    void insertOutbox(UUID id, UUID orderId, String eventType, Instant createdAt) {
        entities.createNativeQuery(INSERT_OUTBOX)
                .setParameter("id", id)
                .setParameter("eventType", eventType)
                .setParameter("orderId", orderId)
                .setParameter("createdAt", createdAt)
                .executeUpdate();
    }

    private void assign(String sql, UUID orderId, UUID deliveryPersonId) {
        int rows = entities.createNativeQuery(sql).setParameter("id", orderId)
                .setParameter("person", deliveryPersonId).executeUpdate();
        if (rows != 1) throw new IllegalStateException("Order was not updated");
    }

    private void update(String sql, UUID orderId) {
        int rows = entities.createNativeQuery(sql).setParameter("id", orderId).executeUpdate();
        if (rows != 1) throw new IllegalStateException("Order was not updated");
    }

    /** A {@code TIMESTAMPTZ} column as the driver returns it; Ticket 41 shares it with the delivery reads. */
    static Instant instant(Object value) {
        return switch (value) {
            case Instant instant -> instant;
            case OffsetDateTime offset -> offset.toInstant();
            case Timestamp timestamp -> timestamp.toInstant();
            default -> throw new IllegalStateException("Unexpected timestamp type");
        };
    }
}
