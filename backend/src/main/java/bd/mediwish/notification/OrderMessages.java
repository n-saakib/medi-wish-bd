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
 * Tracking Number. An {@code ONLINE} Order's {@code ORDER_PLACED} uses the {@code notification.ORDER_PLACED.online.*}
 * keys. Nothing rendered is stored. A missing key or an unexpected fact throws, which the worker records as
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
        String key = "notification." + type.name() + ".";
        Object[] arguments = switch (type) {
            case ORDER_PLACED -> {
                // COD and ONLINE each have their own wording (D20); any other payment method has none.
                key += switch (order.paymentMethod()) {
                    case "COD" -> "";
                    case "ONLINE" -> "online.";
                    case null, default -> throw new IllegalStateException("Unsupported payment method");
                };
                String total = order.total().setScale(2, RoundingMode.UNNECESSARY).toPlainString();
                yield new Object[] {order.trackingNumber(), total};
            }
            case ORDER_CONFIRMED -> new Object[] {order.trackingNumber()};
        };
        return messages.getMessage(key + part, arguments, Locale.ENGLISH);
    }
}
