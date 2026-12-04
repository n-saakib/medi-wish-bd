package bd.mediwish.catalog;

import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RestController;

/** Anonymous, always-fresh read of the committed catalog version that the storefront puts into its cache keys. */
@RestController
class CatalogVersionController {
    private final CatalogVersion catalogVersion;

    CatalogVersionController(CatalogVersion catalogVersion) {
        this.catalogVersion = catalogVersion;
    }

    @GetMapping("/api/catalog/version")
    CatalogVersionView version() {
        return PublicCatalogViews.version(catalogVersion.current());
    }
}
