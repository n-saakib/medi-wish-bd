package bd.mediwish.closure;

import bd.mediwish.auth.CurrentUserAuthentication.CurrentUser;
import bd.mediwish.auth.InvalidRequestException;
import org.springframework.http.MediaType;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;
import tools.jackson.databind.JsonNode;

import java.util.Set;
import java.util.UUID;

/**
 * The signed-in Customer's own Account Closure request and progress (Ticket 46). The authenticated principal is the only
 * owner input. The body is exactly {@code {"currentPassword": string}}, 1-128 characters, checked before the
 * transaction so a malformed body is never counted as a password attempt; whitespace-only reaches the service.
 */
@RestController
@RequestMapping("/api/user/me/closure")
class AccountClosureController {
    private static final int MAX_PASSWORD_LENGTH = 128;

    private final AccountClosureService closures;

    AccountClosureController(AccountClosureService closures) {
        this.closures = closures;
    }

    @GetMapping
    AccountClosureView progress(@AuthenticationPrincipal(expression = "userId") UUID userId) {
        return closures.status(userId);
    }

    @PostMapping(consumes = MediaType.APPLICATION_JSON_VALUE)
    AccountClosureView request(@AuthenticationPrincipal CurrentUser current, @RequestBody JsonNode body) {
        return closures.request(current, password(body));
    }

    private static String password(JsonNode body) {
        if (body == null || !body.isObject() || !Set.copyOf(body.propertyNames()).equals(Set.of("currentPassword"))) {
            throw new InvalidRequestException();
        }
        JsonNode password = body.get("currentPassword");
        if (!password.isString() || password.stringValue().isEmpty()
                || password.stringValue().length() > MAX_PASSWORD_LENGTH) {
            throw new InvalidRequestException();
        }
        return password.stringValue();
    }
}
