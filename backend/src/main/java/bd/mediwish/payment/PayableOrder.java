package bd.mediwish.payment;

import bd.mediwish.order.PaymentMethod;

import java.math.BigDecimal;
import java.util.UUID;

/**
 * The locked Order an initiation decides on: its payability facts and the delivery snapshot the gateway receives
 * (D22). {@code email} is the owning account's current email, null for a guest or an account without one.
 * {@code toString} leaves out personal data.
 */
record PayableOrder(UUID id, String status, PaymentMethod paymentMethod, BigDecimal originalTotal, String recipientName,
                    String mobile, String addressLine, String city, int lineCount, String email) {
    @Override
    public String toString() {
        return "PayableOrder[id=" + id + "]";
    }
}
