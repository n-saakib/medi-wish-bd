package bd.mediwish.cart;

import org.springframework.http.MediaType;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.web.bind.annotation.DeleteMapping;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.PutMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;
import tools.jackson.databind.JsonNode;

import java.util.UUID;

/**
 * The signed-in User's own cart (Ticket 24). The authenticated principal is the only owner input. Bodies and path ids
 * are parsed before the write; each command commits its write and then answers the freshly read cart.
 */
@RestController
@RequestMapping("/api/user/me/cart")
class AccountCartController {
    private final AccountCartService carts;

    AccountCartController(AccountCartService carts) {
        this.carts = carts;
    }

    @GetMapping
    AccountCartViews.AccountCartResponse cart(@AuthenticationPrincipal(expression = "userId") UUID userId) {
        return carts.read(userId, null);
    }

    @PutMapping(value = "/lines/{productId}", consumes = MediaType.APPLICATION_JSON_VALUE)
    AccountCartViews.AccountCartResponse setQuantity(@AuthenticationPrincipal(expression = "userId") UUID userId,
                                                     @PathVariable String productId, @RequestBody JsonNode body) {
        UUID product = AccountCartRequests.productId(productId);
        int quantity = AccountCartRequests.quantity(body);
        carts.setQuantity(userId, product, quantity);
        return carts.read(userId, null);
    }

    @DeleteMapping("/lines/{productId}")
    AccountCartViews.AccountCartResponse remove(@AuthenticationPrincipal(expression = "userId") UUID userId,
                                                @PathVariable String productId) {
        UUID product = AccountCartRequests.productId(productId);
        carts.remove(userId, product);
        return carts.read(userId, null);
    }

    @PostMapping(value = "/merges", consumes = MediaType.APPLICATION_JSON_VALUE)
    AccountCartViews.AccountCartResponse merge(@AuthenticationPrincipal(expression = "userId") UUID userId,
                                               @RequestBody JsonNode body) {
        var request = AccountCartRequests.merge(body);
        var outcome = carts.merge(userId, request.mergeId(), request.lines());
        return carts.read(userId, outcome);
    }

    /** Takes no body: the seen prices are always the server's current prices of the stored lines. */
    @PutMapping("/seen-prices")
    AccountCartViews.AccountCartResponse markPricesSeen(@AuthenticationPrincipal(expression = "userId") UUID userId) {
        carts.markPricesSeen(userId);
        return carts.read(userId, null);
    }
}
