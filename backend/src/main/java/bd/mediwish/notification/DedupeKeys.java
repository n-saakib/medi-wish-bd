package bd.mediwish.notification;

import java.util.random.RandomGenerator;

/**
 * One random provider message id per delivery (D3): 20 Crockford Base32 symbols (100 bits, no I, L, O or U), matching
 * {@code ck_notification_deliveries_key} and SSL Wireless {@code csms_id} (alphanumeric, at most 20). Sent unchanged on
 * every attempt of the delivery; uniqueness is the database's.
 */
final class DedupeKeys {
    static final String ALPHABET = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";
    static final int LENGTH = 20;

    private DedupeKeys() {}

    static String next(RandomGenerator random) {
        var key = new StringBuilder(LENGTH);
        for (int i = 0; i < LENGTH; i++) key.append(ALPHABET.charAt(random.nextInt(ALPHABET.length())));
        return key.toString();
    }
}
