package bd.mediwish.catalog;

import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.UncheckedIOException;
import java.math.BigDecimal;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.zip.ZipEntry;
import java.util.zip.ZipOutputStream;

/** Import files built in code: CSV text and minimal, synthetic XLSX packages with optional hazards. */
final class ImportFixtures {
    static final List<String> HEADER = CatalogImportRules.COLUMNS;
    static final String MAIN_TYPE = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml";
    static final String MACRO_TYPE = "application/vnd.ms-excel.sheet.macroEnabled.main+xml";
    /** An XLSX error cell. */
    static final Object ERROR = new Object();

    /** An XLSX formula cell with a cached value that must never be read. */
    record Formula(String formula, String cached, String type) {}

    /** An XLSX number cell whose stored value is written exactly as given (for example {@code 1E999999999}). */
    record RawNumber(String value) {}

    private ImportFixtures() {}

    static Formula formula(String formula, String cached) { return new Formula(formula, cached, null); }

    static byte[] csv(String... lines) {
        return (String.join("\r\n", lines) + "\r\n").getBytes(StandardCharsets.UTF_8);
    }

    static String headerLine() { return String.join(",", HEADER); }

    static byte[] xlsx(List<List<Object>> rows) { return workbook(rows).bytes(); }

    static Workbook workbook(List<List<Object>> rows) { return new Workbook(rows); }

    static final class Workbook {
        private final List<List<Object>> rows;
        private boolean inlineStrings;
        private List<List<Object>> secondSheet;
        private String mainType = MAIN_TYPE;
        private String extraContentType = "";
        private String sheetPrefix = "";
        private final StringBuilder columns = new StringBuilder();
        private boolean hiddenRows;
        private final Map<String, byte[]> extra = new LinkedHashMap<>();
        private String duplicate;
        private String rawSheet;

        private Workbook(List<List<Object>> rows) { this.rows = rows; }

        Workbook inlineStrings() { inlineStrings = true; return this; }
        Workbook secondSheet(List<List<Object>> rows) { secondSheet = rows; return this; }
        Workbook macroEnabled() { return mainType(MACRO_TYPE); }
        Workbook mainType(String type) { mainType = type; return this; }
        Workbook binarySheet() {
            extraContentType = "<Default Extension=\"bin\" ContentType=\"application/vnd.ms-excel.sheet.binary.macroEnabled.main\"/>";
            return this;
        }
        Workbook vbaProject() { extra.put("xl/vbaProject.bin", new byte[] {1, 2, 3}); return this; }
        /** Hides this zero-based column; call it once per column to hide several. */
        Workbook hiddenColumn(int column) {
            columns.append("<col min=\"").append(column + 1).append("\" max=\"").append(column + 1)
                    .append("\" hidden=\"1\" width=\"0\"/>");
            return this;
        }
        Workbook hiddenRows() { hiddenRows = true; return this; }
        /** Writes this entry name a second time in place of a padding entry of the same length. */
        Workbook duplicateEntry(String name) { duplicate = name; return this; }
        Workbook entries(int count) {
            for (int i = 0; i < count; i++) extra.put("xl/media/pad" + i + ".bin", new byte[] {0});
            return this;
        }
        Workbook inflating(String name, int bytes) { extra.put(name, new byte[bytes]); return this; }
        Workbook doctypeEntity() {
            sheetPrefix = "<!DOCTYPE worksheet [<!ENTITY boom \"boom\">]>";
            rawSheet = "&boom;";
            return this;
        }

