package bd.mediwish.catalog;

import bd.mediwish.web.WebTestFixtures;
import org.junit.jupiter.api.Test;
import org.springframework.dao.EmptyResultDataAccessException;
import org.springframework.jdbc.CannotGetJdbcConnectionException;
import org.springframework.test.web.servlet.MockMvc;
import tools.jackson.databind.json.JsonMapper;

import java.sql.SQLException;
import java.time.LocalDate;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.times;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.header;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

class CatalogVersionControllerTest {
    private static final UUID GENERATION = UUID.fromString("7c0e6a52-3f0b-4d55-9a51-1b2f0c3d4e5f");
    private final CatalogVersion catalogVersion = mock(CatalogVersion.class);
    private final MockMvc mvc = WebTestFixtures.catalogMvc(new CatalogVersionController(catalogVersion));

    @Test
    void returnsExactlyTheGenerationTheDecimalVersionStringAndTheBusinessDate() throws Exception {
        when(catalogVersion.current()).thenReturn(new CatalogVersion.Current(GENERATION, Long.MAX_VALUE,
                LocalDate.of(2026, 12, 4)));

        var response = mvc.perform(get("/api/catalog/version").header("Authorization", "Bearer irrelevant"))
                .andExpect(status().isOk())
                .andExpect(header().string("Cache-Control", "no-store"))
                .andExpect(header().exists("X-Request-ID"))
                .andExpect(header().doesNotExist("Set-Cookie"))
                .andReturn().getResponse();

        var json = JsonMapper.builder().build();
        assertThat(json.readTree(response.getContentAsString())).isEqualTo(json.readTree("""
                {"generation":"7c0e6a52-3f0b-4d55-9a51-1b2f0c3d4e5f","version":"9223372036854775807",
                "businessDate":"2026-12-04"}
                """));
        assertThat(response.getContentType()).startsWith("application/json");
    }

    @Test
    void readsTheVersionOnEveryRequestAndIgnoresParameters() throws Exception {
        when(catalogVersion.current()).thenReturn(
                new CatalogVersion.Current(GENERATION, 0, LocalDate.of(2026, 12, 4)),
                new CatalogVersion.Current(GENERATION, 1, LocalDate.of(2026, 12, 5)));

        mvc.perform(get("/api/catalog/version")).andExpect(jsonPath("$.version").value("0"));
        mvc.perform(get("/api/catalog/version?cv=hostile%00&version=9"))
                .andExpect(jsonPath("$.version").value("1")).andExpect(jsonPath("$.businessDate").value("2026-12-05"));
        verify(catalogVersion, times(2)).current();
    }

    @Test
    void anUnavailableDatabaseOrAMissingVersionRowIsTheExistingInternalErrorEnvelope() throws Exception {
        when(catalogVersion.current())
                .thenThrow(new CannotGetJdbcConnectionException("synthetic", new SQLException("synthetic")))
                .thenThrow(new EmptyResultDataAccessException("synthetic", 1));

        for (int attempt = 0; attempt < 2; attempt++) {
            mvc.perform(get("/api/catalog/version")).andExpect(status().isInternalServerError())
                    .andExpect(jsonPath("$.code").value("INTERNAL_ERROR"))
                    .andExpect(jsonPath("$.requestId").exists())
                    .andExpect(jsonPath("$.generation").doesNotExist())
                    .andExpect(header().string("Cache-Control", "no-store"));
        }
    }
}
