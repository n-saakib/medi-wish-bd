package bd.mediwish.notification;

import java.math.BigDecimal;

/**
 * The facts a message is rendered from, read from the immutable Order snapshot at send time, plus the owner's current
 * email ({@code null} for a guest or an account without one) and, for {@code ORDER_REJECTED} only, the recorded
 * rejection reason (Ticket 37; {@code null} for other types). It has no password field, so the Guest Access Password
 * cannot reach a message. {@code toString} leaves out every personal value and the reason.
 */
record OrderMessage(String trackingNumber, BigDecimal total, String paymentMethod, String mobile, String email,
                    String rejectionReason) {
    @Override
    public String toString() {
        return "OrderMessage[]";
    }
}
