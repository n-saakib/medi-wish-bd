package bd.mediwish.catalog;

import bd.mediwish.auth.CurrentUserAuthentication.CurrentUser;
import bd.mediwish.user.UserProfile;
import bd.mediwish.user.UserRole;
import bd.mediwish.web.WebTestFixtures;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.Arguments;
import org.junit.jupiter.params.provider.MethodSource;
import org.springframework.dao.DataAccessResourceFailureException;
import org.springframework.security.authentication.UsernamePasswordAuthenticationToken;
import org.springframework.security.core.context.SecurityContextHolder;
import org.springframework.test.web.servlet.MockMvc;

import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.List;
import java.util.Set;
import java.util.UUID;
import java.util.stream.Stream;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.hamcrest.Matchers.matchesPattern;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyBoolean;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.mockito.Mockito.when;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.content;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.header;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

class CatalogExportControllerTest {
    private static final UUID CATEGORY_ID = UUID.fromString("0b8e3f52-9c1a-4d67-a2e4-7f3b5c9d1e20");
    private static final byte[] FILE = "﻿id,kind\r\nx,MEDICINE\r\n".getBytes(StandardCharsets.UTF_8);
    private final CatalogExportService exports = mock(CatalogExportService.class);
    private final MockMvc mvc = WebTestFixtures.catalogMvc(new CatalogExportController(exports));
    @TempDir Path temp;

    @AfterEach
    void clearPrincipal() { SecurityContextHolder.clearContext(); }

    @Test
    void aCsvExportStreamsTheFileWithDownloadHeadersAndDeletesIt() throws Exception {
        signIn(UserRole.MODERATOR);
        Path file = file("csv");
        when(exports.export(CatalogExportFormat.CSV, null, null, null, false)).thenReturn(export(file, "csv"));

        mvc.perform(get("/api/staff/products/export").param("format", "csv"))
                .andExpect(status().isOk())
                .andExpect(header().string("Content-Type", matchesPattern("text/csv; ?charset=UTF-8")))
                .andExpect(header().string("Content-Disposition", "attachment; filename=\"medi-wish-catalog-20200115.csv\""))
                .andExpect(header().string("Content-Length", String.valueOf(FILE.length)))
                .andExpect(header().string("X-Content-Type-Options", "nosniff"))
                .andExpect(header().string("Cache-Control", "no-store"))
                .andExpect(header().exists("X-Request-ID"))
                .andExpect(content().bytes(FILE));

        assertThat(file).doesNotExist();
    }

    @Test
    void anXlsxExportUsesTheSpreadsheetTypeAndExtension() throws Exception {
        signIn(UserRole.ADMIN);
        Path file = file("xlsx");
        when(exports.export(CatalogExportFormat.XLSX, null, null, null, false)).thenReturn(export(file, "xlsx"));

        mvc.perform(get("/api/staff/products/export").param("format", "xlsx"))
                .andExpect(status().isOk())
                .andExpect(header().string("Content-Type",
                        "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"))
                .andExpect(header().string("Content-Disposition", "attachment; filename=\"medi-wish-catalog-20200115.xlsx\""));

        assertThat(file).doesNotExist();
    }

    private static List<String> invalidQueries() {
        return List.of("", "format=pdf", "format=csv&q=" + "x".repeat(101), "format=csv&categoryId=x",
                "format=csv&status=SOLD", "format=csv&reviewRequired=yes");
    }

    @ParameterizedTest
    @MethodSource("invalidQueries")
    void invalidParametersAreRejectedBeforeTheServiceRuns(String query) throws Exception {
        signIn(UserRole.ADMIN);

        mvc.perform(get("/api/staff/products/export?" + query))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.code").value("INVALID_REQUEST"))
                .andExpect(header().doesNotExist("Content-Disposition"));
        verifyNoInteractions(exports);
    }

    @Test
    void theListFiltersArePassedThrough() throws Exception {
        signIn(UserRole.ADMIN);
        when(exports.export(any(), any(), any(), any(), anyBoolean())).thenReturn(export(file("csv"), "csv"));

        mvc.perform(get("/api/staff/products/export").param("format", "csv").param("q", "na pa")
                        .param("categoryId", CATEGORY_ID.toString()).param("status", "NEEDS_PRICE")
                        .param("reviewRequired", "true").param("page", "3").param("size", "50"))
                .andExpect(status().isOk());

        verify(exports).export(CatalogExportFormat.CSV, "na pa", CATEGORY_ID, ProductStatus.NEEDS_PRICE, true);
    }

    private static Stream<Arguments> deniedRequests() {
        return Stream.of(UserRole.CUSTOMER, UserRole.DELIVERY_PERSON).flatMap(role ->
                Stream.of("format=csv", "format=pdf", "").map(query -> Arguments.of(role, query)));
    }

    /** U-H5: a non-staff role is denied before the format is validated or the service runs. */
    @ParameterizedTest
    @MethodSource("deniedRequests")
    void aNonStaffRoleIsDeniedBeforeValidationOrTheService(UserRole role, String query) throws Exception {
        signIn(role);

        mvc.perform(get("/api/staff/products/export?" + query))
                .andExpect(status().isForbidden())
                .andExpect(jsonPath("$.code").value("ACCESS_DENIED"))
                .andExpect(header().doesNotExist("Content-Disposition"));
        verifyNoInteractions(exports);
    }

    @Test
    void aFailureAfterTheFileIsWrittenStillDeletesIt() throws Exception {
        signIn(UserRole.ADMIN);
        Path file = file("csv");
        var export = mock(CatalogExportService.CatalogExport.class);
        when(export.file()).thenReturn(file);
        var failure = new IllegalStateException("synthetic");
        when(export.fileName()).thenThrow(failure);
        when(exports.export(CatalogExportFormat.CSV, null, null, null, false)).thenReturn(export);

        // Standalone MockMvc has no fallback handler, so the unmapped failure surfaces as the servlet exception.
        assertThatThrownBy(() -> mvc.perform(get("/api/staff/products/export").param("format", "csv")))
                .rootCause().isSameAs(failure);

        assertThat(file).doesNotExist();
    }

    @Test
    void aDatabaseFailureIsTheBoundedInternalErrorWithoutAFile() throws Exception {
        signIn(UserRole.ADMIN);
        when(exports.export(CatalogExportFormat.CSV, null, null, null, false))
                .thenThrow(new DataAccessResourceFailureException("PRIVATE_DETAIL"));

        var body = mvc.perform(get("/api/staff/products/export").param("format", "csv"))
                .andExpect(status().isInternalServerError())
                .andExpect(jsonPath("$.code").value("INTERNAL_ERROR"))
                .andExpect(header().doesNotExist("Content-Disposition"))
                .andReturn().getResponse().getContentAsString();
        assertThat(body).doesNotContain("PRIVATE_DETAIL");
    }

    /** U-D10: the controller sends the service's name as it is; it never reads a date itself. */
    private static CatalogExportService.CatalogExport export(Path file, String extension) {
        return new CatalogExportService.CatalogExport(file, "medi-wish-catalog-20200115." + extension);
    }

    private Path file(String extension) throws IOException {
        return Files.write(temp.resolve("medi-wish-catalog-test." + extension), FILE);
    }

    private static void signIn(UserRole role) {
        var user = new CurrentUser(UUID.randomUUID(), UUID.randomUUID(),
                new UserProfile("catalog.staff", "01700000000", null, role), Set.of(role),
                Set.of("ROLE_" + role.name()));
        SecurityContextHolder.getContext().setAuthentication(new UsernamePasswordAuthenticationToken(user, null, List.of()));
    }
}
