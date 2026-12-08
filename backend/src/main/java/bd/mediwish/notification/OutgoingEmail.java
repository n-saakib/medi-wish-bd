package bd.mediwish.notification;

/**
 * One plain-text email to send to the account's current address; {@code dedupeKey} is the delivery's stable message id,
 * the same on every attempt. {@code toString} leaves out the recipient, subject and body.
 */
public record OutgoingEmail(String to, String subject, String body, String dedupeKey) {
    @Override
    public String toString() {
        return "OutgoingEmail[dedupeKey=" + dedupeKey + "]";
    }
}
