package bd.mediwish.notification;

import java.time.Instant;
import java.util.List;

/**
 * Ticket 52 staff view of one Order's customer messages: one item per delivery row, or one {@code PENDING} item with a
 * {@code null} channel for an event not yet fanned out. Only the staff status and a bounded reason are exposed; raw
 * states, outcome codes, recipients, message text, dedupe keys, schedules and internal ids never are (plan 4.3, 4.4).
 */
final class CustomerMessageViews {
    private CustomerMessageViews() {}

    /**
     * The read and follow-up answer; {@code totalItems} is always {@code items.size()} (not paged). The 437 bound
     * covers History-driven events within Ticket 41's 200 History entries (397, plan 4.2) and Ticket 39's 20 revisions
     * of two messages each; Ticket 35 refund events are not History entries, so an Order with them can exceed it
     * (Ticket 35 A10).
     */
    record CustomerMessages(List<CustomerMessage> items, int totalItems) {
        static CustomerMessages of(List<CustomerMessage> items) {
            return new CustomerMessages(List.copyOf(items), items.size());
        }
    }

    /**
     * {@code event} is the stored event type; {@code occurrence} numbers that type's events of the Order from 1 (the
     * earliest by creation, then id), shared by both channels and never clamped; {@code followedUp} is {@code null}
     * until a staff member follows up.
     */
    record CustomerMessage(String event, String channel, int occurrence, Status status, Reason reason, int attempts,
                           Instant updatedAt, FollowUp followedUp) {}

    /** {@code by} is the staff username, {@code null} once that account is deleted; {@code at} the command time. */
    record FollowUp(String by, Instant at) {}

    /** One {@code (event, channel, occurrence)} triple named by a follow-up request; names one delivery of the Order. */
    record MessageKey(NotificationEventType event, NotificationChannel channel, int occurrence) {}

    /** Staff-facing status: Sending, Sent (accepted by the provider), Not delivered, May not have arrived. */
    enum Status { PENDING, SENT, FAILED, UNCERTAIN }

    /** Why a {@code FAILED} message was not delivered. */
    enum Reason { NO_CONTACT, REFUSED, RETRIES_USED, NOT_SENT }

    /** {@code FAILED} and {@code UNCERTAIN} are open until followed up (owner OQ3); {@code reason} only on {@code FAILED}. */
    record Classification(Status status, Reason reason) {}

    /**
     * Plan 4.3: no row, {@code PENDING} and {@code SENDING} are {@code PENDING}; {@code SENT} is {@code SENT};
     * {@code FAILED} maps its outcome to a reason ({@code LOCAL_FAILURE}, an unknown or a {@code null} outcome are
     * {@code NOT_SENT}); {@code UNKNOWN} is {@code UNCERTAIN} whatever its outcome. The {@code null}-outcome and
     * unrecognised branches are defensive: the shape check stores neither.
     */
    static Classification classify(String state, String outcome) {
        if (state == null) return new Classification(Status.PENDING, null);
        return switch (state) {
            case "SENT" -> new Classification(Status.SENT, null);
            case "FAILED" -> new Classification(Status.FAILED, reason(outcome));
            case "UNKNOWN" -> new Classification(Status.UNCERTAIN, null);
            default -> new Classification(Status.PENDING, null);
        };
    }

    private static Reason reason(String outcome) {
        if (outcome == null) return Reason.NOT_SENT;
        return switch (outcome) {
            case "NO_RECIPIENT" -> Reason.NO_CONTACT;
            case "REJECTED" -> Reason.REFUSED;
            case "PROVIDER_UNAVAILABLE" -> Reason.RETRIES_USED;
            default -> Reason.NOT_SENT;
        };
    }

    /** One item from a stored row; an event without deliveries ({@code channel == null}) has 0 attempts. */
    static CustomerMessage message(String event, String channel, int occurrence, String state, String outcome,
                                   int attempts, Instant updatedAt, Instant followedUpAt, String followedUpBy) {
        var classification = classify(channel == null ? null : state, outcome);
        return new CustomerMessage(event, channel, occurrence, classification.status(), classification.reason(),
                channel == null ? 0 : attempts, updatedAt,
                followedUpAt == null ? null : new FollowUp(followedUpBy, followedUpAt));
    }
}
