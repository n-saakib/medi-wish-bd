package bd.mediwish.order;

import bd.mediwish.settings.Cutoff;

import java.util.List;
import java.util.Set;

/**
 * Ticket 38 cancellation eligibility as pure functions (implementation plan D2–D4, section 5). The services read the
 * inputs under the Order row lock and act on the answer; nothing here reads or writes. Self-service is allowed while the
 * status is before the cutoff in progress order; staff support is allowed from the pre-dispatch statuses whatever the
 * cutoff (exactly the {@code -> CANCELLED} set of {@code ck_order_status_changes_transition}).
 */
final class CancellationRules {
    /** A customer view's {@code cancellation} value (D3). */
    enum Option { SELF_SERVICE, SUPPORT, NONE }

    /** D2: the progress rank of the cancellable statuses; a cutoff's rank is that of its status. */
    private static final List<String> PROGRESS = List.of("PLACED", DispatchRules.CONFIRMED, DispatchRules.READY,
            DispatchRules.OUT);
    /** D2, D4: the pre-dispatch statuses, the only ones self-service or support can cancel from. */
    private static final Set<String> PRE_DISPATCH = Set.of("PLACED", DispatchRules.CONFIRMED, DispatchRules.READY);
    /** D3: the statuses no one can cancel. */
    private static final Set<String> TERMINAL = Set.of(DispatchRules.DELIVERED, DispatchRules.RETURNED, "CANCELLED");

    private CancellationRules() {}

    /** D2: Placed, Confirmed or Ready for delivery, and before the cutoff. */
    static boolean selfService(String status, Cutoff cutoff) {
        return PRE_DISPATCH.contains(status) && PROGRESS.indexOf(status) < PROGRESS.indexOf(cutoff.name());
    }

    /** D3: what a customer view offers. */
    static Option option(String status, Cutoff cutoff) {
        if (selfService(status, cutoff)) return Option.SELF_SERVICE;
        return TERMINAL.contains(status) ? Option.NONE : Option.SUPPORT;
    }

    /** D4, D5: staff support from Placed, Confirmed or Ready for delivery at the expected version; else stale. */
    static DispatchRules.Outcome support(String status, long version, long expected) {
        if (version != expected || !PRE_DISPATCH.contains(status)) return DispatchRules.Outcome.STALE;
        return DispatchRules.Outcome.OK;
    }
}
