package bd.mediwish.notification;

import jakarta.persistence.EntityManager;
import org.springframework.boot.autoconfigure.condition.ConditionalOnWebApplication;
import org.springframework.stereotype.Repository;

import java.math.BigDecimal;
import java.time.Duration;
import java.time.Instant;
import java.time.OffsetDateTime;
import java.util.Arrays;
import java.util.List;
import java.util.Optional;
import java.util.UUID;

/**
 * Native SQL over {@code notification_deliveries} in the caller's transaction, reading {@code outbox_events},
 * {@code orders} and {@code users} only (E14), plus, for an {@code ORDER_REJECTED} message, the rejection reason from
 * {@code order_reviews} (Ticket 37 D9; the outbox stays payload-free). Every statement goes through the
 * {@link EntityManager}, so Hibernate statistics count it. Times are always the worker's {@code now}, never the
 * database clock. No statement selects the guest password verifier. Ticket 52 adds the staff customer-message read and
 * the follow-up {@code UPDATE}, which writes only {@code followed_up_at} and {@code followed_up_by} (its {@code now} is
 * the staff command's clock).
 */
@Repository
@ConditionalOnWebApplication(type = ConditionalOnWebApplication.Type.SERVLET)
class NotificationRepository {
    private static final String PENDING_FAN_OUT = """
            SELECT e.id, e.event_type, (u.email IS NOT NULL) AS owner_has_email
            FROM outbox_events e
            JOIN orders o ON o.id = e.order_id
            LEFT JOIN users u ON u.id = o.customer_user_id
            WHERE e.event_type IN (:types)
              AND NOT EXISTS (SELECT 1 FROM notification_deliveries d WHERE d.outbox_event_id = e.id)
            ORDER BY e.created_at, e.id
            LIMIT :limit
            """;
    private static final String INSERT_DELIVERY = """
            INSERT INTO notification_deliveries (id, outbox_event_id, channel, dedupe_key, state, attempts,
                next_attempt_at, created_at, updated_at)
            VALUES (:id, :eventId, :channel, :dedupeKey, 'PENDING', 0, :now, :now, :now)
            ON CONFLICT (outbox_event_id, channel) DO NOTHING
            """;
    private static final String EXPIRED_LEASES = """
            SELECT id, attempts FROM notification_deliveries
            WHERE state = 'SENDING' AND claimed_until < :now
            ORDER BY claimed_until, id
            LIMIT :limit
            FOR UPDATE SKIP LOCKED
            """;
    private static final String CLAIM_NEXT = """
            WITH next AS MATERIALIZED (
                SELECT id FROM notification_deliveries
                WHERE state = 'PENDING' AND next_attempt_at <= :now
                ORDER BY next_attempt_at, id
                LIMIT 1
                FOR UPDATE SKIP LOCKED)
            UPDATE notification_deliveries d
            SET state = 'SENDING', attempts = d.attempts + 1, claimed_until = :claimedUntil, next_attempt_at = NULL,
                updated_at = :now
            FROM next WHERE d.id = next.id
            RETURNING d.id, d.attempts, d.channel, CAST(d.dedupe_key AS varchar), d.outbox_event_id
            """;
    private static final String MESSAGE_FACTS = """
            SELECT e.event_type, o.tracking_number,
                CASE WHEN e.event_type = 'ORDER_PLACED' THEN o.original_total
                    ELSE COALESCE(rev.total, o.original_total) END,
                o.payment_method, o.mobile, u.email,
                CASE WHEN e.event_type = 'ORDER_REJECTED' THEN (SELECT r.reason FROM order_reviews r
                    WHERE r.order_id = o.id AND r.decision = 'REJECTED')
                    WHEN e.event_type = 'REFUND_REJECTED' THEN rr.decision_reason END,
                CASE WHEN e.event_type = 'REFUND_COMPLETED' THEN
                    (SELECT f.amount FROM refunds f WHERE f.refund_request_id = e.refund_request_id)
                    ELSE rr.approved_amount END
            FROM outbox_events e
            JOIN orders o ON o.id = e.order_id
            LEFT JOIN order_revisions rev ON rev.order_id = o.id AND rev.revision_number = o.revision_number
            LEFT JOIN users u ON u.id = o.customer_user_id
            LEFT JOIN refund_requests rr ON rr.id = e.refund_request_id
            WHERE e.id = :eventId
            """;
    private static final String RECORD = """
            UPDATE notification_deliveries
            SET state = :state, outcome = CAST(:outcome AS varchar),
                next_attempt_at = CASE WHEN :state = 'PENDING' THEN CAST(:nextAttemptAt AS timestamptz) END,
                claimed_until = NULL, updated_at = GREATEST(updated_at, CAST(:now AS timestamptz))
            WHERE id = :id AND attempts = :attempt
              AND (state = 'SENDING' OR (:accepted AND state IN ('PENDING', 'UNKNOWN')))
            """;
    private static final String STATUS = """
            SELECT e.id, e.event_type, e.created_at, d.channel, d.state, d.attempts, d.outcome, d.next_attempt_at,
                d.updated_at
            FROM orders o
            LEFT JOIN outbox_events e ON e.order_id = o.id
            LEFT JOIN notification_deliveries d ON d.outbox_event_id = e.id
            WHERE o.tracking_number = :trackingNumber
            ORDER BY e.created_at, e.id, CASE d.channel WHEN 'SMS' THEN 0 ELSE 1 END
            """;

