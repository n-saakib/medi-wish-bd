package bd.mediwish.order;

import bd.mediwish.settings.Cutoff;

import java.util.List;
import java.util.Set;

/**
 * Ticket 38 cancellation eligibility as pure functions (implementation plan D2–D4, section 5). The services read the
 * inputs under the Order row lock and act on the answer; nothing here reads or writes. Self-service is allowed while the
 * status is before the cutoff in progress order; staff support is allowed from the pre-dispatch statuses whatever the
 * cutoff (exactly the {@code -> CANCELLED} set of {@code ck_order_status_changes_transition}). Ticket 43 adds the
 * Cancellation Request after dispatch (implementation plan D3, D5, D6, D9, D19): a request is recorded only on an Out or
 * Failed Order, is open while the Order stays there, and its result is derived from the Order's actual status, never
 * stored, so a request is never a cancellation, return or refund.
 */
final class CancellationRules {
    /** A customer view's {@code cancellation} value (D3); Ticket 43 D9 adds {@code REQUESTED}, an open request. */
    enum Option { SELF_SERVICE, SUPPORT, REQUESTED, NONE }

    /** Ticket 43 D2: who the request is attributed to; the only two codes a body may carry. */
    enum Reason { CUSTOMER_REQUEST, STORE_CAUSED }

    /** Ticket 43 D14: the most coordination notes one request holds. */
    static final int MAX_NOTES = 20;

    /** D2: the progress rank of the cancellable statuses; a cutoff's rank is that of its status. */
    private static final List<String> PROGRESS = List.of("PLACED", DispatchRules.CONFIRMED, DispatchRules.READY,
            DispatchRules.OUT);
    /** D2, D4: the pre-dispatch statuses, the only ones self-service or support can cancel from. */
    private static final Set<String> PRE_DISPATCH = Set.of("PLACED", DispatchRules.CONFIRMED, DispatchRules.READY);
    /** Ticket 43: the statuses after dispatch in which a request can be recorded and stays open. */
    private static final Set<String> AFTER_DISPATCH = Set.of(DispatchRules.OUT, DispatchRules.FAILED);
    /** D3: the statuses no one can cancel. */
    private static final Set<String> TERMINAL = Set.of(DispatchRules.DELIVERED, DispatchRules.RETURNED, "CANCELLED");

    private CancellationRules() {}

    /** D2: Placed, Confirmed or Ready for delivery, and before the cutoff. */
    static boolean selfService(String status, Cutoff cutoff) {
        return PRE_DISPATCH.contains(status) && PROGRESS.indexOf(status) < PROGRESS.indexOf(cutoff.name());
    }

    /**
     * D3: what a customer view offers; Ticket 43 D9: support becomes {@code REQUESTED} while a request is open
     * ({@code requested}: a request row exists), so a pre-dispatch or terminal answer is never affected by it.
     */
    static Option option(String status, Cutoff cutoff, boolean requested) {
        if (selfService(status, cutoff)) return Option.SELF_SERVICE;
        if (TERMINAL.contains(status)) return Option.NONE;
        return requestOpen(status, requested) ? Option.REQUESTED : Option.SUPPORT;
    }

    /** D4, D5: staff support from Placed, Confirmed or Ready for delivery at the expected version; else stale. */
    static DispatchRules.Outcome support(String status, long version, long expected) {
        if (version != expected || !PRE_DISPATCH.contains(status)) return DispatchRules.Outcome.STALE;
        return DispatchRules.Outcome.OK;
    }

    /** Ticket 43 D3: Out or Failed for delivery, at the expected version, with no request recorded yet; else stale. */
    static DispatchRules.Outcome request(String status, long version, long expected, boolean exists) {
        if (version != expected || !AFTER_DISPATCH.contains(status) || exists) return DispatchRules.Outcome.STALE;
        return DispatchRules.Outcome.OK;
    }

    /**
     * Ticket 43 D19: a coordination note while the request is open (D6), at the expected version and with fewer than
     * {@link #MAX_NOTES} notes ({@code count}); else stale.
     */
    static DispatchRules.Outcome note(String status, long version, long expected, boolean exists, int count) {
        if (version != expected || !requestOpen(status, exists) || count >= MAX_NOTES)
            return DispatchRules.Outcome.STALE;
        return DispatchRules.Outcome.OK;
    }

    /** Ticket 43 D6: a request row exists and the Order is still Out or Failed for delivery. */
    static boolean requestOpen(String status, boolean exists) {
        return exists && AFTER_DISPATCH.contains(status);
    }

    /**
     * Ticket 43 D5: the request's result from the Order's actual status: {@code null} while Out or Failed (open),
     * {@code "DELIVERED"} or {@code "RETURNED"} once recorded. A request exists only on an Order that was Out or Failed,
     * and from there the only moves are Out/Failed, Delivered and Returned, so any other status breaks an invariant.
     */
    static String requestOutcome(String status) {
        return switch (status) {
            case DispatchRules.OUT, DispatchRules.FAILED -> null;
            case DispatchRules.DELIVERED, DispatchRules.RETURNED -> status;
            default -> throw new IllegalStateException("Cancellation request on an Order that was never dispatched");
        };
    }
}
