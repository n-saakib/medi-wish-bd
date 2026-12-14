package bd.mediwish.order;

import bd.mediwish.user.AccountState;
import bd.mediwish.user.UserRole;

/**
 * Ticket 40 dispatch rules as pure functions (implementation plan D5, D7, D11, D12). The services read the inputs under
 * the Order row lock and act on the answer; nothing here reads or writes. Only {@code CONFIRMED -> READY_FOR_DELIVERY}
 * (ready), a new assignee while {@code READY_FOR_DELIVERY} (reassign) and {@code READY_FOR_DELIVERY -> OUT_FOR_DELIVERY}
 * (pickup) are accepted; no command leads back to {@code CONFIRMED}. Ticket 41 adds the delivery outcomes (implementation
 * plan D2, D6, D7, D8, OD3): {@code OUT_FOR_DELIVERY -> DELIVERED} or {@code -> FAILED_DELIVERY} by the assignee (staff
 * record a failure only while the assignee is ineligible), {@code FAILED_DELIVERY -> OUT_FOR_DELIVERY} (retry) and
 * {@code -> RETURNED} by staff. Ticket 43 adds {@code OUT_FOR_DELIVERY -> RETURNED} by staff, only for an Order with a
 * Cancellation Request (implementation plan D7). {@code DELIVERED} and {@code RETURNED} are terminal: no rule accepts them.
 */
final class DispatchRules {
    static final String CONFIRMED = "CONFIRMED";
    static final String READY = "READY_FOR_DELIVERY";
    static final String OUT = "OUT_FOR_DELIVERY";
    static final String FAILED = "FAILED_DELIVERY";
    static final String DELIVERED = "DELIVERED";
    static final String RETURNED = "RETURNED";

    /** A command's answer: accepted, {@code 404} (outside the caller's visibility) or {@code 409 STALE_UPDATE}. */
    enum Outcome { OK, NOT_FOUND, STALE }

    private DispatchRules() {}

    /** OD1, OD11: only an {@code ACTIVE} User whose one role is exactly DeliveryPerson can be assigned or pick up. */
    static boolean eligible(UserRole role, AccountState state) {
        return role == UserRole.DELIVERY_PERSON && state == AccountState.ACTIVE;
    }

    /** D5: the statuses a DeliveryPerson's list and pickup can see. */
    static boolean visible(String status) {
        return READY.equals(status) || OUT.equals(status);
    }

    /** D14, OD10: pickup is offered only while Ready and only when review lets the Order be dispatched. */
    static boolean pickupAllowed(String status, ReviewState review) {
        return READY.equals(status) && review.permitsDispatch();
    }

    /** Ready: a {@code CONFIRMED} Order at the expected version and an eligible target; anything else is stale. */
    static Outcome ready(String status, long version, long expected, boolean targetEligible) {
        if (version != expected || !CONFIRMED.equals(status) || !targetEligible) return Outcome.STALE;
        return Outcome.OK;
    }

    /** Reassign: a {@code READY_FOR_DELIVERY} Order at the expected version and an eligible, different target. */
    static Outcome reassign(String status, long version, long expected, boolean targetEligible, boolean sameAssignee) {
        if (version != expected || !READY.equals(status) || !targetEligible || sameAssignee) return Outcome.STALE;
        return Outcome.OK;
    }

    /**
     * Pickup in D12 order: visibility first (the caller is the assignee, is eligible and the Order is Ready or Out),
     * so a non-assignee or ineligible caller is {@code NOT_FOUND} whatever the version; then version and status; then
     * the review gate (T37-HOOK) for the locked contents revision.
     */
    static Outcome pickup(boolean isAssignee, boolean actorEligible, String status, long version, long expected,
                          ReviewState review) {
        if (!isAssignee || !actorEligible || !visible(status)) return Outcome.NOT_FOUND;
        if (version != expected || !READY.equals(status)) return Outcome.STALE;
        return review.permitsDispatch() ? Outcome.OK : Outcome.STALE;
    }

    /** Ticket 41 D6: the statuses in which the assignee may learn that an Order is theirs (Ticket 40's plus outcomes). */
    static boolean assigned(String status) {
        return READY.equals(status) || OUT.equals(status) || FAILED.equals(status) || DELIVERED.equals(status)
                || RETURNED.equals(status);
    }

    /**
     * Ticket 41 Delivered or failed attempt by the assignee, in D6 order: the caller is the assignee, is eligible and
     * the Order is in the assigned set, else {@code NOT_FOUND} whatever the version; then version and
     * {@code OUT_FOR_DELIVERY}, else {@code STALE} (so the assignee's own replay on a recorded outcome is stale). The rule
     * takes no target: each command writes its own.
     */
    static Outcome outcome(boolean isAssignee, boolean actorEligible, String status, long version, long expected) {
        if (!isAssignee || !actorEligible || !assigned(status)) return Outcome.NOT_FOUND;
        if (version != expected || !OUT.equals(status)) return Outcome.STALE;
        return Outcome.OK;
    }

    /**
     * Ticket 41 OD3: staff record a failed attempt only on an Out Order at the expected version. Whether its assignee
     * is still eligible is read by the service afterwards (the {@code users} row is locked only for a request that
     * passes this rule); an eligible assignee refuses the command there.
     */
    static Outcome staffFailed(String status, long version, long expected) {
        if (version != expected || !OUT.equals(status)) return Outcome.STALE;
        return Outcome.OK;
    }

    /**
     * Ticket 41 D7, OD4: retry accepts only a {@code FAILED_DELIVERY} Order at the expected version. The target's
     * eligibility is read by the service afterwards, as for {@link #staffFailed}.
     */
    static Outcome fromFailed(String status, long version, long expected) {
        if (version != expected || !FAILED.equals(status)) return Outcome.STALE;
        return Outcome.OK;
    }

    /**
     * Ticket 41 D8, OD6, Ticket 43 D7: returned accepts a {@code FAILED_DELIVERY} Order, or an {@code OUT_FOR_DELIVERY}
     * Order that has a Cancellation Request ({@code requested}, read by the service only at Out), at the expected
     * version; anything else is stale. The assignee need not be eligible: the parcel is back.
     */
    static Outcome returned(String status, long version, long expected, boolean requested) {
        if (version != expected || !(FAILED.equals(status) || (OUT.equals(status) && requested)))
            return Outcome.STALE;
        return Outcome.OK;
    }
}