    /**
     * Ticket 53 backlog, one read-only statement: the oldest due {@code PENDING} time, the oldest expired lease, the
     * oldest known-type event without deliveries, and the recent terminal failures that are service faults (a
     * {@code REJECTED} or {@code NO_RECIPIENT} outcome concerns one recipient, not the service).
     */
    private static final String BACKLOG = """
            SELECT
                (SELECT min(next_attempt_at) FROM notification_deliveries
                 WHERE state = 'PENDING' AND next_attempt_at <= :now),
                (SELECT min(claimed_until) FROM notification_deliveries
                 WHERE state = 'SENDING' AND claimed_until < :now),
                (SELECT min(e.created_at) FROM outbox_events e
                 WHERE e.event_type IN (:types) AND e.created_at <= :now
                   AND NOT EXISTS (SELECT 1 FROM notification_deliveries d WHERE d.outbox_event_id = e.id)),
                (SELECT count(*) FROM notification_deliveries
                 WHERE state IN ('FAILED', 'UNKNOWN') AND outcome NOT IN ('REJECTED', 'NO_RECIPIENT')
                   AND updated_at > :exhaustedSince)
            """;
    private static final String ORDER_EXISTS = "SELECT count(*) FROM orders WHERE id = :orderId";
    /**
     * Ticket 52: the Order's events (through {@code ix_outbox_events_order}), each numbered within its type by creation
     * then id before the join so both channels share the occurrence, with its deliveries or none and the follow-up
     * actor's username. Newest change first (a queued event by its creation), then newer events, SMS before EMAIL, then
     * the event id as a final tiebreak.
     */
    private static final String CUSTOMER_MESSAGES = """
            SELECT e.event_type, d.channel, e.occurrence, d.state, d.outcome, d.attempts,
                COALESCE(d.updated_at, e.created_at), d.followed_up_at, u.username
            FROM (SELECT id, event_type, created_at,
                      row_number() OVER (PARTITION BY event_type ORDER BY created_at, id) AS occurrence
                  FROM outbox_events WHERE order_id = :orderId) e
            LEFT JOIN notification_deliveries d ON d.outbox_event_id = e.id
            LEFT JOIN users u ON u.id = d.followed_up_by
            ORDER BY COALESCE(d.updated_at, e.created_at) DESC, e.created_at DESC,
                CASE d.channel WHEN 'SMS' THEN 0 ELSE 1 END, e.id
            """;
    /**
     * Ticket 52 follow-up of one listed triple: the Order's {@code occurrence}-th event of the type (numbered as
     * {@link #CUSTOMER_MESSAGES}), then at most its one delivery on the channel, only while that delivery is still
     * {@code FAILED} or {@code UNKNOWN} and not yet followed up. No other column is written.
     */
    private static final String FOLLOW_UP = """
            WITH target AS (
              SELECT e.id FROM outbox_events e
              WHERE e.order_id = :orderId AND e.event_type = :event
              ORDER BY e.created_at, e.id
              OFFSET :skip LIMIT 1)
            UPDATE notification_deliveries d SET followed_up_at = :now, followed_up_by = :actor
            FROM target t
            WHERE d.outbox_event_id = t.id AND d.channel = :channel
              AND d.state IN ('FAILED', 'UNKNOWN') AND d.followed_up_at IS NULL
            """;

