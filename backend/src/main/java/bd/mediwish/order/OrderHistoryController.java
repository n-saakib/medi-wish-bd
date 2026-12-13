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
 * Ticket 33 routes: the signed-in User's own Order history and Order details (Bearer, any role). The owner comes only
 * from the principal; no query key or path segment names a User. Ticket 38 adds the owner's cancellation (body exactly
 * {@code {}}, D5).
 */
@RestController
@ConditionalOnWebApplication(type = ConditionalOnWebApplication.Type.SERVLET)
class OrderHistoryController {
    private final OrderHistoryService history;

    OrderHistoryController(OrderHistoryService history) {
        this.history = history;
    }

    @GetMapping("/api/user/me/orders")
    OrderHistoryViews.OrderPage orders(@AuthenticationPrincipal(expression = "userId") UUID userId,
                                       @RequestParam MultiValueMap<String, String> query) {
        return history.page(userId, OrderHistoryRequests.page(query));
    }

    @GetMapping("/api/user/me/orders/{orderId}")
    OrderHistoryViews.OrderDetail order(@AuthenticationPrincipal(expression = "userId") UUID userId,
                                        @PathVariable String orderId) {
        return history.detail(userId, OrderHistoryRequests.orderId(orderId));
    }

    @PostMapping(value = "/api/user/me/orders/{orderId}/cancel", consumes = MediaType.APPLICATION_JSON_VALUE)
    OrderHistoryViews.OrderDetail cancel(@AuthenticationPrincipal(expression = "userId") UUID userId,
                                         @PathVariable String orderId, @RequestBody JsonNode body) {
        UUID id = OrderHistoryRequests.orderId(orderId);
        OrderHistoryRequests.cancel(body);
        return history.cancel(userId, id);
    }
}
