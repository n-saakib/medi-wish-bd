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

import java.util.Arrays;
import java.util.Map;
import java.util.Set;
import java.util.UUID;

/**
 * Ticket 32 Admin routes (plan D2; Admin only, authorized in {@code SecurityConfiguration}): read and set the guest
 * password email option. The PUT body is exactly {@code {"enabled": boolean}}; the actor is the principal. Ticket 38
 * adds the cancellation cutoff routes (Admin only): the read answers {@code {cutoff, changes}}, and the PUT body is
 * exactly {@code {"cutoff": name}} with one of the three exact {@link Cutoff} names; anything else is {@code 400}.
 */
@RestController
@ConditionalOnWebApplication(type = ConditionalOnWebApplication.Type.SERVLET)
class StoreSettingsController {
    static final String ROUTE = "/api/admin/settings/guest-password-email";
    static final String CUTOFF_ROUTE = "/api/admin/settings/cancellation-cutoff";
    private static final Set<String> CUTOFF_NAMES =
            Set.copyOf(Arrays.stream(Cutoff.values()).map(Cutoff::name).toList());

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

    @GetMapping(CUTOFF_ROUTE)
    StoreSettingsService.CutoffSetting cancellationCutoff() {
        return settings.cancellationCutoffSetting();
    }

    @PutMapping(value = CUTOFF_ROUTE, consumes = MediaType.APPLICATION_JSON_VALUE)
    StoreSettingsService.CutoffSetting setCancellationCutoff(@AuthenticationPrincipal(expression = "userId") UUID actor,
                                                             @RequestBody JsonNode body) {
        return settings.setCancellationCutoff(cutoff(body), actor);
    }

    /** The exact body {@code {"cutoff": name}}; a {@code null}, a number or any other spelling is invalid. */
    static Cutoff cutoff(JsonNode body) {
        if (body == null || !body.isObject() || !Set.of("cutoff").equals(Set.copyOf(body.propertyNames()))
                || !body.get("cutoff").isString() || !CUTOFF_NAMES.contains(body.get("cutoff").asString())) {
            throw new InvalidRequestException();
        }
        return Cutoff.valueOf(body.get("cutoff").asString());
    }
}
