package bd.mediwish.order;

import bd.mediwish.auth.AuthProperties;
import jakarta.servlet.http.Cookie;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import org.springframework.http.HttpHeaders;
import org.springframework.http.ResponseCookie;
import org.springframework.stereotype.Component;

import java.security.SecureRandom;
import java.util.Arrays;
import java.util.Base64;
import java.util.List;
import java.util.regex.Pattern;

/**
 * The secure guest binding (E2): an HttpOnly browser-session cookie {@code MW_GUEST_CHECKOUT} holding 256 random bits,
 * sent only to {@code /api/checkout}. The server keeps only its SHA-256 hash as the guest placement scope; the value
 * itself never reaches script, storage, bodies or logs.
 */
@Component
public class GuestCheckoutCookie {
    static final String NAME = "MW_GUEST_CHECKOUT";
    /** 32 bytes as unpadded Base64url: the only value length the server issues. */
    static final int VALUE_LENGTH = 43;
    private static final Pattern USABLE = Pattern.compile("[A-Za-z0-9_-]{" + VALUE_LENGTH + "}");

    private final boolean secure;
    private final SecureRandom random;

    GuestCheckoutCookie(AuthProperties properties, SecureRandom random) {
        this.secure = properties.cookie().secure();
        this.random = random;
    }

    /** Re-sets one usable binding unchanged; otherwise (none, duplicated or not of the issued shape) issues a new value. */
    void bind(HttpServletRequest request, HttpServletResponse response) {
        List<String> values = values(request);
        String value = values.size() == 1 && usable(values.getFirst()) ? values.getFirst() : newValue();
        response.addHeader(HttpHeaders.SET_COOKIE, ResponseCookie.from(NAME, value)
                .httpOnly(true)
                .secure(secure)
                .sameSite("Lax")
                .path("/api/checkout")
                .build()
                .toString());
    }

    /** The scope of a guest placement: the hash of exactly one usable binding, else {@link GuestCheckoutBindingException}. */
    public String requireScope(HttpServletRequest request) {
        List<String> values = values(request);
        if (values.size() != 1 || !usable(values.getFirst())) throw new GuestCheckoutBindingException();
        return hash(values.getFirst());
    }

    static String hash(String value) {
        return PlacementFingerprint.sha256(value);
    }

    private String newValue() {
        byte[] bytes = new byte[32];
        random.nextBytes(bytes);
        return Base64.getUrlEncoder().withoutPadding().encodeToString(bytes);
    }

    private static List<String> values(HttpServletRequest request) {
        Cookie[] cookies = request.getCookies();
        if (cookies == null) return List.of();
        return Arrays.stream(cookies).filter(cookie -> NAME.equals(cookie.getName())).map(Cookie::getValue).toList();
    }

    /**
     * Exactly the issued shape (43 Base64url symbols), so a short, guessable value planted by another origin is never
     * kept as a placement scope, and every value sent back unchanged is header-safe.
     */
    private static boolean usable(String value) {
        return USABLE.matcher(value).matches();
    }
}
