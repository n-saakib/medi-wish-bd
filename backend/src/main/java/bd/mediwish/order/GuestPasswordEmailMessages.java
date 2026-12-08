package bd.mediwish.order;

import org.springframework.context.MessageSource;
import org.springframework.stereotype.Component;

import java.util.Locale;
import java.util.random.RandomGenerator;

/**
 * Ticket 32 plan D8: the plain-text guest password email from {@code messages.properties}
 * ({@code guestPasswordEmail.subject}, which holds no secret, and {@code guestPasswordEmail.body}, which takes the
 * Tracking Number and the password in its display form), and the nonsecret provider message id. Nothing rendered is
 * stored or logged; a missing key throws.
 */
@Component
class GuestPasswordEmailMessages {
    /** 20 Crockford Base32 symbols, the alphabet and length of the Ticket 26 dedupe keys. */
    static final int MESSAGE_ID_LENGTH = 20;

    private final MessageSource messages;

    GuestPasswordEmailMessages(MessageSource messages) {
        this.messages = messages;
    }

    /** The subject and body; {@code toString} shows neither. */
    record Rendered(String subject, String body) {
        @Override
        public String toString() {
            return "Rendered[redacted]";
        }
    }

    /** {@code password} is the canonical form (12 symbols); the body shows it as {@code XXXX-XXXX-XXXX}. */
    Rendered render(String trackingNumber, String password) {
        if (password.length() != 12) throw new IllegalArgumentException("Not a canonical guest password");
        String display = password.substring(0, 4) + "-" + password.substring(4, 8) + "-" + password.substring(8);
        return new Rendered(messages.getMessage("guestPasswordEmail.subject", null, Locale.ENGLISH),
                messages.getMessage("guestPasswordEmail.body", new Object[] {trackingNumber, display}, Locale.ENGLISH));
    }

    static String messageId(RandomGenerator random) {
        return TrackingNumbers.symbols(random, MESSAGE_ID_LENGTH);
    }
}
