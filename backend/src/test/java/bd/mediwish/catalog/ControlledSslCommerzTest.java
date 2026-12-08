package bd.mediwish.catalog;

import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;

import java.io.IOException;
import java.net.URI;
import java.net.URLEncoder;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.nio.charset.StandardCharsets;
import java.time.Duration;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.TimeUnit;
import java.util.stream.Collectors;

import static bd.mediwish.catalog.ControlledSslCommerz.ERROR_400_JSON;
import static bd.mediwish.catalog.ControlledSslCommerz.ERROR_429;
import static bd.mediwish.catalog.ControlledSslCommerz.ERROR_5XX;
import static bd.mediwish.catalog.ControlledSslCommerz.FAILED;
import static bd.mediwish.catalog.ControlledSslCommerz.FOREIGN_URL;
import static bd.mediwish.catalog.ControlledSslCommerz.HOLD;
import static bd.mediwish.catalog.ControlledSslCommerz.MALFORMED;
import static bd.mediwish.catalog.ControlledSslCommerz.MALFORMED_NO_URL;
import static bd.mediwish.catalog.ControlledSslCommerz.RESET_AFTER_RECEIPT;
import static bd.mediwish.testsupport.ApiAssertions.json;
import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

/** Ticket 27: the controlled SSLCommerz stub's script queue, recorder, steps and concurrent holds. */
class ControlledSslCommerzTest {
    private final HttpClient client = HttpClient.newBuilder().connectTimeout(Duration.ofSeconds(2)).build();
    private ControlledSslCommerz stub;

    @BeforeEach
    void start() throws IOException { stub = ControlledSslCommerz.start(Duration.ofSeconds(10)); }

    @AfterEach
    void stop() {
        stub.close();
        client.close();
    }

    @Test
    void anUnscriptedCallOpensASessionOnTheStubOriginAndIsRecordedWithoutTheStorePassword() throws Exception {
        var response = post(form("REF1", stub.storeId(), stub.storePassword()));

        assertThat(response.statusCode()).isEqualTo(200);
        var body = json(response);
        assertThat(body).containsOnlyKeys("status", "sessionkey", "GatewayPageURL").containsEntry("status", "SUCCESS");
        String key = (String) body.get("sessionkey");
        assertThat(body.get("GatewayPageURL")).isEqualTo(stub.origin() + "/gateway/" + key).isEqualTo(stub.gatewayUrl(key));
        var call = stub.calls().getFirst();
        assertThat(stub.calls()).hasSize(1);
        assertThat(call.credentialMatches()).isTrue();
        assertThat(call.sessionKey()).isEqualTo(key);
        assertThat(call.tranId()).isEqualTo("REF1");
        assertThat(call.form()).doesNotContainKey("store_passwd").containsEntry("store_id", stub.storeId())
                .containsEntry("total_amount", "117.25").containsEntry("cus_name", "Recipient One");
        assertThat(call.form().values()).doesNotContain(stub.storePassword());

        var page = client.send(HttpRequest.newBuilder(URI.create(stub.gatewayUrl(key))).GET().build(),
                HttpResponse.BodyHandlers.ofString());
        assertThat(page.statusCode()).isEqualTo(200);
        assertThat(page.body()).contains("<title>Test payment gateway</title>", "117.25 BDT").doesNotContain("button");
        var unknown = client.send(HttpRequest.newBuilder(URI.create(stub.gatewayUrl("nope"))).GET().build(),
                HttpResponse.BodyHandlers.ofString());
        assertThat(unknown.statusCode()).isEqualTo(404);
    }

    @Test
    void aWrongCredentialIsRecordedAsNotMatching() throws Exception {
        post(form("REF2", stub.storeId(), "other"));
        post(form("REF3", "other", stub.storePassword()));
        assertThat(stub.calls()).extracting(ControlledSslCommerz.Call::credentialMatches).containsExactly(false, false);
    }

    @Test
    void scriptedStepsAreConsumedInOrderAndThenSessionsResume() throws Exception {
        stub.script(FOREIGN_URL, FAILED, MALFORMED, MALFORMED_NO_URL, ERROR_5XX, ERROR_429, ERROR_400_JSON);

        var foreign = post(form("A", stub.storeId(), stub.storePassword()));
        assertThat((String) json(foreign).get("GatewayPageURL")).startsWith(ControlledSslCommerz.FOREIGN_ORIGIN + "/gateway/");
        var failed = post(form("B", stub.storeId(), stub.storePassword()));
        assertThat(failed.statusCode()).isEqualTo(200);
        assertThat(json(failed)).containsOnlyKeys("status", "failedreason").containsEntry("status", "FAILED");
        var malformed = post(form("C", stub.storeId(), stub.storePassword()));
        assertThat(malformed.statusCode()).isEqualTo(200);
        assertThat(malformed.body()).doesNotStartWith("{");
        var noUrl = post(form("D", stub.storeId(), stub.storePassword()));
        assertThat(json(noUrl)).containsOnlyKeys("status", "sessionkey").containsEntry("status", "SUCCESS");
        var unavailable = post(form("E", stub.storeId(), stub.storePassword()));
        assertThat(unavailable.statusCode()).isEqualTo(503);
        assertThat(unavailable.body()).isEmpty();
        var limited = post(form("F", stub.storeId(), stub.storePassword()));
        assertThat(limited.statusCode()).isEqualTo(429);
        assertThat(limited.body()).isEmpty();
        var bad = post(form("G", stub.storeId(), stub.storePassword()));
        assertThat(bad.statusCode()).isEqualTo(400);
        assertThat(json(bad).get("status")).isNotIn("SUCCESS", "FAILED");
        var session = post(form("H", stub.storeId(), stub.storePassword()));
        assertThat(json(session)).containsEntry("status", "SUCCESS");

        assertThat(stub.calls()).extracting(ControlledSslCommerz.Call::tranId)
                .containsExactly("A", "B", "C", "D", "E", "F", "G", "H");
        assertThat(stub.calls(List.of("B", "H"), null)).extracting(ControlledSslCommerz.Call::tranId).containsExactly("B", "H");
        assertThat(stub.calls(List.of(), "Recipient One")).hasSize(8);
        stub.reset();
        assertThat(stub.calls()).isEmpty();
    }

