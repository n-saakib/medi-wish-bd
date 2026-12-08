package bd.mediwish.notification;

/**
 * One SMS to send: {@code to} is the Order's 11-digit delivery mobile, {@code dedupeKey} the delivery's stable message
 * id, the same on every attempt. {@code toString} leaves out the recipient and the text.
 */
public record OutgoingSms(String to, String text, String dedupeKey) {
    @Override
    public String toString() {
        return "OutgoingSms[dedupeKey=" + dedupeKey + "]";
    }
}
