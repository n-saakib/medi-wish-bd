package bd.mediwish.auth;

import bd.mediwish.user.UserIdentifierNormalizer;
import bd.mediwish.user.UserService;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.ResponseStatus;
import org.springframework.web.bind.annotation.RestController;
import tools.jackson.databind.JsonNode;

import java.util.Set;

/**
 * Public account-recovery completion. Every body check runs before any lookup, so a malformed request counts nothing;
 * the username is normalized like sign-in but not format-checked, so older usernames still work. Control characters are
 * refused here because PostgreSQL rejects a NUL byte in a query parameter, which would otherwise answer 500.
 */
@RestController
@RequestMapping("/api/auth/account-recovery")
class AccountRecoveryController {
    private static final int MAX_USERNAME_LENGTH = 50;
    private final AccountRecoveryService recovery;
    private final UserIdentifierNormalizer identifiers;

    AccountRecoveryController(AccountRecoveryService recovery, UserIdentifierNormalizer identifiers) {
        this.recovery = recovery;
        this.identifiers = identifiers;
    }

    @PostMapping(value = "/complete", consumes = MediaType.APPLICATION_JSON_VALUE)
    @ResponseStatus(HttpStatus.NO_CONTENT)
    void complete(@RequestBody JsonNode body) {
        if (body == null || !body.isObject()
                || !Set.of("username", "recoveryCode", "newPassword").equals(Set.copyOf(body.propertyNames()))) {
            throw new InvalidRequestException();
        }
        String username = identifiers.username(text(body.get("username")));
        String code = AccountRecoveryRules.normalize(text(body.get("recoveryCode")));
        String newPassword = text(body.get("newPassword"));
        if (username.isEmpty() || username.length() > MAX_USERNAME_LENGTH
                || username.chars().anyMatch(Character::isISOControl) || code == null
                || !UserService.isAcceptablePassword(newPassword)) {
            throw new InvalidRequestException();
        }
        recovery.complete(username, code, newPassword);
    }

    private static String text(JsonNode value) {
        if (value == null || !value.isString()) throw new InvalidRequestException();
        return value.asString();
    }
}
