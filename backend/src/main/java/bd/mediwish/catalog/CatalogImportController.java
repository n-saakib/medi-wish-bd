package bd.mediwish.catalog;

import bd.mediwish.auth.CurrentUserAuthentication.CurrentUser;
import jakarta.servlet.ServletException;
import org.springframework.boot.autoconfigure.condition.ConditionalOnWebApplication;
import org.springframework.http.MediaType;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;
import org.springframework.web.multipart.MultipartException;
import org.springframework.web.multipart.MultipartFile;
import org.springframework.web.multipart.MultipartHttpServletRequest;

import java.io.IOException;
import java.util.HashSet;
import java.util.Set;

/** Catalog import preview and apply; both take one multipart file, and apply also takes the client's import id. */
@RestController
@ConditionalOnWebApplication(type = ConditionalOnWebApplication.Type.SERVLET)
@RequestMapping("/api/staff/catalog-imports")
class CatalogImportController {
    private final CatalogImportService imports;

    CatalogImportController(CatalogImportService imports) { this.imports = imports; }

    @PostMapping(path = "/preview", consumes = MediaType.MULTIPART_FORM_DATA_VALUE)
    CatalogImportReport preview(MultipartHttpServletRequest body, @AuthenticationPrincipal CurrentUser current) throws IOException {
        CatalogAuthorization.require(current, CatalogArea.CATALOG);
        MultipartFile file = file(body, Set.of());
        return imports.preview(file.getBytes(), file.getOriginalFilename(), current);
    }

    @PostMapping(consumes = MediaType.MULTIPART_FORM_DATA_VALUE)
    CatalogImportReport apply(MultipartHttpServletRequest body, @AuthenticationPrincipal CurrentUser current) throws IOException {
        CatalogAuthorization.require(current, CatalogArea.CATALOG);
        MultipartFile file = file(body, Set.of("id"));
        return imports.apply(CatalogRequests.uuid(body.getParameter("id")), file.getBytes(), file.getOriginalFilename(), current);
    }

    /**
     * Exactly one {@code file} part with a name, plus exactly the given text parts, each once. Servlet parameters
     * merge query strings and form fields, so every field must also arrive as an actual body part.
     */
    private static MultipartFile file(MultipartHttpServletRequest request, Set<String> fields) {
        var files = request.getMultiFileMap(); var parameters = request.getParameterMap();
        if (files.size() != 1 || !files.containsKey("file") || files.get("file").size() != 1
                || !parameters.keySet().equals(fields)
                || parameters.values().stream().anyMatch(values -> values.length != 1)) throw new InvalidCatalogException("parts");
        var partFields = new HashSet<String>();
        try {
            for (var part : request.getParts()) {
                if (part.getSubmittedFileName() == null) {
                    if (!fields.contains(part.getName()) || !partFields.add(part.getName())) throw new InvalidCatalogException("parts");
                } else if (!"file".equals(part.getName())) throw new InvalidCatalogException("parts");
            }
        } catch (IOException | ServletException failure) {
            throw new MultipartException("Invalid multipart request", failure);
        }
        if (!partFields.equals(fields)) throw new InvalidCatalogException("parts");
        MultipartFile file = files.get("file").getFirst();
        if (file.getOriginalFilename() == null || file.getOriginalFilename().isEmpty()) throw new InvalidCatalogException("file");
        return file;
    }
}
