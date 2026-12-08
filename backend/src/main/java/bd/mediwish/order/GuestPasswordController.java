package bd.mediwish.order;

import org.springframework.boot.autoconfigure.condition.ConditionalOnWebApplication;
import org.springframework.http.MediaType;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RestController;
import tools.jackson.databind.JsonNode;

import java.util.UUID;

/**
 * Ticket 45 staff route (Moderator, and Admin through the role hierarchy, authorized in {@code SecurityConfiguration}): regenerate the password
 * of one guest Order after recorded verification. The Order is named by its UUID; the actor is the principal.
 */
@RestController
@ConditionalOnWebApplication(type = ConditionalOnWebApplication.Type.SERVLET)
class GuestPasswordController {
    private final GuestPasswordService service;

    GuestPasswordController(GuestPasswordService service) {
        this.service = service;
    }

    @PostMapping(value = "/api/staff/orders/{orderId}/guest-password", consumes = MediaType.APPLICATION_JSON_VALUE)
    GuestPasswordViews.Result regenerate(@AuthenticationPrincipal(expression = "userId") UUID actorId,
                                         @PathVariable String orderId, @RequestBody JsonNode body) {
        UUID id = StaffOrderRequests.orderId(orderId);
        return service.regenerate(id, GuestPasswordRequests.regenerate(body), actorId);
    }
}
