package bd.mediwish.payment;

import java.math.BigDecimal;

/**
 * The answer to an initiation (impl 4.4): the public state ({@code OPEN} or {@code VERIFYING}), the attempt amount, the
 * gateway URL (only when {@code OPEN}) and whether it replays a stored attempt. {@code toString} leaves out the URL.
 */
record PaymentOutcome(String state, BigDecimal amount, String gatewayUrl, boolean replayed) {
    static PaymentOutcome of(AttemptState state, BigDecimal amount, String gatewayUrl, boolean replayed) {
        return new PaymentOutcome(PaymentRules.publicState(state), amount,
                state == AttemptState.OPEN ? gatewayUrl : null, replayed);
    }

    @Override
    public String toString() {
        return "PaymentOutcome[state=" + state + ", replayed=" + replayed + "]";
    }
}
