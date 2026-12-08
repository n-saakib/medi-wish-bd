package bd.mediwish.payment;

/**
 * The classified outcome of one gateway session request (D8, D15): {@link Opened} with a session URL on an allowed
 * origin; {@link Refused} when the gateway definitively created no session; {@link Unknown} when the request may have
 * reached the gateway without a usable answer.
 */
sealed interface GatewayResult {
    /** {@code toString} leaves out the URL and the session key. */
    record Opened(String gatewayUrl, String sessionKey) implements GatewayResult {
        @Override
        public String toString() {
            return "Opened[]";
        }
    }

    record Refused() implements GatewayResult {}

    record Unknown() implements GatewayResult {}
}
