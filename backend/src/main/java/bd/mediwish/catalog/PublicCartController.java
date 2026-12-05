package bd.mediwish.catalog;

import org.springframework.http.MediaType;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RestController;
import tools.jackson.databind.JsonNode;

/** Anonymous, stateless guest cart quote: the browser keeps the cart; the server only prices it. */
@RestController
class PublicCartController {
    private final PublicCartService cart;

    PublicCartController(PublicCartService cart) {
        this.cart = cart;
    }

    @PostMapping(value = "/api/cart/quote", consumes = MediaType.APPLICATION_JSON_VALUE)
    PublicCartQuote quote(@RequestBody JsonNode body) {
        return cart.quote(PublicCartRequests.parse(body));
    }
}
