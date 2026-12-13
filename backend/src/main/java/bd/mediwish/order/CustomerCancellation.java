package bd.mediwish.order;

import bd.mediwish.settings.Cutoff;
import bd.mediwish.settings.StoreSettingsService;
import bd.mediwish.web.StaleUpdateException;
import org.slf4j.MDC;
import org.springframework.stereotype.Component;

import java.time.Clock;
import java.time.temporal.ChronoUnit;
import java.util.UUID;

/**
 * Ticket 38 self-service cancellation write, shared by the account and guest commands (implementation plan D5, D6, D9,
 * D11). The caller has locked the Order through its owner- or grant-scoped lock in its own transaction; this reads the
 * cutoff {@code FOR SHARE} (lock order Order, then settings), re-checks the rule and writes the status, one status
 * change ({@code by_customer}, no actor, no note) and one {@code ORDER_CANCELLED} intent at one time. A refusal is
 * {@link StaleUpdateException} with nothing written and never says why, so it does not reveal the cutoff.
 */
@Component
class CustomerCancellation {
    private final StaffOrderRepository orders;
    private final StoreSettingsService settings;
    private final Clock clock;

    CustomerCancellation(StaffOrderRepository orders, StoreSettingsService settings, Clock clock) {
        this.orders = orders;
        this.settings = settings;
        this.clock = clock;
    }

    /** Cancels the locked Order when the current cutoff allows it; answers that cutoff for the caller's projection. */
    Cutoff cancel(UUID orderId, OrderHistoryViews.Locked locked) {
        Cutoff cutoff = settings.cutoffForCancel();
        if (!CancellationRules.selfService(locked.status(), cutoff)) throw new StaleUpdateException();
        var now = clock.instant().truncatedTo(ChronoUnit.MICROS);
        orders.markCancelled(orderId);
        orders.insertStatusChange(UUID.randomUUID(), orderId, locked.status(), "CANCELLED", locked.version() + 1, null,
                now, MDC.get("requestId"), null, true);
        orders.insertOutbox(UUID.randomUUID(), orderId, "ORDER_CANCELLED", now);
        return cutoff;
    }
}
