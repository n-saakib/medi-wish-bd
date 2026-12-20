package bd.mediwish.order;

import bd.mediwish.auth.InvalidRequestException;
import bd.mediwish.user.BengaliDigits;

import java.util.Locale;
import java.util.random.RandomGenerator;
import java.util.regex.Pattern;

/**
 * Non-sequential Tracking Numbers {@code MW-XXXX-XXXX} (E13, O1): 8 random Crockford Base32 symbols (40 bits), which
 * leave out I, L, O and U. Uniqueness is the database's; a collision just takes the next number.
 */
final class TrackingNumbers {
    static final String ALPHABET = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";
    static final Pattern FORMAT = Pattern.compile("MW-[0-9A-HJKMNP-TV-Z]{4}-[0-9A-HJKMNP-TV-Z]{4}");

    private TrackingNumbers() {}

    /**
     * A typed Tracking Number in its stored form (Ticket 30 D7): Bengali digits become Latin (Ticket 65), then any other
     * non-ASCII is refused before upper-casing (which would map for example 'ſ' to 'S'), then it is stripped and
     * upper-cased; anything else is {@link InvalidRequestException}.
     */
    static String normalize(String raw) {
        String typed = BengaliDigits.toLatin(raw);
        if (typed == null || typed.chars().anyMatch(c -> c > 0x7F)) throw new InvalidRequestException();
        String trackingNumber = typed.strip().toUpperCase(Locale.ROOT);
        if (!FORMAT.matcher(trackingNumber).matches()) throw new InvalidRequestException();
        return trackingNumber;
    }

    static String next(RandomGenerator random) {
        return "MW-" + symbols(random, 4) + "-" + symbols(random, 4);
    }

    /** {@code count} uniformly random symbols of {@link #ALPHABET}. */
    static String symbols(RandomGenerator random, int count) {
        var symbols = new StringBuilder(count);
        for (int i = 0; i < count; i++) symbols.append(ALPHABET.charAt(random.nextInt(ALPHABET.length())));
        return symbols.toString();
    }
}
