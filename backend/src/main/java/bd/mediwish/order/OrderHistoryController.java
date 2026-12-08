package bd.mediwish.order;

import org.springframework.boot.autoconfigure.condition.ConditionalOnWebApplication;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.util.MultiValueMap;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

import java.util.UUID;

/**
 * Ticket 33 routes: the signed-in User's own Order history and Order details (Bearer, any role). The owner comes only
 * from the principal; no query key or path segment names a User.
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
}
