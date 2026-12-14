package bd.mediwish.notification;

import org.springframework.boot.autoconfigure.condition.ConditionalOnWebApplication;
import org.springframework.context.MessageSource;
import org.springframework.stereotype.Component;

import java.math.RoundingMode;
import java.util.Locale;

/**
 * Renders English message text at send time from {@code messages.properties} ({@code notification.<TYPE>.sms},
 * {@code .email.subject}, {@code .email.body}, for the channels the type uses). {@code ORDER_PLACED} takes the Tracking
 * Number and the total as the placement answer shows it ({@code 29.25}); {@code ORDER_CONFIRMED} (email only) takes the
 * Tracking Number; {@code ORDER_REJECTED} (Ticket 37) takes the Tracking Number and the rejection reason verbatim;
 * {@code ORDER_OUT_FOR_DELIVERY} (Ticket 40, also a Ticket 41 retry) takes the Tracking Number and the total as cash to
 * collect (Ticket 39: the revised payable, see {@code NotificationRepository}); Ticket 41's {@code ORDER_DELIVERED},
 * {@code ORDER_DELIVERY_FAILED} and {@code ORDER_RETURNED} take the Tracking Number only (no amount, no failure note),
 * as do Ticket 38's {@code ORDER_CANCELLED} and Ticket 39's {@code ORDER_REVISED} (no note, no changes). Ticket 35's
 * {@code REFUND_REQUESTED} takes the Tracking Number, {@code REFUND_APPROVED} the Tracking Number and the approved
 * amount ({@code 1040.00}) and {@code REFUND_REJECTED} the Tracking Number and the staff reason verbatim; Ticket 36's
 * {@code REFUND_COMPLETED} the Tracking Number and the recorded Refund's amount (never the reference, note or date).
 * Every subject takes the Tracking Number only. Nothing rendered is stored. A missing key or an unexpected fact (such
 * as a rejection without a reason) throws, which the worker records as {@code LOCAL_FAILURE}.
 */
@Component
@ConditionalOnWebApplication(type = ConditionalOnWebApplication.Type.SERVLET)
class OrderMessages {
    private final MessageSource messages;

    OrderMessages(MessageSource messages) {
        this.messages = messages;
    }

    String sms(NotificationEventType type, OrderMessage order) {
        return render(type, "sms", order);
    }

    String emailSubject(NotificationEventType type, OrderMessage order) {
        return render(type, "email.subject", order);
    }

    String emailBody(NotificationEventType type, OrderMessage order) {
        return render(type, "email.body", order);
    }

    private String render(NotificationEventType type, String part, OrderMessage order) {
        Object[] arguments = switch (type) {
            case ORDER_PLACED, ORDER_OUT_FOR_DELIVERY -> {
                // Both texts speak of cash on delivery; any other payment method has no wording yet.
                if (!"COD".equals(order.paymentMethod())) throw new IllegalStateException("Unsupported payment method");
                String total = order.total().setScale(2, RoundingMode.UNNECESSARY).toPlainString();
                yield new Object[] {order.trackingNumber(), total};
            }
            case ORDER_CONFIRMED, ORDER_DELIVERED, ORDER_DELIVERY_FAILED, ORDER_RETURNED, ORDER_CANCELLED,
                 ORDER_REVISED, REFUND_REQUESTED -> new Object[] {order.trackingNumber()};
            case ORDER_REJECTED, REFUND_REJECTED -> {
                if (order.rejectionReason() == null) throw new IllegalStateException("Missing rejection reason");
                yield new Object[] {order.trackingNumber(), order.rejectionReason()};
            }
            case REFUND_APPROVED, REFUND_COMPLETED -> {
                if (order.refundAmount() == null) throw new IllegalStateException("Missing refund amount");
                // A string, never the BigDecimal, so MessageFormat cannot group or trim it (1040.00, not 1,040).
                yield new Object[] {order.trackingNumber(),
                        order.refundAmount().setScale(2, RoundingMode.UNNECESSARY).toPlainString()};
            }
        };
        return messages.getMessage("notification." + type.name() + "." + part, arguments, Locale.ENGLISH);
    }
}
