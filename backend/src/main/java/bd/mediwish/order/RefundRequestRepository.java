package bd.mediwish.order;

import jakarta.persistence.EntityManager;
import org.springframework.stereotype.Repository;

import java.math.BigDecimal;
import java.math.RoundingMode;
import java.time.Instant;
import java.time.LocalDate;
import java.util.List;
import java.util.Optional;
import java.util.UUID;

import static bd.mediwish.order.StaffOrderRepository.instant;

/**
 * Ticket 35 native SQL for {@code refund_requests} and the refund outbox rows, in the caller's transaction
 * (implementation plan D2, D3, D14, D20). Every writer holds the Order row lock (the customer locks here, staff
 * {@link StaffOrderRepository#lockForRefundReview} and {@link StaffOrderRepository#lockForCollection}) and bumps the
 * Order version (D4), and every read is a statement after that lock (Ticket 37 D7). Rows are never deleted: a decision
 * or a withdrawal sets the decision columns once. {@code users} is read only for the decider's and recorder's usernames.
 * Within an Order, requests are ordered by {@code order_version}, never by time (D20). Ticket 36 adds the insert-only
 * {@code refunds} rows (D1): {@link #completedSum} is the single {@code R} (D11), {@link #insertRefund} and
 * {@link #complete} are the record's two writes, and both reads join the Refund so their statement counts stay flat.
 */
