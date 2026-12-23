package bd.mediwish.catalog;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.Arguments;
import org.junit.jupiter.params.provider.MethodSource;
import org.springframework.mock.web.MockMultipartFile;
import org.springframework.mock.web.MockMultipartHttpServletRequest;
import org.springframework.mock.web.MockPart;
import tools.jackson.databind.json.JsonMapper;
import java.nio.charset.StandardCharsets;
import java.util.UUID;
import java.util.stream.IntStream;
import java.util.stream.Stream;
import static org.assertj.core.api.Assertions.*;
class ProductImageRequestsTest {
    private static final String ID = "8a6e5b1c-2f3d-4e5f-8a9b-0c1d2e3f4a5b";
    private final JsonMapper json = JsonMapper.builder().build();
    private static MockMultipartHttpServletRequest upload() {
        var request = new MockMultipartHttpServletRequest(); add(request, "id", ID);
        request.addFile(file()); return request;
    }
    @Test void aFullUploadIsReadWithUtf8Text() {
        assertThat(ProductImageRequests.upload(upload()).id()).isEqualTo(UUID.fromString(ID));
        var full = upload(); String text = "ওষুধের ছবি café";
        add(full, "altText", text);
        add(full, "replaces", ID);
        var read = ProductImageRequests.upload(full);
        assertThat(read.altText()).isEqualTo(text);
        assertThat(read.replaces()).isEqualTo(UUID.fromString(ID));
    }
    @ParameterizedTest(name = "{0}")
    @MethodSource("refusedUploads")
    void anUploadTakesEachKnownFieldOnceFromTheBodyOnly(String label, String field, MockMultipartHttpServletRequest request) {
        assertThatThrownBy(() -> ProductImageRequests.upload(request))
                .isInstanceOfSatisfying(InvalidCatalogException.class, refused -> assertThat(refused.field()).isEqualTo(field));
    }
    /** Each row changes one thing in the valid {@link #upload()}. */
    private static Stream<Arguments> refusedUploads() {
        var queryId = new MockMultipartHttpServletRequest(); queryId.addParameter("id", ID); queryId.addFile(file());
        var queryAlt = upload(); queryAlt.addParameter("altText", "query-description");
        var queryReplaces = upload(); queryReplaces.addParameter("replaces", ID);
        var secondIdPart = upload(); secondIdPart.addPart(part("id", ID));
        var repeatedId = upload(); repeatedId.addParameter("id", ID);
        var unknown = upload(); unknown.addParameter("url", "http://private.invalid");
        var twoFiles = upload(); twoFiles.addFile(new MockMultipartFile("file", "other.png", "image/png", new byte[]{2}));
        var fileAsText = new MockMultipartHttpServletRequest(); fileAsText.addParameter("id", ID); fileAsText.addPart(part("id", ID)); fileAsText.addParameter("file", "bytes");
        var altAsFile = upload(); altAsFile.addFile(new MockMultipartFile("altText", "description", "text/plain", new byte[]{1}));
        var noId = new MockMultipartHttpServletRequest(); noId.addFile(file());
        var badReplaces = upload(); add(badReplaces, "replaces", "1-1-1-1-1");
        var unnamed = new MockMultipartHttpServletRequest(); add(unnamed, "id", ID); unnamed.addFile(new MockMultipartFile("file", "", "image/png", new byte[]{1}));
        return Stream.of(Arguments.of("id only in the query", "parts", queryId),
                Arguments.of("altText only in the query", "parts", queryAlt),
                Arguments.of("replaces only in the query", "parts", queryReplaces),
                Arguments.of("second id part", "parts", secondIdPart),
                Arguments.of("repeated id parameter", "parts", repeatedId),
                Arguments.of("unknown parameter", "parts", unknown),
                Arguments.of("two files", "parts", twoFiles),
                Arguments.of("file as text and no file", "parts", fileAsText),
                Arguments.of("altText as a file", "parts", altAsFile),
                Arguments.of("empty id", "id", withId("")),
                Arguments.of("id that is not a UUID", "id", withId("private")),
                Arguments.of("short id", "id", withId("1-1-1-1-1")),
                Arguments.of("no id at all", "id", noId),
                Arguments.of("short replaces", "id", badReplaces),
                Arguments.of("file without a name", "file", unnamed));
    }
    private static MockMultipartHttpServletRequest withId(String id) {
        var request = upload(); request.setParameter("id", id); return request;
    }
    /** A field the way a multipart form sends it: the servlet shows it both as a parameter and as a body part. */
    private static void add(MockMultipartHttpServletRequest request, String name, String value) {
        request.addParameter(name, value); request.addPart(part(name, value));
    }
    private static MockPart part(String name, String value) { return new MockPart(name, value.getBytes(StandardCharsets.UTF_8)); }
    private static MockMultipartFile file() { return new MockMultipartFile("file", "front.png", "image/png", new byte[]{1}); }
    @Test void altRequiresExplicitNullableTextAndNonnegativeVersion() {
        assertThat(ProductImageRequests.alt(json.readTree("{\"altText\":null,\"version\":0}")).altText()).isNull();
        for (String body : new String[]{"{}", "{\"version\":0}", "{\"altText\":1,\"version\":0}", "{\"altText\":null}",
                "{\"altText\":null,\"version\":-1}", "{\"altText\":null,\"version\":0,\"url\":null}"})
            assertThatThrownBy(() -> ProductImageRequests.alt(json.readTree(body))).isInstanceOf(InvalidCatalogException.class);
    }
    @Test void orderRequiresUniqueIdsAndIdenticalSets() {
        String good = "{\"imageIds\":[\"" + ID + "\"],\"expectedImageIds\":[\"" + ID + "\"]}";
        assertThat(ProductImageRequests.order(json.readTree(good)).imageIds()).containsExactly(UUID.fromString(ID));
        for (String body : new String[]{"{}", "{\"imageIds\":[],\"expectedImageIds\":null}",
                "{\"imageIds\":[1],\"expectedImageIds\":[1]}", "{\"imageIds\":[\"bad\"],\"expectedImageIds\":[\"bad\"]}",
                good.replace("[\"" + ID + "\"]", "[\"" + ID + "\",\"" + ID + "\"]"),
                "{\"imageIds\":[],\"expectedImageIds\":[\"" + ID + "\"]}",
                nineIds(), "{\"imageIds\":\"none\",\"expectedImageIds\":\"none\"}"})
            assertThatThrownBy(() -> ProductImageRequests.order(json.readTree(body))).as(body).isInstanceOf(InvalidCatalogException.class);
    }
    private String nineIds() {
        var ids = json.writeValueAsString(IntStream.range(0, 9).mapToObj(i -> new UUID(0, i).toString()).toList());
        return "{\"imageIds\":" + ids + ",\"expectedImageIds\":" + ids + "}";
    }
}
