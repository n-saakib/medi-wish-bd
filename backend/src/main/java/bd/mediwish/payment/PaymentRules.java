package bd.mediwish.payment;

import bd.mediwish.order.PaymentMethod;

import java.math.BigDecimal;
import java.math.RoundingMode;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.util.HexFormat;
import java.util.Optional;
import java.util.Set;

/**
 * Pure initiation rules (Ticket 27 D6, D8, D9 and impl 4.5 rows 6–11): payability, the request fingerprint, the
 * decision for one request and the public attempt state.
 */
final class PaymentRules {
    /** An allow-list, so a later status (for example Ticket 38's {@code CANCELLED}) is not payable without a change. */
    static final Set<String> PAYABLE_STATUSES = Set.of("PLACED", "CONFIRMED");
    static final String CURRENCY = "BDT";

    /** What a request does, in the order of impl 4.5. */
    enum Decision {
        /** Answer the stored attempt again, without a gateway call. */
        REPLAY,
        /** {@code 409 PAYMENT_CONFLICT}: this key was used with another amount. */
        CONFLICT,
        /** {@code 409 PAYMENT_CHANGED}: the Order is not payable online at this amount. */
        CHANGED,
        /** {@code 409 PAYMENT_IN_PROGRESS}: another key's attempt is live. */
        IN_PROGRESS,
        /** {@code 503 PAYMENT_UNAVAILABLE}: this key's attempt was not opened. */
        UNAVAILABLE,
        /** Create an attempt and call the gateway. */
        NEW
    }

    private PaymentRules() {}

    /** No revision exists before Ticket 39, so the payable amount is the placed total. */
    static BigDecimal payableAmount(PayableOrder order) {
        return order.originalTotal();
    }

    /** Online, in a payable status, and payable at exactly {@code expectedAmount} (numerically, so 117.2 = 117.20). */
    static boolean eligible(PayableOrder order, BigDecimal expectedAmount) {
        return order.paymentMethod() == PaymentMethod.ONLINE && PAYABLE_STATUSES.contains(order.status())
                && payableAmount(order).compareTo(expectedAmount) == 0;
    }

    /** SHA-256 hex of {@code v1|<amount at scale 2>|BDT}; the key is the identity, not part of the fingerprint. */
    static String fingerprint(BigDecimal amount) {
        String canonical = "v1|" + amount.setScale(2, RoundingMode.UNNECESSARY).toPlainString() + "|" + CURRENCY;
        try {
            return HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256")
                    .digest(canonical.getBytes(StandardCharsets.UTF_8)));
        } catch (NoSuchAlgorithmException impossible) {
            throw new IllegalStateException(impossible);
        }
    }

    /**
     * {@code byKey} is the Order's attempt with this request's key; {@code live} is the Order's live attempt whatever
     * its key (it may be {@code byKey} itself). A known key is judged first; for a new key a live attempt answers
     * before eligibility, so the "don't pay again" signal is never hidden by a stale amount. An uncertain replay is
     * answered without an eligibility check because it never carries a URL.
     */
    static Decision decide(Optional<StoredAttempt> byKey, Optional<StoredAttempt> live, boolean eligible,
                           String fingerprint) {
        if (byKey.isPresent()) {
            var attempt = byKey.get();
            if (!attempt.fingerprint().equals(fingerprint)) return Decision.CONFLICT;
            return switch (attempt.state()) {
                case INITIATING, UNKNOWN -> Decision.REPLAY;
                case NOT_OPENED -> Decision.UNAVAILABLE;
                case OPEN -> eligible ? Decision.REPLAY : Decision.CHANGED;
            };
        }
        if (live.isPresent()) return Decision.IN_PROGRESS;
        return eligible ? Decision.NEW : Decision.CHANGED;
    }

    /** {@code OPEN}, or {@code VERIFYING} for an uncertain attempt; a {@code NOT_OPENED} attempt has no public state. */
    static String publicState(AttemptState state) {
        return switch (state) {
            case OPEN -> "OPEN";
            case INITIATING, UNKNOWN -> "VERIFYING";
            case NOT_OPENED -> throw new IllegalArgumentException("A NOT_OPENED attempt is answered 503");
        };
    }
}
