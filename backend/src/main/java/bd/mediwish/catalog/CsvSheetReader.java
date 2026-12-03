package bd.mediwish.catalog;

import de.siegmar.fastcsv.reader.CsvReader;

import java.io.IOException;
import java.io.StringReader;
import java.nio.ByteBuffer;
import java.nio.charset.CharacterCodingException;
import java.nio.charset.CodingErrorAction;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.List;

/** Reads a UTF-8, comma-separated, RFC 4180 file into an {@link ImportSheet}; nothing in it is interpreted. */
final class CsvSheetReader {
    static final int MAX_FIELD_BUFFER = 64 * 1024;

    private CsvSheetReader() {}

    static ImportSheet read(byte[] bytes) {
        if (bytes == null || XlsxSheetReader.startsWithZip(bytes)) throw new InvalidImportFileException();
        String text = decode(bytes);
        if (text.startsWith("\uFEFF")) text = text.substring(1);
        var rows = new ArrayList<List<ImportSheet.Cell>>();
        var numbers = new ArrayList<Integer>();
        // The text is read through a Reader, not as a String: FastCSV applies maxBufferSize only to streamed input.
        try (var reader = CsvReader.builder().allowUnclosedQuote(false).maxBufferSize(MAX_FIELD_BUFFER)
                .skipEmptyLines(false).ofCsvRecord(new StringReader(text))) {
            int number = 0;
            for (var record : reader) {
                number++;
                // Every row has the header's field count (strict mode), so a one-empty-field record is a blank line.
                if (record.getFieldCount() == 0 || record.getFieldCount() == 1 && record.getField(0).isEmpty()) continue;
                if (rows.size() == CatalogImportRules.MAX_ROWS + 1) throw new ImportTooManyRowsException();
                rows.add(record.getFields().stream().map(ImportSheet.Cell::text).toList());
                numbers.add(number);
            }
        } catch (ImportTooManyRowsException tooMany) {
            throw tooMany;
        } catch (IOException | RuntimeException unreadable) {
            throw new InvalidImportFileException();
        }
        return new ImportSheet(rows, numbers);
    }

    private static String decode(byte[] bytes) {
        try {
            return StandardCharsets.UTF_8.newDecoder().onMalformedInput(CodingErrorAction.REPORT)
                    .onUnmappableCharacter(CodingErrorAction.REPORT).decode(ByteBuffer.wrap(bytes)).toString();
        } catch (CharacterCodingException invalid) {
            throw new InvalidImportFileException();
        }
    }
}
