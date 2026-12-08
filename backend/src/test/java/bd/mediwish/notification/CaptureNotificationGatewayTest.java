package bd.mediwish.notification;

import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;
import tools.jackson.databind.json.JsonMapper;

import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.List;
import java.util.Map;
import java.util.stream.Stream;

import static org.assertj.core.api.Assertions.assertThat;

/** Ticket 26 U-N13: the capture provider writes one complete JSON file per send. */
class CaptureNotificationGatewayTest {
    private static final JsonMapper JSON = JsonMapper.builder().build();
    private static final String KEY = "0123456789ABCDEFGHJK";
    private static final String UUID_SHAPE = "[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}";

    @TempDir
    Path directory;

    // U-N13
    @Test
    void eachSmsSendWritesOneCompleteFileAndAResendWritesAnother() throws IOException {
        var gateway = new CaptureNotificationGateway(directory);
        var sms = new OutgoingSms("01700000000", "Medi Wish: synthetic text", KEY);

        assertThat(gateway.send(sms)).isInstanceOf(SendResult.Accepted.class);
        assertThat(gateway.send(sms)).isInstanceOf(SendResult.Accepted.class);

        List<Path> files = files();
        assertThat(files).hasSize(2).allSatisfy(file ->
                assertThat(file.getFileName().toString()).matches("SMS-" + KEY + "-" + UUID_SHAPE + "\\.json"));
        for (Path file : files) {
            Map<String, Object> content = read(file);
            assertThat(content).containsOnlyKeys("channel", "dedupeKey", "recipient", "text")
                    .containsEntry("channel", "SMS").containsEntry("dedupeKey", KEY)
                    .containsEntry("recipient", "01700000000").containsEntry("text", "Medi Wish: synthetic text");
        }
    }

    @Test
    void anEmailFileAlsoCarriesTheSubject() throws IOException {
        var gateway = new CaptureNotificationGateway(directory);
        var email = new OutgoingEmail("buyer@example.test", "Your order", "Line one\nLine two", KEY);

        assertThat(gateway.send(email)).isInstanceOf(SendResult.Accepted.class);

        Path file = files().getFirst();
        assertThat(file.getFileName().toString()).matches("EMAIL-" + KEY + "-" + UUID_SHAPE + "\\.json");
        assertThat(read(file)).containsOnlyKeys("channel", "dedupeKey", "recipient", "subject", "text")
                .containsEntry("channel", "EMAIL").containsEntry("recipient", "buyer@example.test")
                .containsEntry("subject", "Your order").containsEntry("text", "Line one\nLine two");
    }

    @Test
    void anUnwritableDirectoryAnswersUnavailableAndLeavesNoFile() throws IOException {
        Path regularFile = Files.createFile(directory.resolve("not-a-directory"));
        var gateway = new CaptureNotificationGateway(regularFile);

        assertThat(gateway.send(new OutgoingSms("01700000000", "text", KEY))).isInstanceOf(SendResult.Unavailable.class);
        assertThat(gateway.send(new OutgoingEmail("a@example.test", "s", "b", KEY)))
                .isInstanceOf(SendResult.Unavailable.class);
        try (Stream<Path> all = Files.list(directory)) {
            assertThat(all).containsExactly(regularFile);
        }
    }

    @Test
    void textFormsLeaveOutEveryPersonalValue() {
        assertThat(new CaptureNotificationGateway(directory).toString()).isEqualTo("CaptureNotificationGateway[]");
        assertThat(new OutgoingSms("01700000000", "secret text", KEY).toString())
                .doesNotContain("01700000000", "secret text").contains(KEY);
        assertThat(new OutgoingEmail("a@example.test", "subject", "body", KEY).toString())
                .doesNotContain("a@example.test", "subject", "body").contains(KEY);
    }

    private List<Path> files() throws IOException {
        try (Stream<Path> all = Files.list(directory)) {
            List<Path> files = all.sorted().toList();
            assertThat(files).as("no temporary file is left").noneMatch(f -> f.toString().endsWith(".tmp"));
            return files;
        }
    }

    @SuppressWarnings("unchecked")
    private static Map<String, Object> read(Path file) throws IOException {
        return JSON.readValue(Files.readString(file), Map.class);
    }
}
