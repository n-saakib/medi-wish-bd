package bd.mediwish.user;

import org.springframework.stereotype.Component;

import java.util.Locale;

/**
 * The one normalization policy shared by registration, profile changes and password login.
 * Mobile values are trimmed and Bengali digits (Ticket 65) become Latin; IdentifierFormats then requires exactly 11
 * digits for new input. Usernames and emails are never mapped, so a sign-in identifier that is a username is not rewritten.
 */
@Component
public final class UserIdentifierNormalizer {
    public NormalizedIdentifier normalize(String rawIdentifier) {
        return new NormalizedIdentifier(username(rawIdentifier), mobile(rawIdentifier), email(rawIdentifier));
    }

    public String username(String value) {
        return value == null ? "" : value.trim().toLowerCase(Locale.ROOT);
    }

    public String mobile(String value) {
        return value == null ? "" : BengaliDigits.toLatin(value.trim());
    }

    public String email(String value) {
        return value == null || value.isBlank() ? null : value.trim().toLowerCase(Locale.ROOT);
    }

    /**
     * The attempt-limit key of a sign-in identifier (Ticket 77): case, outer spaces and Bengali digits share it, as do
     * letters that PostgreSQL may match as one email ({@code ſ} and {@code s}, {@code ẞ} and {@code ss}). Lower-cases
     * and then upper-cases, the order email lookup applies. For counting only, never for lookup; cut to 320 characters.
     */
    public String signInKey(String rawIdentifier) {
        String key = mobile(rawIdentifier).toLowerCase(Locale.ROOT).toUpperCase(Locale.ROOT);
        return key.substring(0, Math.min(key.length(), 320));
    }

    public record NormalizedIdentifier(String username, String mobile, String email) {}
}
