package bd.mediwish.auth;

import bd.mediwish.user.UserRole;

import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.SecureRandom;
import java.time.Duration;
import java.time.Instant;
import java.util.Locale;
import java.util.UUID;

/** The support-assisted recovery rules, independent of HTTP and persistence. */
public final class AccountRecoveryRules {
    /** {@code ACTOR_DENIED} is a 403; {@code SELF} and {@code NOT_CUSTOMER} refuse a command and label the read. */
    public enum Decision { ACTOR_DENIED, SELF, NOT_CUSTOMER, ELIGIBLE }

    static final Duration CODE_LIFETIME = Duration.ofMinutes(30);
    static final int MAX_WRONG_CODES = 5;
    static final int HISTORY_SIZE = 20;
    /** Crockford base32: no I, L, O or U. Twelve symbols carry 60 random bits. */
    private static final String ALPHABET = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";
    private static final int CODE_LENGTH = 12;

    private AccountRecoveryRules() {}

    public static Decision decide(UserRole actorRole, UUID actorId, UUID targetId, UserRole targetRole) {
        if (actorRole != UserRole.ADMIN) return Decision.ACTOR_DENIED;
        if (actorId.equals(targetId)) return Decision.SELF;
        if (targetRole != UserRole.CUSTOMER) return Decision.NOT_CUSTOMER;
        return Decision.ELIGIBLE;
    }

    /** A new code in normalized form (12 symbols, no separators). */
    static String newCode(SecureRandom random) {
        var code = new StringBuilder(CODE_LENGTH);
        for (int index = 0; index < CODE_LENGTH; index++) code.append(ALPHABET.charAt(random.nextInt(ALPHABET.length())));
        return code.toString();
    }

    /** {@code XXXX-XXXX-XXXX}, the only form ever shown. */
    static String display(String code) {
        return code.substring(0, 4) + "-" + code.substring(4, 8) + "-" + code.substring(8);
    }

    /** Upper-cases, drops spaces and dashes and maps O to 0 and I/L to 1; null unless exactly 12 alphabet symbols remain. */
    static String normalize(String input) {
        if (input == null) return null;
        var code = new StringBuilder(CODE_LENGTH);
        for (char symbol : input.toUpperCase(Locale.ROOT).toCharArray()) {
            if (symbol == ' ' || symbol == '-') continue;
            char mapped = switch (symbol) {
                case 'O' -> '0';
                case 'I', 'L' -> '1';
                default -> symbol;
            };
            if (ALPHABET.indexOf(mapped) < 0 || code.length() == CODE_LENGTH) return null;
            code.append(mapped);
        }
        return code.length() == CODE_LENGTH ? code.toString() : null;
    }

    /** SHA-256 hex, as refresh tokens are stored: the code is random and short-lived, so no salt or slow hash is needed. */
    static String verifier(String normalizedCode) {
        return RefreshTokenHasher.hash(normalizedCode);
    }

    /** Constant-time comparison of the stored verifier with the presented code's. */
    static boolean matches(String storedHash, String normalizedCode) {
        return MessageDigest.isEqual(storedHash.getBytes(StandardCharsets.US_ASCII),
                verifier(normalizedCode).getBytes(StandardCharsets.US_ASCII));
    }

    static boolean usable(AccountRecoveryCheck check, Instant now) {
        return check.codeHash() != null && now.isBefore(check.codeExpiresAt()) && check.wrongCodes() < MAX_WRONG_CODES;
    }
}
