package bd.mediwish.notification;

import java.math.BigDecimal;

/**
 * The facts a message is rendered from, read from the immutable Order snapshot at send time, plus the owner's current
 * email ({@code null} for a guest or an account without one), for {@code ORDER_REJECTED} the recorded rejection reason
 * (Ticket 37) and for {@code REFUND_REJECTED} the refund decision reason (Ticket 35), {@code null} for other types, and
 * {@code refundAmount}, the approved amount of the event's refund request ({@code null} unless the request is
 * approved; Ticket 35) or, for {@code REFUND_COMPLETED}, the recorded Refund's amount (Ticket 36). It has no password field, so the Guest Access Password cannot reach a message.
 * {@code toString} leaves out every personal value, the reason and the amount.
 */
record OrderMessage(String trackingNumber, BigDecimal total, String paymentMethod, String mobile, String email,
                    String rejectionReason, BigDecimal refundAmount) {
    @Override
    public String toString() {
        return "OrderMessage[]";
    }
}
