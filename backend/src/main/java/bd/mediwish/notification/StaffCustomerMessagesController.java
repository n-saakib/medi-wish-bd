package bd.mediwish.notification;

import org.springframework.boot.autoconfigure.condition.ConditionalOnWebApplication;
import org.springframework.http.MediaType;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RestController;
import tools.jackson.databind.JsonNode;

import java.util.UUID;

/**
 * Ticket 52 staff routes (Admin and Moderator, authorized in {@code SecurityConfiguration}): one Order's customer
 * messages, and "Mark followed up" for the open (event, channel, occurrence) triples the staff member saw, a
 * Bearer-only JSON command whose actor is the principal. Both answer the same body; {@code RequestCorrelationFilter}
 * marks it {@code no-store}. There is no resend, retry or replay route (OQ1).
 */
@RestController
@ConditionalOnWebApplication(type = ConditionalOnWebApplication.Type.SERVLET)
class StaffCustomerMessagesController {
    private final CustomerMessageService messages;

    StaffCustomerMessagesController(CustomerMessageService messages) {
        this.messages = messages;
    }

    @GetMapping("/api/staff/orders/{orderId}/customer-messages")
    CustomerMessageViews.CustomerMessages messages(@PathVariable String orderId) {
        return messages.messages(CustomerMessageRequests.orderId(orderId));
    }

    @PostMapping(value = "/api/staff/orders/{orderId}/customer-messages/follow-up",
            consumes = MediaType.APPLICATION_JSON_VALUE)
    CustomerMessageViews.CustomerMessages followUp(@AuthenticationPrincipal(expression = "userId") UUID actorId,
                                                   @PathVariable String orderId, @RequestBody JsonNode body) {
        UUID id = CustomerMessageRequests.orderId(orderId);
        return messages.followUp(id, CustomerMessageRequests.followUp(body), actorId);
    }
}
