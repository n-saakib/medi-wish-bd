package bd.mediwish.payment;

import bd.mediwish.order.PaymentMethod;
import jakarta.persistence.EntityManager;
import jakarta.persistence.Query;
import org.springframework.stereotype.Repository;

import java.math.BigDecimal;
import java.time.Instant;
import java.util.List;
import java.util.Optional;
import java.util.UUID;

/**
 * Native SQL over {@code orders} and {@code payment_attempts} in the caller's transaction (D23). Statements go through
 * the {@link EntityManager}, so Hibernate statistics count them; every nullable parameter is typed with {@code CAST}.
 */
@Repository
class PaymentAttemptRepository {
    /** The Order by scope and Tracking Number ({@code uk_orders_tracking}), locked; the account email for O1. */
    private static final String LOCK_ORDER = """
            SELECT o.id, o.status, o.payment_method, o.original_total, o.recipient_name, o.mobile, o.address_line, o.city,
                (SELECT count(*) FROM order_lines l WHERE l.order_id = o.id), u.email
            FROM orders o LEFT JOIN users u ON u.id = o.customer_user_id
            WHERE %s AND o.tracking_number = :trackingNumber
            FOR UPDATE OF o
            """;
    private static final String ATTEMPT = """
            SELECT id, attempt_key, request_fingerprint, amount, state, gateway_url FROM payment_attempts
            WHERE order_id = :orderId AND %s
            """;
    private static final String INSERT = """
            INSERT INTO payment_attempts (id, order_id, attempt_key, request_fingerprint, merchant_reference, amount,
                currency, state, created_at, updated_at)
            VALUES (:id, :orderId, :attemptKey, :fingerprint, :reference, :amount, 'BDT', 'INITIATING', :now, :now)
            ON CONFLICT (merchant_reference) DO NOTHING
            """;
    /** Fenced: only an {@code INITIATING} attempt takes its outcome, so a late writer never overwrites one. */
    private static final String RECORD = """
            UPDATE payment_attempts SET state = :state, gateway_url = CAST(:url AS varchar),
                gateway_session = CAST(:session AS varchar), updated_at = :now
            WHERE id = :id AND state = 'INITIATING'
            """;

    private final EntityManager entities;

    PaymentAttemptRepository(EntityManager entities) {
        this.entities = entities;
    }

    /** An attempt to insert as {@code INITIATING}. */
    record NewAttempt(UUID id, UUID orderId, UUID attemptKey, String fingerprint, String reference, BigDecimal amount,
                      Instant now) {
        @Override
        public String toString() {
            return "NewAttempt[id=" + id + "]";
        }
    }

    Optional<PayableOrder> lockForGuest(String bindingHash, String trackingNumber) {
        return order(entities.createNativeQuery(LOCK_ORDER.formatted("o.guest_binding_hash = :scope"))
                .setParameter("scope", bindingHash), trackingNumber);
    }

    Optional<PayableOrder> lockForAccount(UUID userId, String trackingNumber) {
        return order(entities.createNativeQuery(LOCK_ORDER.formatted("o.customer_user_id = :scope"))
                .setParameter("scope", userId), trackingNumber);
    }

    Optional<StoredAttempt> findByKey(UUID orderId, UUID attemptKey) {
        return attempt(entities.createNativeQuery(ATTEMPT.formatted("attempt_key = :attemptKey"))
                .setParameter("attemptKey", attemptKey), orderId);
    }

    /** The Order's live attempt; {@code uk_payment_attempts_live} allows at most one. */
    Optional<StoredAttempt> findLive(UUID orderId) {
        return attempt(entities.createNativeQuery(ATTEMPT.formatted("state IN ('INITIATING', 'OPEN', 'UNKNOWN')")),
                orderId);
    }

    /**
     * 1 when inserted; 0 when the merchant reference is taken (the caller retries with a new one). Any other unique
     * violation is not caught: the Order lock makes it unreachable.
     */
    int insert(NewAttempt attempt) {
        return entities.createNativeQuery(INSERT)
                .setParameter("id", attempt.id())
                .setParameter("orderId", attempt.orderId())
                .setParameter("attemptKey", attempt.attemptKey())
                .setParameter("fingerprint", attempt.fingerprint())
                .setParameter("reference", attempt.reference())
                .setParameter("amount", attempt.amount())
                .setParameter("now", attempt.now())
                .executeUpdate();
    }

    /** Records the gateway outcome of an {@code INITIATING} attempt; 0 when it was not {@code INITIATING}. */
    int record(UUID id, AttemptState state, String gatewayUrl, String gatewaySession, Instant now) {
        return entities.createNativeQuery(RECORD)
                .setParameter("id", id)
                .setParameter("state", state.name())
                .setParameter("url", gatewayUrl)
                .setParameter("session", gatewaySession)
                .setParameter("now", now)
                .executeUpdate();
    }

    private static Optional<PayableOrder> order(Query query, String trackingNumber) {
        List<?> rows = query.setParameter("trackingNumber", trackingNumber).getResultList();
        if (rows.isEmpty()) return Optional.empty();
        Object[] row = (Object[]) rows.getFirst();
        return Optional.of(new PayableOrder((UUID) row[0], (String) row[1], PaymentMethod.valueOf((String) row[2]),
                (BigDecimal) row[3], (String) row[4], (String) row[5], (String) row[6], (String) row[7],
                ((Number) row[8]).intValue(), (String) row[9]));
    }

    private static Optional<StoredAttempt> attempt(Query query, UUID orderId) {
        List<?> rows = query.setParameter("orderId", orderId).getResultList();
        if (rows.isEmpty()) return Optional.empty();
        Object[] row = (Object[]) rows.getFirst();
        return Optional.of(new StoredAttempt((UUID) row[0], (UUID) row[1], row[2].toString(), (BigDecimal) row[3],
                AttemptState.valueOf((String) row[4]), (String) row[5]));
    }
}