    @Test
    void aResetAfterReceiptRecordsTheCallAndClosesTheConnectionWithoutAnAnswer() {
        stub.script(RESET_AFTER_RECEIPT);
        assertThatThrownBy(() -> post(form("R", stub.storeId(), stub.storePassword()))).isInstanceOf(IOException.class);
        assertThat(stub.calls()).extracting(ControlledSslCommerz.Call::tranId).containsExactly("R");
    }

    @Test
    void runAfterReceiptRecordsFirstThenRunsTheCallbackThenOpensASession() throws Exception {
        var seen = new java.util.concurrent.atomic.AtomicInteger(-1);
        stub.script(ControlledSslCommerz.runAfterReceipt(() -> seen.set(stub.calls().size())));
        var response = post(form("CB", stub.storeId(), stub.storePassword()));
        assertThat(json(response)).containsEntry("status", "SUCCESS");
        assertThat(seen.get()).as("the call was recorded before the callback ran").isOne();
    }

    @Test
    void twoHeldCallsAreBothRecordedBeforeEitherIsReleasedAndThenBothOpen() throws Exception {
        stub.script(HOLD, HOLD);
        var first = CompletableFuture.supplyAsync(() -> unchecked(() -> post(form("H1", stub.storeId(), stub.storePassword()))));
        var second = CompletableFuture.supplyAsync(() -> unchecked(() -> post(form("H2", stub.storeId(), stub.storePassword()))));

        assertThat(stub.awaitHeld(2, Duration.ofSeconds(5))).isTrue();
        assertThat(stub.calls()).extracting(ControlledSslCommerz.Call::tranId).containsExactlyInAnyOrder("H1", "H2");
        assertThat(first).isNotDone();
        assertThat(second).isNotDone();
        // A held call never blocks a later one.
        assertThat(json(post(form("LATER", stub.storeId(), stub.storePassword())))).containsEntry("status", "SUCCESS");

        stub.release();
        assertThat(json(first.get(5, TimeUnit.SECONDS))).containsEntry("status", "SUCCESS");
        assertThat(json(second.get(5, TimeUnit.SECONDS))).containsEntry("status", "SUCCESS");
        assertThat(stub.awaitCompleted(3, Duration.ofSeconds(5))).isTrue();
    }

    @Test
    void aForgottenHoldGivesUpAtItsBoundAndStillOpens() throws Exception {
        try (var bounded = ControlledSslCommerz.start(Duration.ofMillis(200))) {
            bounded.script(HOLD);
            var response = client.send(request(bounded, form("B1", bounded.storeId(), bounded.storePassword())),
                    HttpResponse.BodyHandlers.ofString());
            assertThat(json(response)).containsEntry("status", "SUCCESS");
        }
    }

    @Test
    void theFormDecoderReadsUtf8AndPlusAsSpace() {
        assertThat(ControlledSslCommerz.decode("a=1&cus_name=R%C3%A9+One&empty=&flag"))
                .containsExactly(Map.entry("a", "1"), Map.entry("cus_name", "Ré One"), Map.entry("empty", ""),
                        Map.entry("flag", ""));
        assertThat(ControlledSslCommerz.decode("")).isEmpty();
    }

    private HttpResponse<String> post(String body) throws IOException, InterruptedException {
        return client.send(request(stub, body), HttpResponse.BodyHandlers.ofString());
    }

    private static HttpRequest request(ControlledSslCommerz target, String body) {
        return HttpRequest.newBuilder(URI.create(target.origin() + ControlledSslCommerz.SESSION_PATH))
                .timeout(Duration.ofSeconds(10)).header("Content-Type", "application/x-www-form-urlencoded")
                .POST(HttpRequest.BodyPublishers.ofString(body)).build();
    }

    private static String form(String tranId, String storeId, String storePassword) {
        var fields = new LinkedHashMap<String, String>();
        fields.put("store_id", storeId);
        fields.put("store_passwd", storePassword);
        fields.put("total_amount", "117.25");
        fields.put("currency", "BDT");
        fields.put("tran_id", tranId);
        fields.put("cus_name", "Recipient One");
        return fields.entrySet().stream().map(entry -> URLEncoder.encode(entry.getKey(), StandardCharsets.UTF_8) + "="
                + URLEncoder.encode(entry.getValue(), StandardCharsets.UTF_8)).collect(Collectors.joining("&"));
    }

    private interface Call<T> { T call() throws Exception; }

    private static <T> T unchecked(Call<T> call) {
        try {
            return call.call();
        } catch (Exception failure) {
            throw new IllegalStateException(failure);
        }
    }
}
