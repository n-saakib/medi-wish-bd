package bd.mediwish.user;

import bd.mediwish.auth.InvalidRequestException;
import bd.mediwish.auth.CurrentUserAuthentication.CurrentUser;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.web.bind.annotation.*;
import tools.jackson.databind.JsonNode;
import java.time.LocalDate;
import java.time.format.DateTimeParseException;
import java.util.HashSet;
import java.util.Set;
import java.util.UUID;

/** Owner-only profile adapter. Checks exact JSON keys and types before entering a transaction. */
@RestController
@RequestMapping("/api/user/me")
public class ProfileController {
    private static final Set<String> PROFILE_KEYS = Set.of("fullName", "email", "mobile", "dateOfBirth", "version");
    private static final int MAX_CURRENT_PASSWORD_LENGTH = 128;

    private final ProfileService profiles;

    public ProfileController(ProfileService profiles) {
        this.profiles = profiles;
    }

    @GetMapping("/profile")
    ProfileView profile(@AuthenticationPrincipal(expression = "userId") UUID userId) {
        return profiles.profile(userId);
    }

    /** {@code currentPassword} is optional here; the service requires it when the email or mobile changes. */
    @PutMapping("/profile")
    ProfileView update(@AuthenticationPrincipal CurrentUser current, @RequestBody JsonNode body) {
        boolean withPassword = body != null && body.isObject() && body.has("currentPassword");
        Set<String> keys = new HashSet<>(PROFILE_KEYS);
        if (withPassword) keys.add("currentPassword");
        requireKeys(body, keys);
        String currentPassword = null;
        if (withPassword) {
            JsonNode password = body.get("currentPassword");
            if (!password.isString() || password.stringValue().length() > MAX_CURRENT_PASSWORD_LENGTH) {
                throw new InvalidRequestException();
            }
            currentPassword = password.stringValue();
        }
        if (!body.get("mobile").isString()) throw new InvalidRequestException();
        var version = body.get("version");
        if (!version.isIntegralNumber() || !version.canConvertToLong() || version.longValue() < 0) {
            throw new InvalidRequestException();
        }
        return profiles.update(current.userId(), current.sessionId(), new ProfileEdit(text(body.get("fullName")),
                text(body.get("email")), body.get("mobile").stringValue(), date(body.get("dateOfBirth")),
                version.longValue(), currentPassword));
    }

    private static void requireKeys(JsonNode body, Set<String> keys) {
        if (body == null || !body.isObject() || !Set.copyOf(body.propertyNames()).equals(keys)) {
            throw new InvalidRequestException();
        }
    }

    private static String text(JsonNode value) {
        if (value.isNull()) return null;
        if (!value.isString()) throw new InvalidRequestException();
        return value.stringValue();
    }

    private static LocalDate date(JsonNode value) {
        String date = text(value);
        if (date == null) return null;
        if (!date.matches("[0-9]{4}-[0-9]{2}-[0-9]{2}")) throw new InvalidRequestException();
        try {
            return LocalDate.parse(date);
        } catch (DateTimeParseException exception) {
            throw new InvalidRequestException();
        }
    }
}
