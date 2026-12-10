package bd.mediwish.order;

import org.springframework.boot.autoconfigure.condition.ConditionalOnWebApplication;
import org.springframework.http.MediaType;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.util.MultiValueMap;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;
import tools.jackson.databind.JsonNode;

import java.util.UUID;

/**
 * Ticket 40 delivery routes (DeliveryPerson and higher, authorized in {@code SecurityConfiguration}; TEST-32): the
 * caller's own assigned Orders and the pickup command. The caller is always the principal; the Order is named only by
 * its UUID. There is no staff pickup route (OD2). Ticket 41 adds the assignee's outcomes, Delivered and a failed attempt
 * with a note (D3); staff never record Delivered (OD3).
 */
@RestController
@ConditionalOnWebApplication(type = ConditionalOnWebApplication.Type.SERVLET)
class DeliveryOrderController {
    private final DeliveryOrderService deliveries;

    DeliveryOrderController(DeliveryOrderService deliveries) {
        this.deliveries = deliveries;
    }

    @GetMapping("/api/delivery/orders")
    DeliveryOrderViews.Page orders(@AuthenticationPrincipal(expression = "userId") UUID actorId,
                                   @RequestParam MultiValueMap<String, String> query) {
        var request = DeliveryOrderRequests.list(query);
        return deliveries.page(actorId, request.status(), request.page());
    }

    @PostMapping(value = "/api/delivery/orders/{orderId}/pickup", consumes = MediaType.APPLICATION_JSON_VALUE)
    DeliveryOrderViews.Item pickup(@AuthenticationPrincipal(expression = "userId") UUID actorId,
                                   @PathVariable String orderId, @RequestBody JsonNode body) {
        UUID id = DeliveryOrderRequests.orderId(orderId);
        return deliveries.pickup(id, DeliveryOrderRequests.pickupVersion(body), actorId);
    }

    @PostMapping(value = "/api/delivery/orders/{orderId}/delivered", consumes = MediaType.APPLICATION_JSON_VALUE)
    DeliveryOrderViews.Item delivered(@AuthenticationPrincipal(expression = "userId") UUID actorId,
                                      @PathVariable String orderId, @RequestBody JsonNode body) {
        UUID id = DeliveryOrderRequests.orderId(orderId);
        return deliveries.delivered(id, DeliveryOrderRequests.deliveredVersion(body), actorId);
    }

    @PostMapping(value = "/api/delivery/orders/{orderId}/failed", consumes = MediaType.APPLICATION_JSON_VALUE)
    DeliveryOrderViews.Item failed(@AuthenticationPrincipal(expression = "userId") UUID actorId,
                                   @PathVariable String orderId, @RequestBody JsonNode body) {
        UUID id = DeliveryOrderRequests.orderId(orderId);
        var request = DeliveryOrderRequests.failedBody(body);
        return deliveries.failed(id, request.version(), request.note(), actorId);
    }
}
