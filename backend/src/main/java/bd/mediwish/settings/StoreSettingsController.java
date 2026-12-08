package bd.mediwish.settings;

import bd.mediwish.auth.InvalidRequestException;
import org.springframework.boot.autoconfigure.condition.ConditionalOnWebApplication;
import org.springframework.http.MediaType;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PutMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RestController;
import tools.jackson.databind.JsonNode;

import java.util.Map;
import java.util.Set;
import java.util.UUID;

/**
 * Ticket 32 Admin routes (plan D2; Admin only, authorized in {@code SecurityConfiguration}): read and set the guest
 * password email option. The PUT body is exactly {@code {"enabled": boolean}}; the actor is the principal.
 */
@RestController
@ConditionalOnWebApplication(type = ConditionalOnWebApplication.Type.SERVLET)
class StoreSettingsController {
    static final String ROUTE = "/api/admin/settings/guest-password-email";

    private final StoreSettingsService settings;

    StoreSettingsController(StoreSettingsService settings) {
        this.settings = settings;
    }

    @GetMapping(ROUTE)
    Map<String, Boolean> guestPasswordEmail() {
        return Map.of("enabled", settings.guestPasswordEmailEnabled());
    }

    @PutMapping(value = ROUTE, consumes = MediaType.APPLICATION_JSON_VALUE)
    Map<String, Boolean> setGuestPasswordEmail(@AuthenticationPrincipal(expression = "userId") UUID actor,
                                               @RequestBody JsonNode body) {
        if (body == null || !body.isObject() || !Set.of("enabled").equals(Set.copyOf(body.propertyNames()))
                || !body.get("enabled").isBoolean()) throw new InvalidRequestException();
        return Map.of("enabled", settings.setGuestPasswordEmail(actor, body.get("enabled").booleanValue()));
    }
}
