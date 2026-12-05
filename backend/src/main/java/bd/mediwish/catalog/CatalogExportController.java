package bd.mediwish.catalog;

import bd.mediwish.auth.CurrentUserAuthentication.CurrentUser;
import jakarta.servlet.http.HttpServletResponse;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.Path;

/** Staff catalog file download with the staff Products list filters; the temporary file is always deleted. */
@RestController
@RequestMapping("/api/staff")
class CatalogExportController {
    private final CatalogExportService exports;

    CatalogExportController(CatalogExportService exports) {
        this.exports = exports;
    }

    @GetMapping("/products/export")
    void export(@RequestParam(required = false) String format, @RequestParam(required = false) String q,
                @RequestParam(required = false) String categoryId, @RequestParam(required = false) String status,
                @RequestParam(required = false) String reviewRequired,
                @AuthenticationPrincipal CurrentUser current, HttpServletResponse response) throws IOException {
        CatalogAuthorization.require(current, CatalogArea.CATALOG);
        CatalogExportFormat type = CatalogExportFormat.parse(format);
        var export = exports.export(type, CatalogRequests.query(q),
                categoryId == null ? null : CatalogRequests.uuid(categoryId), CatalogRequests.status(status),
                CatalogRequests.queryBoolean(reviewRequired, false));
        Path file = export.file();
        try {
            response.setContentType(type.contentType());
            response.setContentLengthLong(Files.size(file));
            response.setHeader("Content-Disposition", "attachment; filename=\"" + export.fileName() + "\"");
            response.setHeader("X-Content-Type-Options", "nosniff");
            Files.copy(file, response.getOutputStream());
        } finally {
            Files.deleteIfExists(file);
        }
    }
}
