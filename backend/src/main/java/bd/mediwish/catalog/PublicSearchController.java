package bd.mediwish.catalog;

import org.springframework.http.MediaType;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RestController;
import tools.jackson.databind.JsonNode;

/** Anonymous Product search; the query text travels only in the JSON body. */
@RestController
class PublicSearchController {
    private final PublicSearchService search;

    PublicSearchController(PublicSearchService search) {
        this.search = search;
    }

    @PostMapping(value = "/api/products/search", consumes = MediaType.APPLICATION_JSON_VALUE)
    PublicSearchPage search(@RequestBody JsonNode body) {
        return search.search(PublicSearchRequests.parse(body));
    }
}