    private final EntityManager entities;

    NotificationRepository(EntityManager entities) {
        this.entities = entities;
    }

    /** An outbox event with no delivery rows yet; {@code type} is a known {@link NotificationEventType} name. */
    record FanOutEvent(UUID id, String type, boolean ownerHasEmail) {}

    /** A delivery whose lease expired, with the attempt number its fence needs. */
    record Expired(UUID id, int attempts) {}

    /** A claimed delivery: its new attempt number, channel, stable message id and event. */
    record Claim(UUID id, int attempt, NotificationChannel channel, String dedupeKey, UUID eventId) {}

    /** The stored event type and the message facts of a claimed delivery's Order. */
    record Facts(String eventType, OrderMessage message) {}

    /** One row of the status read: the event, and one of its deliveries or none ({@code channel == null}). */
    record StatusRow(UUID eventId, String eventType, Instant createdAt, String channel, String state, int attempts,
                     String outcome, Instant nextAttemptAt, Instant updatedAt) {}

    /** Up to {@code limit} events of a known type with no delivery rows, oldest first. */
    List<FanOutEvent> pendingFanOut(int limit) {
        List<String> types = Arrays.stream(NotificationEventType.values()).map(Enum::name).toList();
        return rows(entities.createNativeQuery(PENDING_FAN_OUT).setParameter("types", types)
                .setParameter("limit", limit).getResultList()).stream()
                .map(row -> new FanOutEvent((UUID) row[0], (String) row[1], (Boolean) row[2])).toList();
    }

    /** 1 when inserted; 0 when the event already has this channel (a concurrent or repeated fan-out). */
    int insertDelivery(UUID id, UUID eventId, NotificationChannel channel, String dedupeKey, Instant now) {
        return entities.createNativeQuery(INSERT_DELIVERY)
                .setParameter("id", id)
                .setParameter("eventId", eventId)
                .setParameter("channel", channel.name())
                .setParameter("dedupeKey", dedupeKey)
                .setParameter("now", now)
                .executeUpdate();
    }

    /** Locks up to {@code limit} {@code SENDING} rows whose lease ended before {@code now}, skipping locked ones. */
    List<Expired> expiredLeases(Instant now, int limit) {
        return rows(entities.createNativeQuery(EXPIRED_LEASES).setParameter("now", now).setParameter("limit", limit)
                .getResultList()).stream().map(row -> new Expired((UUID) row[0], number(row[1]))).toList();
    }

    /** Claims the oldest due {@code PENDING} row (one UPDATE), or none when nothing is due or every due row is locked. */
    Optional<Claim> claimNext(Instant now, Instant claimedUntil) {
        return rows(entities.createNativeQuery(CLAIM_NEXT).setParameter("now", now)
                .setParameter("claimedUntil", claimedUntil).getResultList()).stream()
                .map(row -> new Claim((UUID) row[0], number(row[1]), NotificationChannel.valueOf((String) row[2]),
                        (String) row[3], (UUID) row[4]))
                .findFirst();
    }

    /** The claimed delivery's event type and Order facts; empty when the event or Order is gone. */
    Optional<Facts> messageFacts(UUID eventId) {
        return rows(entities.createNativeQuery(MESSAGE_FACTS).setParameter("eventId", eventId).getResultList())
                .stream().map(row -> new Facts((String) row[0], new OrderMessage((String) row[1],
                        (BigDecimal) row[2], (String) row[3], (String) row[4], (String) row[5],
                        (String) row[6], (BigDecimal) row[7]))).findFirst();
    }

