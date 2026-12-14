package bd.mediwish.order;

import java.math.BigDecimal;
import java.math.RoundingMode;
import java.time.Instant;
import java.time.LocalDate;
import java.time.ZoneId;
import java.util.function.BooleanSupplier;

/**
 * Ticket 35 refund rules (implementation plan section 5), pure: the caller reads the Order under its row lock and acts on
 * the answer; nothing here reads or writes. {@code C} is the active collection amount (0 without one), {@code R} the
 * completed refunds (Ticket 36 D11: the sum of the recorded Refunds, never an approval) and {@code O} the open
 * obligation of the Order's one open request (D2). Ticket 36 adds the Refund record bounds (D5, D7, D12). Every amount
 * is at scale 2.
 */
final class RefundRules {
    /** OD20: the smallest approvable amount. */
    static final BigDecimal MIN_APPROVAL = new BigDecimal("0.01");
    static final String PENDING = "PENDING_REVIEW";
    static final String APPROVED = "APPROVED";
    static final String CUSTOMER = "CUSTOMER";
    static final String EXCESS = "COLLECTION_EXCESS";
    /** Ticket 36 D2: the state of a request whose Refund was recorded. */
    static final String COMPLETED = "COMPLETED";
    /** Ticket 36 D7: the money date is a calendar date on this zone, never the server's default zone. */
    static final ZoneId DHAKA = ZoneId.of("Asia/Dhaka");
    static final BigDecimal ZERO = new BigDecimal("0.00");

    private RefundRules() {}

    /** What a customer submit does under the lock (section 5.1). */
    enum Submit { EXISTING, CREATE, NOTHING }

    /** Section 5.2: {@code cap} is the approval cap of a pending request. The text form holds no amount (D16). */
    record Balance(BigDecimal refunded, BigDecimal openRefund, BigDecimal refundable, BigDecimal cap) {
        @Override
        public String toString() {
            return "Balance[]";
        }
    }

    /**
     * Section 5.2 for the active collection {@code collected} ({@code null}: none), {@code refunded} and the open
     * request's {@code openState} ({@code null}: none) with its {@code openAmount} (requested when pending, approved
     * when approved).
     */
    static Balance balance(BigDecimal collected, BigDecimal refunded, String openState, BigDecimal openAmount) {
        BigDecimal cap = outstanding(collected, refunded);
        BigDecimal open = openState == null ? ZERO
                : PENDING.equals(openState) ? openAmount.min(cap) : openAmount;
        return new Balance(scaled(refunded), scaled(open), scaled(cap.subtract(open).max(ZERO)), scaled(cap));
    }

    /** Section 5.1: an open request is answered as is; otherwise a request needs C − R &gt; 0. */
    static Submit submit(boolean open, BigDecimal collected, BigDecimal refunded) {
        if (open) return Submit.EXISTING;
        return outstanding(collected, refunded).signum() > 0 ? Submit.CREATE : Submit.NOTHING;
    }

    /** C − R, never below zero: what a customer submit requests and a pending request's approval cap. */
    static BigDecimal outstanding(BigDecimal collected, BigDecimal refunded) {
        return scaled((collected == null ? ZERO : collected).subtract(refunded).max(ZERO));
    }

    /**
     * D19 floor [OD23]: the active collection's {@code excess} when the pending request is {@code CUSTOMER}, that excess
     * is above zero and no excess request was opened for the active collection; otherwise {@link #MIN_APPROVAL}.
     * {@code excessOpened} is asked only for a {@code CUSTOMER} request with an excess, so other shapes read nothing.
     */
    static BigDecimal floor(String source, BigDecimal excess, BooleanSupplier excessOpened) {
        return CUSTOMER.equals(source) && excess.signum() > 0 && !excessOpened.getAsBoolean() ? scaled(excess)
                : MIN_APPROVAL;
    }

    /** D19: {@code floor <= amount <= cap}; a cap of 0 leaves only a rejection. */
    static boolean approvable(BigDecimal amount, BigDecimal floor, BigDecimal cap) {
        return amount.compareTo(floor) >= 0 && amount.compareTo(cap) <= 0;
    }

    /** Ticket 36 D12: the excess cash not yet handed back, never below zero. */
    static BigDecimal unreturnedExcess(BigDecimal excess, BigDecimal refunded) {
        return scaled(excess.subtract(refunded).max(ZERO));
    }

    /**
     * Ticket 36 D5: the smallest recordable amount, the unreturned excess capped at the approval and never below
     * {@link #MIN_APPROVAL}, so no short record closes approved money and leaves excess cash unreturned while every
     * approval stays recordable in full.
     */
    static BigDecimal recordFloor(BigDecimal unreturned, BigDecimal approved) {
        return scaled(unreturned.min(approved).max(MIN_APPROVAL));
    }

    /**
     * Ticket 36 D5: {@code floor <= amount <= approved}, and a {@code note} (any non-{@code null}) when the amount is
     * below the approval, as {@link CodCollectionRules#noteAllowed}.
     */
    static boolean recordable(BigDecimal amount, BigDecimal floor, BigDecimal approved, String note) {
        return amount.compareTo(floor) >= 0 && amount.compareTo(approved) <= 0
                && (note != null || amount.compareTo(approved) == 0);
    }

    /**
     * Ticket 36 D7: the money date lies between the Asia/Dhaka date of the collection and the Asia/Dhaka date of
     * {@code now}, both inclusive.
     */
    static boolean dateAllowed(LocalDate refundedOn, Instant collectedAt, Instant now) {
        return !refundedOn.isBefore(collectedAt.atZone(DHAKA).toLocalDate())
                && !refundedOn.isAfter(now.atZone(DHAKA).toLocalDate());
    }

    /** Section 5.1: a void needs no approved open amount and no completed refund (one active collection, OD16). */
    static boolean voidAllowed(BigDecimal approvedOpen, BigDecimal refunded) {
        return approvedOpen.add(refunded).signum() <= 0;
    }

    private static BigDecimal scaled(BigDecimal value) {
        return value.setScale(2, RoundingMode.UNNECESSARY);
    }
}
