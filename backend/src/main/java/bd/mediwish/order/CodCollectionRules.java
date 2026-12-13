package bd.mediwish.order;

import java.math.BigDecimal;
import java.math.RoundingMode;
import java.time.Instant;
import java.time.temporal.ChronoUnit;

/**
 * Ticket 42 COD collection rules as pure functions (implementation plan D3–D7, D12, D19). The service reads the inputs
 * under the Order row lock and acts on the answer; nothing here reads or writes. A collection is recorded only on a
 * {@code DELIVERED} Order with no active collection (OD2, OD4) and voided only while one is active (OD6); the payment
 * figures are derived from the payable total and the active amount alone (OD9, OD10).
 */
final class CodCollectionRules {
    static final String NOT_COLLECTED = "NOT_COLLECTED";
    static final String COLLECTED = "COLLECTED";

    /** A command's answer: accepted, {@code 409 STALE_UPDATE} or {@code 400 INVALID_REQUEST}. */
    enum Outcome { OK, STALE, INVALID }

    /** D12: the derived payment figures, each at scale 2. The text form holds no amount (D18). */
    record Figures(String state, BigDecimal collected, BigDecimal excess) {
        @Override
        public String toString() {
            return "Figures[state=" + state + "]";
        }
    }

    private CodCollectionRules() {}

    /** D3, D4: record only at the expected version, on a {@code DELIVERED} Order, with no active collection. */
    static Outcome record(String status, long version, long expected, boolean hasActive) {
        if (version != expected || !DispatchRules.DELIVERED.equals(status) || hasActive) return Outcome.STALE;
        return Outcome.OK;
    }

    /** D8: void only at the expected version while a collection is active. */
    static Outcome voidable(long version, long expected, boolean hasActive) {
        if (version != expected || !hasActive) return Outcome.STALE;
        return Outcome.OK;
    }

    /**
     * D6, OD3: the collection time lies between the pickup minute ({@code dispatchedAt} floored to the minute) and
     * {@code now}, both inclusive. A missing pickup time (never the case for a Delivered Order) refuses.
     */
    static Outcome timeAllowed(Instant collectedAt, Instant dispatchedAt, Instant now) {
        if (dispatchedAt == null || collectedAt.isBefore(dispatchedAt.truncatedTo(ChronoUnit.MINUTES))
                || collectedAt.isAfter(now)) return Outcome.INVALID;
        return Outcome.OK;
    }

    /** D7, OD5: a note is required when the amount differs from the payable total (compared scale-insensitively). */
    static Outcome noteAllowed(BigDecimal amount, BigDecimal payable, String note) {
        return note == null && amount.compareTo(payable) != 0 ? Outcome.INVALID : Outcome.OK;
    }

    /**
     * D12, OD9, OD10: {@code NOT_COLLECTED} with nothing collected when {@code activeAmount} is {@code null}, else
     * {@code COLLECTED} with that amount; the excess is what was collected above the payable total, never negative.
     */
    static Figures figures(BigDecimal payable, BigDecimal activeAmount) {
        if (activeAmount == null) return new Figures(NOT_COLLECTED, scaled(BigDecimal.ZERO), scaled(BigDecimal.ZERO));
        return new Figures(COLLECTED, scaled(activeAmount), scaled(activeAmount.subtract(payable).max(BigDecimal.ZERO)));
    }

    private static BigDecimal scaled(BigDecimal value) {
        return value.setScale(2, RoundingMode.UNNECESSARY);
    }
}