    /**
     * Applies {@code transition} only if the row still carries attempt {@code attempt} and is {@code SENDING}, or, for an
     * accepted result, was meanwhile recovered to {@code PENDING} or {@code UNKNOWN} without a new claim (E7). Returns
     * the row count: 0 means the result is late and discarded.
     */
    int record(UUID id, int attempt, boolean accepted, DeliveryPolicy.Transition transition, Instant now) {
        return entities.createNativeQuery(RECORD)
                .setParameter("state", transition.state().name())
                .setParameter("outcome", transition.outcome() == null ? null : transition.outcome().name())
                .setParameter("nextAttemptAt", transition.nextAttemptAt() == null ? now : transition.nextAttemptAt())
                .setParameter("now", now)
                .setParameter("id", id)
                .setParameter("attempt", (short) attempt)
                .setParameter("accepted", accepted)
                .executeUpdate();
    }

    /**
     * The Order's events and deliveries in one statement, events by creation, {@code SMS} before {@code EMAIL}. Empty
     * when no Order has this Tracking Number; one row with a null event when it has no event.
     */
    List<StatusRow> status(String trackingNumber) {
        return rows(entities.createNativeQuery(STATUS).setParameter("trackingNumber", trackingNumber).getResultList())
                .stream().map(row -> new StatusRow((UUID) row[0], (String) row[1], (Instant) row[2],
                        (String) row[3], (String) row[4], row[5] == null ? 0 : number(row[5]), (String) row[6],
                        (Instant) row[7], (Instant) row[8])).toList();
    }

    /** Ticket 52: whether an Order has this id. */
    boolean orderExists(UUID orderId) {
        return ((Number) entities.createNativeQuery(ORDER_EXISTS).setParameter("orderId", orderId).getSingleResult())
                .longValue() > 0;
    }

    /** Ticket 52: the Order's customer messages in one statement, ordered as the staff read (plan 4.2). */
    List<CustomerMessageViews.CustomerMessage> customerMessages(UUID orderId) {
        return rows(entities.createNativeQuery(CUSTOMER_MESSAGES).setParameter("orderId", orderId).getResultList())
                .stream().map(row -> CustomerMessageViews.message((String) row[0], (String) row[1], number(row[2]),
                        (String) row[3], (String) row[4], row[5] == null ? 0 : number(row[5]), instant(row[6]),
                        instant(row[7]), (String) row[8])).toList();
    }

    /** Ticket 52: records {@code actor} and {@code now} on the still-open delivery of {@code message}; 0 or 1 rows. */
    int followUp(UUID orderId, CustomerMessageViews.MessageKey message, UUID actor, Instant now) {
        return entities.createNativeQuery(FOLLOW_UP)
                .setParameter("now", now)
                .setParameter("actor", actor)
                .setParameter("orderId", orderId)
                .setParameter("event", message.event().name())
                .setParameter("channel", message.channel().name())
                .setParameter("skip", message.occurrence() - 1)
                .executeUpdate();
    }

    /** The {@link #BACKLOG} read at {@code now}: each stage's age, and the exhausted count after {@code exhaustedSince}. */
    NotificationSignals.Backlog backlog(Instant now, Instant exhaustedSince) {
        List<String> types = Arrays.stream(NotificationEventType.values()).map(Enum::name).toList();
        Object[] row = (Object[]) entities.createNativeQuery(BACKLOG).setParameter("now", now)
                .setParameter("types", types).setParameter("exhaustedSince", exhaustedSince).getSingleResult();
        return new NotificationSignals.Backlog(age((Instant) row[0], now), age((Instant) row[1], now),
                age((Instant) row[2], now), ((Number) row[3]).longValue());
    }

    private static Duration age(Instant since, Instant now) {
        return since == null ? null : Duration.between(since, now);
    }

    private static List<Object[]> rows(List<?> results) {
        return results.stream().map(Object[].class::cast).toList();
    }

    private static Instant instant(Object value) {
        return switch (value) {
            case null -> null;
            case Instant instant -> instant;
            case OffsetDateTime offset -> offset.toInstant();
            default -> throw new IllegalStateException("Unexpected timestamp type");
        };
    }

    private static int number(Object value) {
        return ((Number) value).intValue();
    }
}