        byte[] bytes() {
            var strings = new ArrayList<String>();
            var sheet1 = sheet(rows, strings);
            var sheet2 = secondSheet == null ? null : sheet(secondSheet, strings);
            var entries = new LinkedHashMap<String, byte[]>();
            entries.put("[Content_Types].xml", utf8("<?xml version=\"1.0\" encoding=\"UTF-8\" standalone=\"yes\"?>"
                    + "<Types xmlns=\"http://schemas.openxmlformats.org/package/2006/content-types\">"
                    + "<Default Extension=\"rels\" ContentType=\"application/vnd.openxmlformats-package.relationships+xml\"/>"
                    + "<Default Extension=\"xml\" ContentType=\"application/xml\"/>" + extraContentType
                    + "<Override PartName=\"/xl/workbook.xml\" ContentType=\"" + mainType + "\"/>"
                    + "<Override PartName=\"/xl/worksheets/sheet1.xml\" ContentType=\"application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml\"/>"
                    + (sheet2 == null ? "" : "<Override PartName=\"/xl/worksheets/sheet2.xml\" ContentType=\"application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml\"/>")
                    + "<Override PartName=\"/xl/sharedStrings.xml\" ContentType=\"application/vnd.openxmlformats-officedocument.spreadsheetml.sharedStrings+xml\"/>"
                    + "</Types>"));
            entries.put("_rels/.rels", utf8("<?xml version=\"1.0\" encoding=\"UTF-8\"?>"
                    + "<Relationships xmlns=\"http://schemas.openxmlformats.org/package/2006/relationships\">"
                    + "<Relationship Id=\"rId1\" Type=\"http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument\" Target=\"xl/workbook.xml\"/>"
                    + "</Relationships>"));
            entries.put("xl/workbook.xml", utf8("<?xml version=\"1.0\" encoding=\"UTF-8\"?>"
                    + "<workbook xmlns=\"http://schemas.openxmlformats.org/spreadsheetml/2006/main\" "
                    + "xmlns:r=\"http://schemas.openxmlformats.org/officeDocument/2006/relationships\"><sheets>"
                    + "<sheet name=\"Products\" sheetId=\"1\" r:id=\"rId1\"/>"
                    + (sheet2 == null ? "" : "<sheet name=\"Other\" sheetId=\"2\" r:id=\"rId2\"/>")
                    + "</sheets></workbook>"));
            entries.put("xl/_rels/workbook.xml.rels", utf8("<?xml version=\"1.0\" encoding=\"UTF-8\"?>"
                    + "<Relationships xmlns=\"http://schemas.openxmlformats.org/package/2006/relationships\">"
                    + "<Relationship Id=\"rId1\" Type=\"http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet\" Target=\"worksheets/sheet1.xml\"/>"
                    + (sheet2 == null ? "" : "<Relationship Id=\"rId2\" Type=\"http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet\" Target=\"worksheets/sheet2.xml\"/>")
                    + "<Relationship Id=\"rId3\" Type=\"http://schemas.openxmlformats.org/officeDocument/2006/relationships/sharedStrings\" Target=\"sharedStrings.xml\"/>"
                    + "</Relationships>"));
            entries.put("xl/worksheets/sheet1.xml", utf8(sheet1));
            if (sheet2 != null) entries.put("xl/worksheets/sheet2.xml", utf8(sheet2));
            var shared = new StringBuilder("<?xml version=\"1.0\" encoding=\"UTF-8\"?>"
                    + "<sst xmlns=\"http://schemas.openxmlformats.org/spreadsheetml/2006/main\" count=\"" + strings.size()
                    + "\" uniqueCount=\"" + strings.size() + "\">");
            for (String text : strings) shared.append("<si><t xml:space=\"preserve\">").append(escape(text)).append("</t></si>");
            entries.put("xl/sharedStrings.xml", utf8(shared.append("</sst>").toString()));
            entries.putAll(extra);
            String padding = null;
            if (duplicate != null) {
                padding = "#".repeat(duplicate.length());
                entries.put(padding, new byte[] {0});
            }
            var out = new ByteArrayOutputStream();
            try (var zip = new ZipOutputStream(out)) {
                for (var entry : entries.entrySet()) {
                    zip.putNextEntry(new ZipEntry(entry.getKey()));
                    zip.write(entry.getValue());
                    zip.closeEntry();
                }
            } catch (IOException e) {
                throw new UncheckedIOException(e);
            }
            byte[] bytes = out.toByteArray();
            if (padding != null) replaceAll(bytes, utf8(padding), utf8(duplicate));
            return bytes;
        }

