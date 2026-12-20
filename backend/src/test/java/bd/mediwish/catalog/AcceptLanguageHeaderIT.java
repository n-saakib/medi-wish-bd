package bd.mediwish.catalog;

import org.junit.jupiter.api.AfterAll;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Tag;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.TestInstance;
import org.junit.jupiter.api.extension.ExtendWith;
import org.springframework.boot.test.system.CapturedOutput;
import org.springframework.boot.test.system.OutputCaptureExtension;

import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.net.InetSocketAddress;
import java.net.Socket;
import java.nio.charset.StandardCharsets;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.UUID;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

import static bd.mediwish.catalog.DiscountTestApi.TODAY;
import static org.assertj.core.api.Assertions.assertThat;

/**
 * Ticket 65 IT-65-04 (AC3, narrowed; security): the {@code Accept-Language} header is untrusted input. Malformed
 * values, an 8 KB value, header-injection attempts (sent over a raw socket because {@code java.net.http} refuses them)
 * and repeated headers never produce a {@code 5xx}; each is answered exactly like a request without the header or is
 * refused as {@code 400}/{@code 431} by the server. The header value never reaches a response header or the logs, and
 * the request is still logged ({@code HTTP response status=}). The application runs with
 * {@code app.i18n.default-locale=bn}.
 */
@Tag("integration")
@Tag("security")
@ExtendWith(OutputCaptureExtension.class)
@DisplayName("IT-65-04 Accept-Language is untrusted input (@cross-03-65, @cross-14-65)")
@TestInstance(TestInstance.Lifecycle.PER_CLASS)
class AcceptLanguageHeaderIT {
    /** A value no real header, path or message contains: it must never appear in a log line or a response. */
    private static final String MARKER = "zq9marker";
    private static final Pattern CODE = Pattern.compile("\"code\":\"([A-Z_]+)\"");
    private static final Pattern MESSAGE = Pattern.compile("\"message\":\"((?:[^\"\\\\]|\\\\.)*)\"");

    private DiscountTestApi api;

    /** What the raw socket read: status, header lines (lower-cased names) and the body text. */
    private record Raw(int status, List<String> headers, String body) {
        String code() {
            Matcher matcher = CODE.matcher(body);
            return matcher.find() ? matcher.group(1) : null;
        }

        String message() {
            Matcher matcher = MESSAGE.matcher(body);
            return matcher.find() ? matcher.group(1) : null;
        }
    }

    @BeforeAll
    void seed() throws Exception {
        api = DiscountTestApi.start();
        api.application().restart(Map.of("app.i18n.default-locale", "bn"));
        api.today(TODAY);
    }

    @AfterAll
    void close() throws Exception {
        if (api != null) api.close();
    }

    @Test
    @DisplayName("IT-65-04 odd, oversized, injected and repeated Accept-Language headers never cause a 5xx")
    void untrustedValuesAreAnsweredLikeNoHeaderOrRefused(CapturedOutput output) throws Exception {
        for (String path : List.of("/api/products/" + UUID.randomUUID(), "/api/staff/products")) {
            var baseline = send(path, List.of());
            assertThat(baseline.status()).as("baseline " + path).isIn(401, 404);
            assertThat(baseline.code()).isNotNull();
            assertThat(send(path, List.of("Accept-Language: en")).status()).as("control en " + path)
                    .isEqualTo(baseline.status());

            var cases = new LinkedHashMap<String, List<String>>();
            cases.put("garbage", List.of("Accept-Language: " + MARKER + ";;q=x"));
            cases.put("empty", List.of("Accept-Language: "));
            cases.put("star and bad weight", List.of("Accept-Language: *;q=, " + MARKER + ";q=9.9"));
            cases.put("only separators", List.of("Accept-Language: ,,,;;;==="));
            cases.put("non-ASCII bytes", List.of("Accept-Language: " + MARKER + "\u00e9\u00ff"));
            cases.put("control characters", List.of("Accept-Language: bn\u0001\u0002" + MARKER));
            cases.put("NUL", List.of("Accept-Language: bn\u0000" + MARKER));
            cases.put("bare CR", List.of("Accept-Language: bn\rX-Injected: " + MARKER));
            cases.put("obsolete line folding", List.of("Accept-Language: bn\r\n X-Injected: " + MARKER));
            cases.put("encoded line break", List.of("Accept-Language: bn%0d%0aX-Injected:" + MARKER));
            cases.put("8 KB value", List.of("Accept-Language: " + MARKER + "a".repeat(8 * 1024)));
            cases.put("64 KB value", List.of("Accept-Language: " + MARKER + "a".repeat(64 * 1024)));
            cases.put("repeated", List.of("Accept-Language: bn", "Accept-Language: en", "Accept-Language: " + MARKER));
            cases.put("many repeated", java.util.Collections.nCopies(200, "Accept-Language: bn;q=0.5"));
            for (var attempt : cases.entrySet()) {
                String where = attempt.getKey() + " on " + path;
                var answer = send(path, attempt.getValue());
                assertThat(answer.status()).as(where).isLessThan(500);
                if (answer.status() == baseline.status()) {
                    assertThat(answer.code()).as(where + " code").isEqualTo(baseline.code());
                    assertThat(answer.message()).as(where + " message").isEqualTo(baseline.message());
                } else {
                    assertThat(answer.status()).as(where).isIn(400, 431);
                }
                assertThat(answer.headers()).as(where + " headers").noneMatch(line ->
                        line.startsWith("x-injected") || line.startsWith("set-cookie"));
                assertThat(answer.body()).as(where + " body").doesNotContain(MARKER);
                assertThat(String.join("\n", answer.headers())).as(where).doesNotContain(MARKER);
            }
        }
        assertThat(output.getAll()).contains("\"message\":\"HTTP response status=").doesNotContain(MARKER);
    }

    /** A {@code GET} over a plain socket with exactly the given extra header lines; the answer is read to the end. */
    private Raw send(String path, List<String> extraHeaders) throws IOException {
        var uri = api.application().uri("/");
        var request = new ByteArrayOutputStream();
        request.write(("GET " + path + " HTTP/1.1\r\nHost: " + uri.getHost() + ":" + uri.getPort() + "\r\n"
                + "Connection: close\r\nAccept: application/json\r\n").getBytes(StandardCharsets.ISO_8859_1));
        for (String header : extraHeaders) request.write((header + "\r\n").getBytes(StandardCharsets.ISO_8859_1));
        request.write("\r\n".getBytes(StandardCharsets.ISO_8859_1));
        try (var socket = new Socket()) {
            socket.connect(new InetSocketAddress(uri.getHost(), uri.getPort()), 5_000);
            socket.setSoTimeout(10_000);
            try {
                socket.getOutputStream().write(request.toByteArray());
                socket.getOutputStream().flush();
            } catch (IOException refusedWhileWriting) {
                // The server may close on an oversized request before it is all sent; read what it answered.
            }
            var answer = new ByteArrayOutputStream();
            try {
                socket.getInputStream().transferTo(answer);
            } catch (IOException reset) {
                // A reset after the status line is still an answer; an empty one fails below.
            }
            String text = answer.toString(StandardCharsets.UTF_8);
            assertThat(text).as("the server answered " + path).startsWith("HTTP/1.1 ");
            int status = Integer.parseInt(text.substring(9, 12));
            int split = text.indexOf("\r\n\r\n");
            String head = split < 0 ? text : text.substring(0, split);
            String body = split < 0 ? "" : text.substring(split + 4);
            var lines = head.lines().skip(1).map(line -> line.toLowerCase(Locale.ROOT)).toList();
            return new Raw(status, lines, body);
        }
    }
}
