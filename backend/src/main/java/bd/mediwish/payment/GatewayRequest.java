package bd.mediwish.payment;

import java.math.BigDecimal;

/**
 * What one gateway session request carries (impl 4.6): the merchant reference, the attempt amount and the Order's
 * delivery snapshot; {@code email} is null when none may be sent (O1). {@code toString} prints no field.
 */
record GatewayRequest(String merchantReference, BigDecimal amount, String customerName, String mobile,
                      String addressLine, String city, String email, int lineCount) {
    @Override
    public String toString() {
        return "GatewayRequest[]";
    }
}