        private String sheet(List<List<Object>> sheetRows, List<String> strings) {
            var xml = new StringBuilder("<?xml version=\"1.0\" encoding=\"UTF-8\"?>").append(sheetPrefix)
                    .append("<worksheet xmlns=\"http://schemas.openxmlformats.org/spreadsheetml/2006/main\">")
                    .append(columns.isEmpty() ? "" : "<cols>" + columns + "</cols>").append("<sheetData>");
            for (int r = 0; r < sheetRows.size(); r++) {
                int number = r + 1;
                xml.append("<row r=\"").append(number).append('"').append(hiddenRows && r > 0 ? " hidden=\"1\"" : "").append('>');
                var row = sheetRows.get(r);
                for (int c = 0; c < row.size(); c++) {
                    Object value = row.get(c);
                    if (value == null) continue;
                    String ref = column(c) + number;
                    if (value == ERROR) {
                        xml.append("<c r=\"").append(ref).append("\" t=\"e\"><v>#N/A</v></c>");
                    } else if (value instanceof Formula formula) {
                        String type = formula.type() != null ? formula.type()
                                : formula.cached() != null && !isNumber(formula.cached()) ? "str" : null;
                        xml.append("<c r=\"").append(ref).append('"').append(type == null ? "" : " t=\"" + type + "\"")
                                .append("><f>").append(escape(formula.formula())).append("</f>")
                                .append(formula.cached() == null ? "" : "<v>" + escape(formula.cached()) + "</v>").append("</c>");
                    } else if (value instanceof RawNumber raw) {
                        xml.append("<c r=\"").append(ref).append("\"><v>").append(escape(raw.value())).append("</v></c>");
                    } else if (value instanceof Boolean flag) {
                        xml.append("<c r=\"").append(ref).append("\" t=\"b\"><v>").append(flag ? 1 : 0).append("</v></c>");
                    } else if (value instanceof Number number1) {
                        xml.append("<c r=\"").append(ref).append("\"><v>").append(new BigDecimal(number1.toString()).toPlainString()).append("</v></c>");
                    } else if (rawSheet != null) {
                        xml.append("<c r=\"").append(ref).append("\" t=\"inlineStr\"><is><t>").append(rawSheet).append("</t></is></c>");
                    } else if (inlineStrings) {
                        xml.append("<c r=\"").append(ref).append("\" t=\"inlineStr\"><is><t xml:space=\"preserve\">")
                                .append(escape(value.toString())).append("</t></is></c>");
                    } else {
                        strings.add(value.toString());
                        xml.append("<c r=\"").append(ref).append("\" t=\"s\"><v>").append(strings.size() - 1).append("</v></c>");
                    }
                }
                xml.append("</row>");
            }
            return xml.append("</sheetData></worksheet>").toString();
        }
    }

    static String column(int index) {
        var name = new StringBuilder();
        for (int i = index + 1; i > 0; i = (i - 1) / 26) name.insert(0, (char) ('A' + (i - 1) % 26));
        return name.toString();
    }

    private static boolean isNumber(String text) {
        try { new BigDecimal(text); return true; } catch (NumberFormatException e) { return false; }
    }

    private static String escape(String text) {
        return text.replace("&", "&amp;").replace("<", "&lt;").replace(">", "&gt;").replace("\"", "&quot;");
    }

    private static byte[] utf8(String text) { return text.getBytes(StandardCharsets.UTF_8); }

    private static void replaceAll(byte[] bytes, byte[] find, byte[] replace) {
        for (int i = 0; i + find.length <= bytes.length; i++) {
            boolean match = true;
            for (int j = 0; j < find.length && match; j++) match = bytes[i + j] == find[j];
            if (match) System.arraycopy(replace, 0, bytes, i, replace.length);
        }
    }
}