@Repository
class RefundRequestRepository {
    /** D3: the Order's own row, only while the User owns it; a lock conflict re-evaluates the predicate. */
    private static final String LOCK_ACCOUNT =
            "SELECT version FROM orders WHERE id = :id AND customer_user_id = :userId FOR UPDATE";
    /** D3: the guest Order's own row, only while it is a guest Order at the grant's credential version. */
    private static final String LOCK_GUEST = "SELECT version FROM orders WHERE id = :id AND customer_user_id IS NULL "
            + "AND guest_credential_version = :version FOR UPDATE";
    private static final String OPEN = """
            SELECT id, source, state, requested_amount, approved_amount FROM refund_requests
            WHERE order_id = :orderId AND state IN ('PENDING_REVIEW', 'APPROVED')
            """;
    /** D14: whether the active collection already had an excess request (any state), compared by Order version. */
    private static final String EXCESS_OPENED_FOR_ACTIVE = """
            SELECT EXISTS (SELECT 1 FROM refund_requests r
                JOIN cod_collections c ON c.order_id = r.order_id AND c.voided_at IS NULL
                WHERE r.order_id = :orderId AND r.source = 'COLLECTION_EXCESS' AND r.order_version >= c.order_version)
            """;
    /** Ticket 36 D11: {@code R}, the Refunds recorded for the Order; read under the Order lock. */
    private static final String COMPLETED_SUM =
            "SELECT COALESCE(SUM(amount), 0) FROM refunds WHERE order_id = :orderId";
    /** Ticket 36 D1: one insert-only Refund; {@code order_version} is the Order's version after the record. */
    private static final String INSERT_REFUND = """
            INSERT INTO refunds (id, order_id, refund_request_id, amount, refunded_on, reference, note,
                recorded_by_user_id, recorded_at, order_version, request_id)
            VALUES (:id, :orderId, :requestId, :amount, :refundedOn, :reference, CAST(:note AS varchar), :actor,
                :recordedAt, :version, CAST(:correlationId AS varchar))
            """;
    /** Ticket 36 D2: the approval's evidence columns stay as decided; only the state changes. */
    private static final String COMPLETE =
            "UPDATE refund_requests SET state = 'COMPLETED' WHERE id = :id AND state = 'APPROVED'";
    /** Ticket 36 A5: the Refund of a {@code COMPLETED} request, its date as {@code YYYY-MM-DD} text, with the recorder. */
    private static final String LIST = """
            SELECT r.id, r.source, r.state, r.requested_amount, r.customer_reason, r.requested_at, r.approved_amount,
                r.decision_reason, u.username, r.decided_at, f.amount, to_char(f.refunded_on, 'YYYY-MM-DD'),
                f.reference, f.note, fu.username, f.recorded_at
            FROM refund_requests r
            LEFT JOIN users u ON u.id = r.decided_by_user_id
            LEFT JOIN refunds f ON f.refund_request_id = r.id
            LEFT JOIN users fu ON fu.id = f.recorded_by_user_id
            WHERE r.order_id = :orderId ORDER BY r.order_version
            """;
    /**
     * A6: the newest non-withdrawn request; OD22's earlier rejection reason only for a pending excess request, from the
     * rejection decided at this request's Order version (one statement). Ticket 36 A4 adds the Refund's amount and
     * money date for a {@code COMPLETED} request and {@code R} for the Order, still one statement.
     */
    private static final String LATEST_VISIBLE = """
            SELECT r.state, r.approved_amount, r.customer_reason, r.decision_reason, r.requested_at,
                CASE WHEN r.state = 'PENDING_REVIEW' AND r.source = 'COLLECTION_EXCESS' THEN
                    (SELECT p.decision_reason FROM refund_requests p WHERE p.order_id = r.order_id
                        AND p.state = 'REJECTED' AND p.decided_order_version = r.order_version) END,
                f.amount, to_char(f.refunded_on, 'YYYY-MM-DD'),
                (SELECT COALESCE(SUM(s.amount), 0) FROM refunds s WHERE s.order_id = r.order_id)
            FROM refund_requests r
            LEFT JOIN refunds f ON f.refund_request_id = r.id
            WHERE r.order_id = :orderId AND r.state <> 'WITHDRAWN'
            ORDER BY r.order_version DESC LIMIT 1
            """;
    private static final String INSERT = """
            INSERT INTO refund_requests (id, order_id, source, state, requested_amount, customer_reason, requested_at,
                order_version, request_id)
            VALUES (:id, :orderId, :source, 'PENDING_REVIEW', :amount, CAST(:reason AS varchar), :requestedAt,
                :version, CAST(:requestId AS varchar))
            """;
    private static final String DECIDE = """
            UPDATE refund_requests SET state = :state, approved_amount = CAST(:amount AS numeric),
                decision_reason = CAST(:reason AS varchar), decided_by_user_id = :actor, decided_at = :decidedAt,
                decided_order_version = :version
            WHERE id = :id AND state = 'PENDING_REVIEW'
            """;
    private static final String WITHDRAW_PENDING = """
            UPDATE refund_requests SET state = 'WITHDRAWN', decided_by_user_id = :actor, decided_at = :decidedAt,
                decided_order_version = :version
            WHERE order_id = :orderId AND state = 'PENDING_REVIEW' AND source = 'COLLECTION_EXCESS'
            """;
    private static final String INSERT_OUTBOX = """
            INSERT INTO outbox_events (id, event_type, order_id, created_at, refund_request_id)
            VALUES (:id, :eventType, :orderId, :createdAt, :refundRequestId)
            """;

    private final EntityManager entities;

    RefundRequestRepository(EntityManager entities) {
        this.entities = entities;
    }

    /**
     * The Order's one open ({@code PENDING_REVIEW} or {@code APPROVED}) request (D2). The text form holds no amount
     * (D16).
     */
    record OpenRequest(UUID id, String source, String state, BigDecimal requestedAmount, BigDecimal approvedAmount) {
        boolean pending() {
            return RefundRules.PENDING.equals(state);
        }

        boolean approved() {
            return RefundRules.APPROVED.equals(state);
        }

        @Override
        public String toString() {
            return "OpenRequest[source=" + source + ", state=" + state + "]";
        }
    }

    /** Locks the User's own Order row; its version, or empty when the User has no Order with the id. */
    Optional<Long> lockAccount(UUID orderId, UUID userId) {
        return version(entities.createNativeQuery(LOCK_ACCOUNT).setParameter("id", orderId)
                .setParameter("userId", userId).getResultList());
    }

    /** Locks the guest Order row at the grant's credential version; its version, or empty. */
    Optional<Long> lockGuest(UUID orderId, int credentialVersion) {
        return version(entities.createNativeQuery(LOCK_GUEST).setParameter("id", orderId)
                .setParameter("version", credentialVersion).getResultList());
    }

