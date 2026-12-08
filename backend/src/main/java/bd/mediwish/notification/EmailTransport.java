package bd.mediwish.notification;

/**
 * Port to an email provider (ADR-0025). An adapter sends one plain-text message, honours
 * {@code app.notifications.provider-timeout} and answers with the provider's outcome.
 */
@FunctionalInterface
public interface EmailTransport {
    SendResult send(OutgoingEmail email);
}
