package bd.mediwish.payment;

import java.math.BigDecimal;
import java.util.UUID;

/**
 * A parsed initiation body (impl 4.3): the normalized Tracking Number, the client's attempt key and the amount the
 * customer was shown, at scale 2. {@code toString} shows no field.
 */
record StartPayment(String trackingNumber, UUID attemptKey, BigDecimal expectedAmount) {
    @Override
    public String toString() {
        return "StartPayment[]";
    }
}
