package bd.mediwish.order;

import org.springframework.boot.autoconfigure.condition.ConditionalOnWebApplication;
import org.springframework.http.MediaType;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RestController;
import tools.jackson.databind.JsonNode;

/**
 * Ticket 44 staff route (Admin and Moderator, authorized in {@code SecurityConfiguration}): search guest Orders by
 * checkout mobile and/or Tracking Number. POST keeps the typed values out of URLs and access logs.
 */
@RestController
@ConditionalOnWebApplication(type = ConditionalOnWebApplication.Type.SERVLET)
class GuestOrderSearchController {
    private final GuestOrderSearchService orders;

    GuestOrderSearchController(GuestOrderSearchService orders) {
        this.orders = orders;
    }

    @PostMapping(value = "/api/staff/guest-orders/search", consumes = MediaType.APPLICATION_JSON_VALUE)
    GuestOrderSearchViews.Page search(@RequestBody JsonNode body) {
        return orders.search(GuestOrderSearchRequests.search(body));
    }
}