    /** The open request, read after the Order lock. */
    Optional<OpenRequest> open(UUID orderId) {
        List<?> rows = entities.createNativeQuery(OPEN).setParameter("orderId", orderId).getResultList();
        if (rows.isEmpty()) return Optional.empty();
        Object[] row = (Object[]) rows.getFirst();
        return Optional.of(new OpenRequest((UUID) row[0], (String) row[1], (String) row[2], (BigDecimal) row[3],
                (BigDecimal) row[4]));
    }

    /** D14: whether an excess request (any state) was opened for the active collection; false without one. */
    boolean excessOpenedForActive(UUID orderId) {
        return (Boolean) entities.createNativeQuery(EXCESS_OPENED_FOR_ACTIVE).setParameter("orderId", orderId)
                .getSingleResult();
    }

    /**
     * Ticket 36 D11: {@code R}, the sum of the Order's recorded Refunds (0.00 when none); read after the Order lock. An
     * approval is never part of it (R1).
     */
    BigDecimal completedSum(UUID orderId) {
        return ((BigDecimal) entities.createNativeQuery(COMPLETED_SUM).setParameter("orderId", orderId)
                .getSingleResult()).setScale(2, RoundingMode.UNNECESSARY);
    }

    /**
     * A7: every request of the Order, oldest first, with the decider's username ({@code null} once deleted) and, for a
     * {@code COMPLETED} request, its Refund (Ticket 36).
     */
    List<StaffOrderViews.RefundEntry> list(UUID orderId) {
        List<?> rows = entities.createNativeQuery(LIST).setParameter("orderId", orderId).getResultList();
        return rows.stream().map(Object[].class::cast).map(row -> StaffOrderViews.RefundEntry.of((UUID) row[0],
                (String) row[1], (String) row[2], (BigDecimal) row[3], (String) row[4], instant(row[5]),
                (BigDecimal) row[6], (String) row[7], (String) row[8], row[9] == null ? null : instant(row[9]),
                (BigDecimal) row[10], (String) row[11], (String) row[12], (String) row[13], (String) row[14],
                row[15] == null ? null : instant(row[15]))).toList();
    }

    /** The newest non-withdrawn request as the customer sees it, and {@code R}; the text form holds no amount. */
    record Visible(OrderHistoryViews.CustomerRefund refund, BigDecimal refunded) {
        @Override
        public String toString() {
            return "Visible[]";
        }
    }

    /** A6: the customer's view of the newest non-withdrawn request ({@code null} when none) and {@code R}. */
    Visible latestVisible(UUID orderId) {
        List<?> rows = entities.createNativeQuery(LATEST_VISIBLE).setParameter("orderId", orderId).getResultList();
        if (rows.isEmpty()) return new Visible(null, new BigDecimal("0.00"));
        Object[] row = (Object[]) rows.getFirst();
        return new Visible(OrderHistoryViews.CustomerRefund.of((String) row[0], (BigDecimal) row[1], (String) row[2],
                (String) row[3], instant(row[4]), (String) row[5], (BigDecimal) row[6], (String) row[7]),
                ((BigDecimal) row[8]).setScale(2, RoundingMode.UNNECESSARY));
    }

    /** A pending {@code CUSTOMER} request of {@code amount} (C − R) with the stripped reason; version after the bump. */
    void insertCustomer(UUID id, UUID orderId, BigDecimal amount, String reason, Instant requestedAt, long version,
                        String requestId) {
        insert(id, orderId, RefundRules.CUSTOMER, amount, reason, requestedAt, version, requestId);
    }

    /** D14: a pending {@code COLLECTION_EXCESS} request of the excess, no reason; no outbox row is written (OD18). */
    void insertExcess(UUID id, UUID orderId, BigDecimal excess, Instant requestedAt, long version, String requestId) {
        insert(id, orderId, RefundRules.EXCESS, excess, null, requestedAt, version, requestId);
    }

    /** Approves the pending request {@code id}; {@code version} is the Order's version after the decision. */
    void approve(UUID id, BigDecimal amount, String reason, UUID actor, Instant decidedAt, long version) {
        decide(id, RefundRules.APPROVED, amount, reason, actor, decidedAt, version);
    }

