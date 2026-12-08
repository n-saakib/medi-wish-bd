package bd.mediwish.notification;

/**
 * A provider's answer to one send. {@link Accepted}: the provider took the message. {@link Rejected}: it definitively
 * refused this message. {@link Unavailable}: it definitely did not accept (unreachable, throttled, temporary error).
 * {@link Unknown}: the request may have reached it with no definite answer.
 */
public sealed interface SendResult {
    record Accepted() implements SendResult {}

    record Rejected() implements SendResult {}

    record Unavailable() implements SendResult {}

    record Unknown() implements SendResult {}
}
