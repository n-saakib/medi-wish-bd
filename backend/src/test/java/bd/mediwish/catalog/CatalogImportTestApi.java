package bd.mediwish.catalog;

import bd.mediwish.testsupport.TestApplication;

import java.io.ByteArrayOutputStream;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.nio.charset.StandardCharsets;
import java.time.Duration;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;

import static bd.mediwish.testsupport.ApiAssertions.json;
import static org.assertj.core.api.Assertions.assertThat;

/** Real multipart HTTP companion for the catalog import routes, plus synthetic template rows as CSV or XLSX. */
final class CatalogImportTestApi implements AutoCloseable {
    static final String PREVIEW = "/api/staff/catalog-imports/preview";
    static final String APPLY = "/api/staff/catalog-imports";
    final CatalogTestApi catalog;
    private final HttpClient client = HttpClient.newBuilder().connectTimeout(Duration.ofSeconds(2)).build();

    private Duration requestTimeout = Duration.ofSeconds(120);

    private CatalogImportTestApi(CatalogTestApi catalog) { this.catalog = catalog; }

    /** Shortens how long one import request may take, so a hung call fails fast instead of after two minutes. */
    CatalogImportTestApi requestTimeout(Duration timeout) {
        requestTimeout = timeout;
        return this;
    }

    static CatalogImportTestApi start(Class<?>... testConfigurations) throws Exception {
        return start(3, testConfigurations);
    }

    static CatalogImportTestApi start(int socketTimeoutSeconds, Class<?>... testConfigurations) throws Exception {
        return new CatalogImportTestApi(CatalogTestApi.start(socketTimeoutSeconds, testConfigurations));
    }

    HttpResponse<String> preview(CatalogTestApi.Actor actor, String name, byte[] bytes) throws Exception {
        return send(request(actor, PREVIEW, null, name, bytes));
    }

    HttpResponse<String> apply(CatalogTestApi.Actor actor, UUID id, String name, byte[] bytes) throws Exception {
        return send(request(actor, APPLY, id, name, bytes));
    }

    /** A successful (200) report as a map. */
    static Map<String, Object> report(HttpResponse<String> response) {
        assertThat(response.statusCode()).as("import response %s", response.body()).isEqualTo(200);
        return json(response);
    }

    HttpRequest request(CatalogTestApi.Actor actor, String path, UUID id, String name, byte[] bytes) {
        String boundary = "import-" + UUID.randomUUID();
        var body = new ByteArrayOutputStream();
        if (id != null) {
            write(body, "--" + boundary + "\r\nContent-Disposition: form-data; name=\"id\"\r\n\r\n" + id + "\r\n");
        }
        write(body, "--" + boundary + "\r\nContent-Disposition: form-data; name=\"file\"; filename=\"" + name
                + "\"\r\nContent-Type: application/octet-stream\r\n\r\n");
        body.writeBytes(bytes);
        write(body, "\r\n--" + boundary + "--\r\n");
        var request = HttpRequest.newBuilder(catalog.application().uri(path)).timeout(requestTimeout)
                .header("Content-Type", "multipart/form-data; boundary=" + boundary)
                .POST(HttpRequest.BodyPublishers.ofByteArray(body.toByteArray()));
        if (actor != null) request.header("Authorization", "Bearer " + actor.token());
        return request.build();
    }

    HttpResponse<String> send(HttpRequest request) throws Exception {
        var response = client.send(request, HttpResponse.BodyHandlers.ofString());
        assertThat(response.headers().allValues("Cache-Control")).containsExactly("no-store");
        assertThat(response.headers().allValues("X-Request-ID")).singleElement().asString()
                .matches(TestApplication.UUID_PATTERN);
        return response;
    }

    /** Table row counts that an import may change. */
    List<Long> counts() throws Exception {
        var counts = new ArrayList<Long>();
        for (String table : List.of("products", "product_changes", "catalog_imports")) {
            counts.add(catalog.database().single("SELECT count(*) FROM " + table, Long.class));
        }
        return counts;
    }

    /** A create row; every unnamed column is blank. */
    static Map<String, String> createRow(String kind, String name, String category) {
        var row = new LinkedHashMap<String, String>();
        row.put("kind", kind);
        row.put("name", name);
        if (kind.equals("MEDICINE")) {
            row.put("genericName", "Synthetic generic");
            row.put("dosageForm", "Tablet 500 mg");
            row.put("saleUnit", "Strip of 10 tablets");
        } else {
            row.put("saleUnit", "1 piece");
        }
        row.put("category", category);
        row.put("requireValidation", "false");
        return row;
    }

    /** An update row reproducing a staff Product view exactly, then the given changes. */
    static Map<String, String> updateRow(Map<String, Object> product, Map<String, String> changes) {
        var row = new LinkedHashMap<String, String>();
        row.put("id", (String) product.get("id"));
        row.put("version", String.valueOf(product.get("version")));
        for (String column : List.of("kind", "name", "brandName", "genericName", "dosageForm", "manufacturer",
                "saleUnit", "description", "requireValidation", "active", "sellingPrice", "mrp")) {
            Object value = product.get(column);
            if (value != null) row.put(column, String.valueOf(value));
        }
        row.put("category", (String) product.get("categoryName"));
        row.putAll(changes);
        return row;
    }

    /** The template header plus each row, every filled cell quoted. */
    static byte[] csv(List<Map<String, String>> rows) {
        var lines = new ArrayList<String>();
        lines.add(ImportFixtures.headerLine());
        for (var row : rows) {
            var cells = new ArrayList<String>();
            for (String column : ImportFixtures.HEADER) {
                String value = row.get(column);
                cells.add(value == null || value.isEmpty() ? "" : "\"" + value.replace("\"", "\"\"") + "\"");
            }
            lines.add(String.join(",", cells));
        }
        return ImportFixtures.csv(lines.toArray(String[]::new));
    }

    /** The same rows as a first-sheet XLSX with text cells; blank cells are absent. */
    static byte[] xlsx(List<Map<String, String>> rows) { return workbook(rows).bytes(); }

    static ImportFixtures.Workbook workbook(List<? extends Map<String, ?>> rows) { return ImportFixtures.workbook(sheet(rows)); }

    static List<List<Object>> sheet(List<? extends Map<String, ?>> rows) {
        var sheet = new ArrayList<List<Object>>();
        sheet.add(new ArrayList<>(ImportFixtures.HEADER));
        for (var row : rows) {
            var cells = new ArrayList<Object>();
            for (String column : ImportFixtures.HEADER) cells.add(row.get(column));
            sheet.add(cells);
        }
        return sheet;
    }

    private static void write(ByteArrayOutputStream out, String text) { out.writeBytes(text.getBytes(StandardCharsets.UTF_8)); }

    @Override
    public void close() throws Exception {
        try { client.close(); } finally { catalog.close(); }
    }
}
