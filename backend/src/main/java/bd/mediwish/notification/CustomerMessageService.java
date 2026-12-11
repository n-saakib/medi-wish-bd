package bd.mediwish.notification;

import bd.mediwish.order.OrderNotFoundException;
import org.springframework.boot.autoconfigure.condition.ConditionalOnWebApplication;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Isolation;
import org.springframework.transaction.annotation.Transactional;

import java.time.Clock;
import java.time.temporal.ChronoUnit;
import java.util.Comparator;
import java.util.List;
import java.util.UUID;

/**
 * Ticket 52 staff customer messages (Admin and Moderator): one Order's messages, and "Mark followed up", which records
 * who and when on each listed {@code (event, channel, occurrence)} that is still open and changes nothing else (no
 * resend, retry or reschedule, OQ1).
 * Nothing is logged: the follow-up columns are the audit record (D13).
 */
@Service
@ConditionalOnWebApplication(type = ConditionalOnWebApplication.Type.SERVLET)
class CustomerMessageService {
    private static final Comparator<CustomerMessageViews.MessageKey> LOCK_ORDER =
            Comparator.comparing(CustomerMessageViews.MessageKey::event)
                    .thenComparing(CustomerMessageViews.MessageKey::channel)
                    .thenComparingInt(CustomerMessageViews.MessageKey::occurrence);
    private final NotificationRepository repository;
    private final Clock clock;

    CustomerMessageService(NotificationRepository repository, Clock clock) {
        this.repository = repository;
        this.clock = clock;
    }

    /** The Order's existence and its messages in one snapshot; an unknown Order is {@link OrderNotFoundException}. */
    @Transactional(readOnly = true, isolation = Isolation.REPEATABLE_READ)
    CustomerMessageViews.CustomerMessages messages(UUID orderId) {
        if (!repository.orderExists(orderId)) throw new OrderNotFoundException();
        return CustomerMessageViews.CustomerMessages.of(repository.customerMessages(orderId));
    }

    /**
     * One transaction: the Order's existence, one {@code UPDATE} per listed triple with one time and actor, then the
     * refreshed read (1 + N + 1 statements). A triple that is no longer open, absent or already followed up is skipped;
     * the first record stands. The {@code UPDATE}s run in event, channel, then occurrence order, whatever the request
     * order, so two concurrent follow-ups on one Order take their row locks in the same order and cannot deadlock.
     */
    @Transactional(isolation = Isolation.READ_COMMITTED)
    CustomerMessageViews.CustomerMessages followUp(UUID orderId, List<CustomerMessageViews.MessageKey> messages,
                                                   UUID actorId) {
        if (!repository.orderExists(orderId)) throw new OrderNotFoundException();
        var now = clock.instant().truncatedTo(ChronoUnit.MICROS);
        var ordered = messages.stream().sorted(LOCK_ORDER).toList();
        for (var message : ordered) repository.followUp(orderId, message, actorId, now);
        return CustomerMessageViews.CustomerMessages.of(repository.customerMessages(orderId));
    }
}
