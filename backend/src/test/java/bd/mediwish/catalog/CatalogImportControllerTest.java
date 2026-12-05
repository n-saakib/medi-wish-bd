package bd.mediwish.catalog;

import bd.mediwish.auth.CurrentUserAuthentication.CurrentUser;
import bd.mediwish.user.UserProfile;
import bd.mediwish.user.UserRole;
import bd.mediwish.web.WebTestFixtures;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.Test;
import org.springframework.mock.web.MockMultipartFile;
import org.springframework.mock.web.MockPart;
import org.springframework.security.authentication.UsernamePasswordAuthenticationToken;
import org.springframework.security.core.context.SecurityContextHolder;
import org.springframework.test.json.JsonCompareMode;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.request.MockMultipartHttpServletRequestBuilder;

import java.nio.charset.StandardCharsets;
import java.util.List;
import java.util.Set;
import java.util.UUID;

import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.*;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.multipart;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.*;

class CatalogImportControllerTest {
    private static final UUID ID = UUID.fromString("3f2b8c1d-5e6a-4b7c-9d8e-0f1a2b3c4d5e");
    private static final String PREVIEW = "/api/staff/catalog-imports/preview", APPLY = "/api/staff/catalog-imports";
    private static final byte[] BYTES = "synthetic".getBytes(StandardCharsets.UTF_8);
    private final CatalogImportService service = mock(CatalogImportService.class);
    private final MockMvc mvc = WebTestFixtures.catalogMvc(new CatalogImportController(service));

    @AfterEach void clear() { SecurityContextHolder.clearContext(); }

    @Test void previewAndApplyReturnTheReportWithExactFieldNames() throws Exception {
        var actor = signIn(UserRole.MODERATOR);
        var report = new CatalogImportReport(false, 3, 1, 1, 0, 1, 2, 1,
                List.of(new CatalogImportReport.Problem(3, "saleUnit", "REQUIRED", "Synthetic 50"),
                        new CatalogImportReport.Problem(4, null, "REQUIRED", null)));
        when(service.preview(any(byte[].class), eq("products.csv"), eq(actor))).thenReturn(report);
        mvc.perform(multipart(PREVIEW).file(file("products.csv"))).andExpect(status().isOk()).andExpect(content().json("""
                {"applied":false,"rows":3,"created":1,"updated":1,"unchanged":0,"priceCellsIgnored":1,"derivedCellsIgnored":2,
                 "problemRows":1,
                 "problems":[{"row":3,"column":"saleUnit","code":"REQUIRED","product":"Synthetic 50"},
                             {"row":4,"column":null,"code":"REQUIRED","product":null}]}
                """, JsonCompareMode.STRICT));
        verify(service).preview(BYTES, "products.csv", actor);

        when(service.apply(eq(ID), any(byte[].class), eq("products.xlsx"), eq(actor)))
                .thenReturn(new CatalogImportReport(true, 2, 1, 1, 0, 0, 0, 0, List.of()));
        mvc.perform(multipart(APPLY).file(file("products.xlsx")).part(part("id", ID.toString())))
                .andExpect(status().isOk()).andExpect(content().json("""
                {"applied":true,"rows":2,"created":1,"updated":1,"unchanged":0,"priceCellsIgnored":0,"derivedCellsIgnored":0,"problemRows":0,
                 "problems":[]}
                """, JsonCompareMode.STRICT));
        verify(service).apply(ID, BYTES, "products.xlsx", actor);
    }

    @Test void malformedPartsAreInvalidRequestsWithoutServiceCall() throws Exception {
        signIn(UserRole.ADMIN);
        MockMultipartHttpServletRequestBuilder[] requests = {
                multipart(PREVIEW),
                multipart(PREVIEW).part(part("note", "x")),
                multipart(PREVIEW).file(file("a.csv")).file(file("b.csv")),
                multipart(PREVIEW).file(file("a.csv")).part(part("id", ID.toString())),
                multipart(PREVIEW).file(file("a.csv")).file(new MockMultipartFile("other", "b.csv", "text/csv", BYTES)),
                multipart(PREVIEW).file(file("")),
                multipart(PREVIEW + "?note=x").file(file("a.csv")),
                multipart(APPLY).file(file("a.csv")),
                multipart(APPLY).part(part("id", ID.toString())),
                multipart(APPLY + "?id=" + ID).file(file("a.csv")),
                multipart(APPLY + "?id=" + UUID.randomUUID()).file(file("a.csv")).part(part("id", ID.toString())),
                multipart(APPLY).file(file("a.csv")).file(new MockMultipartFile("id", "x", "text/plain", BYTES))
                        .part(part("id", ID.toString())),
                multipart(APPLY).file(file("a.csv")).part(part("id", "not-a-uuid")),
                multipart(APPLY).file(file("a.csv")).part(part("id", ID.toString())).part(part("id", ID.toString())),
                multipart(APPLY).file(file("a.csv")).part(part("id", ID.toString())).part(part("altText", "x")),
                multipart(APPLY).file(file("a.csv")).file(file("b.csv")).part(part("id", ID.toString())),
                multipart(APPLY).file(file("")).part(part("id", ID.toString()))};
        for (var request : requests)
            mvc.perform(request).andExpect(status().isBadRequest()).andExpect(jsonPath("$.code").value("INVALID_REQUEST"));
        verifyNoInteractions(service);
    }

    @Test void jsonInsteadOfMultipartIs415() throws Exception {
        signIn(UserRole.ADMIN);
        for (String path : new String[]{PREVIEW, APPLY})
            mvc.perform(post(path).contentType("application/json").content("{}"))
                    .andExpect(status().isUnsupportedMediaType()).andExpect(jsonPath("$.code").value("INVALID_REQUEST"));
        verifyNoInteractions(service);
    }

    @Test void nonStaffIsRefusedBeforeTheFileIsRead() throws Exception {
        for (UserRole role : new UserRole[]{null, UserRole.CUSTOMER, UserRole.DELIVERY_PERSON}) {
            if (role != null) signIn(role);
            mvc.perform(multipart(PREVIEW).file(file("a.csv"))).andExpect(status().isForbidden())
                    .andExpect(jsonPath("$.code").value("ACCESS_DENIED"));
            // Malformed parts are not inspected either: authorization comes first.
            mvc.perform(multipart(APPLY).part(part("id", "not-a-uuid"))).andExpect(status().isForbidden())
                    .andExpect(jsonPath("$.code").value("ACCESS_DENIED"));
            SecurityContextHolder.clearContext();
        }
        verifyNoInteractions(service);
    }

    private static MockMultipartFile file(String name) { return new MockMultipartFile("file", name, "text/csv", BYTES); }
    private static MockPart part(String name, String value) { return new MockPart(name, value.getBytes(StandardCharsets.UTF_8)); }
    private static CurrentUser signIn(UserRole role) {
        var actor = new CurrentUser(UUID.randomUUID(), UUID.randomUUID(), new UserProfile("synthetic", "01700000000", null, role),
                Set.of(role), Set.of("ROLE_" + role));
        SecurityContextHolder.getContext().setAuthentication(new UsernamePasswordAuthenticationToken(actor, null, List.of()));
        return actor;
    }
}
