package bd.mediwish.catalog;

import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.NullSource;
import org.junit.jupiter.params.provider.ValueSource;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

class CatalogExportFormatTest {

    @Test
    void exactLowerCaseNamesSelectTheFormatExtensionAndContentType() {
        assertThat(CatalogExportFormat.parse("csv")).isEqualTo(CatalogExportFormat.CSV);
        assertThat(CatalogExportFormat.parse("xlsx")).isEqualTo(CatalogExportFormat.XLSX);
        assertThat(CatalogExportFormat.CSV.extension()).isEqualTo("csv");
        assertThat(CatalogExportFormat.CSV.contentType()).isEqualTo("text/csv; charset=UTF-8");
        assertThat(CatalogExportFormat.XLSX.extension()).isEqualTo("xlsx");
        assertThat(CatalogExportFormat.XLSX.contentType())
                .isEqualTo("application/vnd.openxmlformats-officedocument.spreadsheetml.sheet");
    }

    @ParameterizedTest
    @NullSource
    @ValueSource(strings = {"", "CSV", "pdf", "csv "})
    void anythingElseIsAnInvalidRequest(String raw) {
        assertThatThrownBy(() -> CatalogExportFormat.parse(raw)).isInstanceOf(InvalidCatalogException.class);
    }
}
