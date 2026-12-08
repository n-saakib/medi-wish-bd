package bd.mediwish.notification;

import org.springframework.boot.autoconfigure.condition.ConditionalOnWebApplication;
import org.springframework.context.MessageSource;
import org.springframework.stereotype.Component;

import java.math.RoundingMode;
import java.util.Locale;

/**
 * Renders English message text at send time from {@code messages.properties} ({@code notification.<TYPE>.sms},
 * {@code .email.subject}, {@code .email.body}) with the Tracking Number and the total as the placement answer shows it
 * ({@code 29.25}). Nothing rendered is stored. A missing key or an unexpected fact throws, which the worker records as
 * {@code LOCAL_FAILURE}.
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
        String prefix = switch (type) {
            case ORDER_PLACED -> {
                // The ORDER_PLACED text says "cash on delivery"; any other payment method has no wording yet.
                if (!"COD".equals(order.paymentMethod())) throw new IllegalStateException("Unsupported payment method");
                yield "notification.ORDER_PLACED.";
            }
        };
        String total = order.total().setScale(2, RoundingMode.UNNECESSARY).toPlainString();
        return messages.getMessage(prefix + part, new Object[] {order.trackingNumber(), total}, Locale.ENGLISH);
    }
}
