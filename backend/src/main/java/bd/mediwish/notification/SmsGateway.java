package bd.mediwish.notification;

/**
 * Port to an SMS provider (ADR-0027). An adapter sends one message, honours {@code app.notifications.provider-timeout}
 * and answers with the provider's outcome; {@link OutgoingSms#dedupeKey()} is the stable per-delivery message id.
 */
@FunctionalInterface
public interface SmsGateway {
    SendResult send(OutgoingSms sms);
}
