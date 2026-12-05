package bd.mediwish.admin;

import bd.mediwish.auth.AccountRecoveryCheck.Method;
import bd.mediwish.auth.AccountRecoveryCheck.Outcome;
import bd.mediwish.auth.AccountRecoveryService;
import bd.mediwish.auth.AccountRecoveryService.CheckCommand;
import bd.mediwish.auth.CurrentUserAuthentication.CurrentUser;
import bd.mediwish.auth.InvalidRequestException;
import org.springframework.http.MediaType;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.web.bind.annotation.*;
import tools.jackson.databind.JsonNode;

import java.util.Set;
import java.util.UUID;
import java.util.regex.Pattern;

/**
 * Admin account-recovery routes. Strict JSON parsing keeps coercion and unknown keys out of the command; responses
 * are plain records and {@code RequestCorrelationFilter} marks every response {@code no-store}.
 */
@RestController
@RequestMapping("/api/admin/users")
class AdminAccountRecoveryController {
    private static final Pattern UUID_TEXT = Pattern.compile("[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}");
    // The sign-in bound: the Admin's own password may predate registration's 6–30 rule.
    private static final int MAX_PASSWORD_LENGTH = 128;
    private final AccountRecoveryService recovery;

    AdminAccountRecoveryController(AccountRecoveryService recovery) { this.recovery = recovery; }

    @GetMapping("/{userId}/account-recovery")
    AccountRecoveryService.Overview overview(@AuthenticationPrincipal CurrentUser current, @PathVariable String userId) {
        return recovery.overview(current, uuid(userId));
    }

    @PostMapping(value = "/{userId}/account-recovery", consumes = MediaType.APPLICATION_JSON_VALUE)
    AccountRecoveryService.CheckResult recordCheck(@AuthenticationPrincipal CurrentUser current, @PathVariable String userId,
                                                   @RequestBody JsonNode body) {
        UUID target = uuid(userId);
        return recovery.recordCheck(current, target, command(body));
    }

    private static CheckCommand command(JsonNode body) {
        if (body == null || !body.isObject() || !Set.of("commandId", "method", "outcome", "password").equals(Set.copyOf(body.propertyNames()))) {
            throw new InvalidRequestException();
        }
        String password = text(body.get("password"));
        if (password.isBlank() || password.length() > MAX_PASSWORD_LENGTH) throw new InvalidRequestException();
        return new CheckCommand(uuid(text(body.get("commandId"))), value(Method.class, body.get("method")),
                value(Outcome.class, body.get("outcome")), password);
    }

    private static String text(JsonNode value) {
        if (value == null || !value.isString()) throw new InvalidRequestException();
        return value.asString();
    }

    private static <E extends Enum<E>> E value(Class<E> type, JsonNode value) {
        try { return Enum.valueOf(type, text(value)); }
        catch (IllegalArgumentException ignored) { throw new InvalidRequestException(); }
    }

    private static UUID uuid(String value) {
        if (value == null || !UUID_TEXT.matcher(value).matches()) throw new InvalidRequestException();
        return UUID.fromString(value);
    }
}