    /** Rejects the pending request {@code id}; {@code version} is the Order's version after the decision. */
    void reject(UUID id, String reason, UUID actor, Instant decidedAt, long version) {
        decide(id, "REJECTED", null, reason, actor, decidedAt, version);
    }

    /**
     * Ticket 36 D1: one Refund of {@code amount} on {@code refundedOn} (Asia/Dhaka calendar date) for the approved
     * request {@code requestId}; {@code reference} and {@code note} are stripped ({@code note} may be {@code null}) and
     * {@code version} is the Order's version after the record. Never logged.
     */
    void insertRefund(UUID id, UUID orderId, UUID requestId, BigDecimal amount, LocalDate refundedOn, String reference,
                      String note, UUID actor, Instant recordedAt, long version, String correlationId) {
        int rows = entities.createNativeQuery(INSERT_REFUND)
                .setParameter("id", id)
                .setParameter("orderId", orderId)
                .setParameter("requestId", requestId)
                .setParameter("amount", amount)
                .setParameter("refundedOn", refundedOn)
                .setParameter("reference", reference)
                .setParameter("note", note)
                .setParameter("actor", actor)
                .setParameter("recordedAt", recordedAt)
                .setParameter("version", version)
                .setParameter("correlationId", correlationId)
                .executeUpdate();
        if (rows != 1) throw new IllegalStateException("Refund was not written");
    }

    /** Ticket 36 D2: the {@code APPROVED} request {@code id} becomes {@code COMPLETED}, once. */
    void complete(UUID id) {
        int rows = entities.createNativeQuery(COMPLETE).setParameter("id", id).executeUpdate();
        if (rows != 1) throw new IllegalStateException("Refund request was not completed");
    }

    /** Section 5.1 void: the pending excess request becomes {@code WITHDRAWN} by the voider at the void's version. */
    void withdrawPending(UUID orderId, UUID actor, Instant decidedAt, long version) {
        int rows = entities.createNativeQuery(WITHDRAW_PENDING)
                .setParameter("orderId", orderId)
                .setParameter("actor", actor)
                .setParameter("decidedAt", decidedAt)
                .setParameter("version", version)
                .executeUpdate();
        if (rows != 1) throw new IllegalStateException("Refund request was not withdrawn");
    }

    /** One {@code REFUND_*} intent keyed to its request (D11); like the other intents it carries no payload. */
    void insertOutbox(UUID id, UUID orderId, UUID refundRequestId, String eventType, Instant createdAt) {
        int rows = entities.createNativeQuery(INSERT_OUTBOX)
                .setParameter("id", id)
                .setParameter("eventType", eventType)
                .setParameter("orderId", orderId)
                .setParameter("createdAt", createdAt)
                .setParameter("refundRequestId", refundRequestId)
                .executeUpdate();
        if (rows != 1) throw new IllegalStateException("Refund intent was not written");
    }

    private void insert(UUID id, UUID orderId, String source, BigDecimal amount, String reason, Instant requestedAt,
                        long version, String requestId) {
        int rows = entities.createNativeQuery(INSERT)
                .setParameter("id", id)
                .setParameter("orderId", orderId)
                .setParameter("source", source)
                .setParameter("amount", amount)
                .setParameter("reason", reason)
                .setParameter("requestedAt", requestedAt)
                .setParameter("version", version)
                .setParameter("requestId", requestId)
                .executeUpdate();
        if (rows != 1) throw new IllegalStateException("Refund request was not written");
    }

    private void decide(UUID id, String state, BigDecimal amount, String reason, UUID actor, Instant decidedAt,
                        long version) {
        int rows = entities.createNativeQuery(DECIDE)
                .setParameter("id", id)
                .setParameter("state", state)
                .setParameter("amount", amount)
                .setParameter("reason", reason)
                .setParameter("actor", actor)
                .setParameter("decidedAt", decidedAt)
                .setParameter("version", version)
                .executeUpdate();
        if (rows != 1) throw new IllegalStateException("Refund request was not decided");
    }

    private static Optional<Long> version(List<?> rows) {
        return rows.isEmpty() ? Optional.empty() : Optional.of(((Number) rows.getFirst()).longValue());
    }
}
