package bd.mediwish.catalog;

/** The two catalog export file formats; the request value must match a lower-case name exactly. */
enum CatalogExportFormat {
    CSV("csv", "text/csv; charset=UTF-8"),
    XLSX("xlsx", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet");

    private final String extension;
    private final String contentType;

    CatalogExportFormat(String extension, String contentType) {
        this.extension = extension;
        this.contentType = contentType;
    }

    String extension() { return extension; }

    String contentType() { return contentType; }

    static CatalogExportFormat parse(String raw) {
        if ("csv".equals(raw)) return CSV;
        if ("xlsx".equals(raw)) return XLSX;
        throw new InvalidCatalogException("format");
    }
}
