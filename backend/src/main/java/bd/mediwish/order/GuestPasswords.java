package bd.mediwish.order;

import java.util.Locale;
import java.util.random.RandomGenerator;
import java.util.regex.Pattern;

/**
 * Guest Order passwords {@code XXXX-XXXX-XXXX} (E14, O1): 12 random Crockford Base32 symbols (60 bits). Only the
 * Argon2 verifier of the canonical form (upper case, no hyphens) is stored; the shown form is never logged or kept.
 */
final class GuestPasswords {
    static final Pattern FORMAT = Pattern.compile("[0-9A-HJKMNP-TV-Z]{4}-[0-9A-HJKMNP-TV-Z]{4}-[0-9A-HJKMNP-TV-Z]{4}");

    private GuestPasswords() {}

    static String generate(RandomGenerator random) {
        return TrackingNumbers.symbols(random, 4) + "-" + TrackingNumbers.symbols(random, 4) + "-"
                + TrackingNumbers.symbols(random, 4);
    }

    /** The form the verifier is computed from: hyphens removed, upper case. */
    static String canonical(String password) {
        return password.replace("-", "").toUpperCase(Locale.ROOT);
    }
}
