package bd.mediwish.web;

import jakarta.servlet.DispatcherType;
import jakarta.servlet.RequestDispatcher;
import jakarta.servlet.ServletOutputStream;
import jakarta.servlet.WriteListener;
import jakarta.servlet.http.HttpServletResponseWrapper;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;
import org.junit.jupiter.params.provider.EnumSource;
import org.springframework.mock.web.MockHttpServletRequest;
import org.springframework.mock.web.MockHttpServletResponse;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;
import tools.jackson.databind.json.JsonMapper;

import java.io.IOException;
import java.util.concurrent.atomic.AtomicBoolean;

import static bd.mediwish.testsupport.TestApplication.UUID_PATTERN;
import static bd.mediwish.web.WebTestFixtures.apiErrors;
import static org.assertj.core.api.Assertions.assertThat;
import static org.hamcrest.Matchers.matchesPattern;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.header;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;
import org.junit.jupiter.params.provider.Arguments;
import org.junit.jupiter.params.provider.MethodSource;
import org.springframework.context.support.ResourceBundleMessageSource;
import tools.jackson.databind.JsonNode;
import java.io.InputStreamReader;
import java.nio.charset.StandardCharsets;
import java.util.Properties;
import java.util.Set;
import java.util.stream.Stream;

class ApiErrorsTest {
    @Test
    void writesOnlyTheCodeEnglishMessageAndRequestId() throws Exception {
        var request = new MockHttpServletRequest();
        request.setAttribute("requestId", "request-123");
        request.setAttribute(RequestDispatcher.ERROR_EXCEPTION, new RuntimeException("PRIVATE_PASSWORD"));
        request.setQueryString("medicine=PRIVATE_SEARCH");
        var response = new MockHttpServletResponse();

        apiErrors().write(ApiError.AUTHENTICATION_REQUIRED, request, response);

        assertThat(response.getStatus()).isEqualTo(401);
        assertThat(response.getContentType()).isEqualTo("application/json");
        var mapper = JsonMapper.builder().build();
        assertThat(mapper.readTree(response.getContentAsString())).isEqualTo(mapper.readTree("""
                {"code":"AUTHENTICATION_REQUIRED","message":"Authentication is required.","requestId":"request-123"}
                """));
    }

    /** Closing the stream would complete the response before outer filters, such as the status log, have run. */
    @Test
    void leavesTheResponseOpenForTheFiltersThatWrapIt() throws Exception {
        var response = new MockHttpServletResponse();
        var closed = new AtomicBoolean();
        var tracked = new HttpServletResponseWrapper(response) {
            @Override
            public ServletOutputStream getOutputStream() throws IOException {
                ServletOutputStream stream = super.getOutputStream();
                return new ServletOutputStream() {
                    @Override public void write(int b) throws IOException { stream.write(b); }
                    @Override public void write(byte[] b, int off, int len) throws IOException {
                        stream.write(b, off, len);
                    }
                    @Override public void close() { closed.set(true); }
                    @Override public boolean isReady() { return true; }
                    @Override public void setWriteListener(WriteListener listener) {}
                };
            }
        };

        apiErrors().write(ApiError.AUTHENTICATION_REQUIRED, new MockHttpServletRequest(), tracked);

        assertThat(response.getContentAsString()).contains("AUTHENTICATION_REQUIRED");
        assertThat(closed).as("the servlet output stream was closed").isFalse();
    }

    @ParameterizedTest
    @EnumSource(ApiError.class)
    void everyCodeHasAnExternalizedMessage(ApiError error) {
        assertThat(apiErrors().body(error, new MockHttpServletRequest()).message()).isNotBlank();
    }

    @ParameterizedTest
    @CsvSource({"400,INVALID_REQUEST", "401,AUTHENTICATION_REQUIRED", "403,ACCESS_DENIED", "404,NOT_FOUND",
            "405,METHOD_NOT_ALLOWED", "406,INVALID_REQUEST", "413,INVALID_REQUEST", "415,INVALID_REQUEST",
            "429,TOO_MANY_ATTEMPTS",
            "499,INVALID_REQUEST", "500,INTERNAL_ERROR", "503,INTERNAL_ERROR", "599,INTERNAL_ERROR"})
    void classifiesFrameworkStatuses(int status, ApiError expected) {
        assertThat(ApiError.forStatus(status)).isEqualTo(expected);
    }

    @ParameterizedTest
    @CsvSource({"404,404,NOT_FOUND", "415,415,INVALID_REQUEST", "500,500,INTERNAL_ERROR", "200,500,INTERNAL_ERROR"})
    void theErrorPageKeepsTheFrameworkStatusWithACorrelatedBoundedBody(int dispatched, int status, String code)
            throws Exception {
        MockMvc mvc = MockMvcBuilders.standaloneSetup(new ApiErrorController(apiErrors()))
                .addFilters(new RequestCorrelationFilter()).build();

        var result = mvc.perform(get("/error")
                        .requestAttr(RequestDispatcher.ERROR_STATUS_CODE, dispatched)
                        .requestAttr(RequestDispatcher.ERROR_EXCEPTION, new IllegalStateException("PRIVATE_DETAIL"))
                        .with(request -> {
                            // MockMvc's builder has no dispatcher-type selector.
                            request.setDispatcherType(DispatcherType.ERROR);
                            return request;
                        }))
                .andExpect(status().is(status))
                .andExpect(header().string("Cache-Control", "no-store"))
                .andExpect(jsonPath("$.code").value(code))
                .andExpect(jsonPath("$.requestId", matchesPattern(UUID_PATTERN)))
                .andReturn();

        assertThat(result.getResponse().getContentAsString())
                .contains(result.getResponse().getHeader("X-Request-ID"))
                .doesNotContain("PRIVATE_DETAIL", "exception");
    }

    /** Ticket 51 U-B9: the error page is JSON also for a caller that accepts only text/csv (the report export). */
    @Test
    void theErrorPageIsJsonForACallerThatAcceptsOnlyCsv() throws Exception {
        MockMvc mvc = MockMvcBuilders.standaloneSetup(new ApiErrorController(apiErrors()))
                .addFilters(new RequestCorrelationFilter()).build();

        mvc.perform(get("/error").accept("text/csv").requestAttr(RequestDispatcher.ERROR_STATUS_CODE, 500))
                .andExpect(status().isInternalServerError())
                .andExpect(header().string("Content-Type", org.hamcrest.Matchers.startsWith("application/json")))
                .andExpect(jsonPath("$.code").value("INTERNAL_ERROR"));
    }

    // ---- Ticket 65: the API error text follows Accept-Language, default from app.i18n.default-locale ----

    private static ApiErrors localized(String defaultLocale) {
        var messages = new ResourceBundleMessageSource();
        messages.setBasename("messages");
        messages.setDefaultEncoding("UTF-8");
        messages.setFallbackToSystemLocale(false);
        return new ApiErrors(messages, JsonMapper.builder().build(), new I18nProperties(defaultLocale));
    }

    private static MockHttpServletRequest requestWith(String acceptLanguage) {
        var request = new MockHttpServletRequest();
        if (acceptLanguage != null) request.addHeader("Accept-Language", acceptLanguage);
        request.setAttribute("requestId", "request-123");
        return request;
    }

    private static Properties properties(String resource) throws java.io.IOException {
        var properties = new Properties();
        try (var in = ApiErrorsTest.class.getResourceAsStream(resource)) {
            assertThat(in).as(resource + " is on the classpath").isNotNull();
            properties.load(new InputStreamReader(in, StandardCharsets.UTF_8));
        }
        return properties;
    }

    private static boolean hasBengaliScript(String text) {
        return text.codePoints().anyMatch(c -> Character.UnicodeScript.of(c) == Character.UnicodeScript.BENGALI);
    }

    /** The two columns are the language chosen with the default {@code bn} and with the default {@code en}. */
    private static Stream<Arguments> acceptLanguageTable() {
        return Stream.of(
                Arguments.of(null, "bn", "en"),
                Arguments.of("", "bn", "en"),
                Arguments.of("   ", "bn", "en"),
                Arguments.of("bn", "bn", "bn"),
                Arguments.of("bn-BD", "bn", "bn"),
                Arguments.of("BN-bd", "bn", "bn"),
                Arguments.of("en", "en", "en"),
                Arguments.of("en-US", "en", "en"),
                Arguments.of("EN-us", "en", "en"),
                Arguments.of("en-GB,en;q=0.9", "en", "en"),
                Arguments.of("fr", "bn", "en"),
                Arguments.of("*", "bn", "en"),
                Arguments.of("zz-ZZ", "bn", "en"),
                Arguments.of("fr, en;q=0.8", "en", "en"),
                Arguments.of("fr, bn;q=0.2", "bn", "bn"),
                Arguments.of("en;q=0.1, bn;q=0.9", "bn", "bn"),
                Arguments.of("bn;q=0.5, en;q=0.9", "en", "en"),
                Arguments.of("en;q=0, bn", "bn", "bn"),
                Arguments.of("en;q=0", "bn", "en"),
                // Malformed, over-long and blank headers fall back to the configured default and never fail.
                Arguments.of(";;q=x", "bn", "en"),
                Arguments.of("en-", "bn", "en"),
                Arguments.of("en;q=abc", "bn", "en"),
                Arguments.of("a".repeat(300), "bn", "en"));
    }

    // U-B1
    @ParameterizedTest(name = "[{index}] Accept-Language: {0}")
    @MethodSource("acceptLanguageTable")
    void theLanguageIsTheBestSupportedAcceptLanguageMatchElseTheConfiguredDefault(String header, String withBnDefault,
                                                                                 String withEnDefault) {
        assertThat(localized("bn").locale(requestWith(header)).getLanguage()).isEqualTo(withBnDefault);
        assertThat(localized("en").locale(requestWith(header)).getLanguage()).isEqualTo(withEnDefault);
    }

    // U-B2
    @ParameterizedTest
    @EnumSource(ApiError.class)
    void everyCodeHasABengaliAndAnEnglishMessageChosenByTheLanguage(ApiError error) throws Exception {
        String english = properties("/messages.properties").getProperty(error.messageKey);
        String bengali = properties("/messages_bn.properties").getProperty(error.messageKey);
        assertThat(english).as(error.messageKey + " in English").isNotBlank();
        assertThat(bengali).as(error.messageKey + " in Bengali").isNotBlank();
        assertThat(hasBengaliScript(bengali)).isTrue();
        assertThat(hasBengaliScript(english)).isFalse();

        assertThat(localized("bn").body(error, requestWith(null)).message()).isEqualTo(bengali);
        assertThat(localized("bn").body(error, requestWith("en")).message()).isEqualTo(english);
        assertThat(localized("bn").body(error, requestWith("bn-BD")).message()).isEqualTo(bengali);
        assertThat(localized("en").body(error, requestWith(null)).message()).isEqualTo(english);
        assertThat(localized("en").body(error, requestWith("bn")).message()).isEqualTo(bengali);
        assertThat(localized("en").body(error, requestWith("fr")).message()).isEqualTo(english);
    }

    // U-B2: the code and the request id are the same in every language.
    @Test
    void onlyTheMessageChangesWithTheLanguage() throws Exception {
        var mapper = JsonMapper.builder().build();
        var bengali = new MockHttpServletResponse();
        var english = new MockHttpServletResponse();

        localized("bn").write(ApiError.CART_FULL, requestWith(null), bengali);
        localized("bn").write(ApiError.CART_FULL, requestWith("en"), english);

        JsonNode bn = mapper.readTree(bengali.getContentAsByteArray());
        JsonNode en = mapper.readTree(english.getContentAsByteArray());
        assertThat(bengali.getStatus()).isEqualTo(409).isEqualTo(english.getStatus());
        assertThat(Set.copyOf(bn.propertyNames())).containsExactlyInAnyOrder("code", "message", "requestId");
        assertThat(Set.copyOf(en.propertyNames())).containsExactlyInAnyOrder("code", "message", "requestId");
        assertThat(bn.get("code").asString()).isEqualTo("CART_FULL").isEqualTo(en.get("code").asString());
        assertThat(bn.get("requestId").asString()).isEqualTo("request-123").isEqualTo(en.get("requestId").asString());
        assertThat(bn.get("message").asString()).isNotEqualTo(en.get("message").asString());
        assertThat(en.get("message").asString()).isEqualTo("Your cart can have up to 50 different Products.");
        // The body is UTF-8 on the wire, not escaped.
        assertThat(new String(bengali.getContentAsByteArray(), StandardCharsets.UTF_8))
                .contains(bn.get("message").asString());
    }

    // U-B2: the error page and the exception handler use the same resolution.
    @Test
    void theErrorPageAnswersInTheRequestLanguageOrTheConfiguredDefault() throws Exception {
        var mapper = JsonMapper.builder().build();
        MockMvc mvc = MockMvcBuilders.standaloneSetup(new ApiErrorController(localized("bn")))
                .addFilters(new RequestCorrelationFilter()).build();
        String english = properties("/messages.properties").getProperty("error.NOT_FOUND");
        String bengali = properties("/messages_bn.properties").getProperty("error.NOT_FOUND");

        var byDefault = mvc.perform(get("/error").requestAttr(RequestDispatcher.ERROR_STATUS_CODE, 404)).andReturn();
        var asked = mvc.perform(get("/error").header("Accept-Language", "en-US,en;q=0.9")
                .requestAttr(RequestDispatcher.ERROR_STATUS_CODE, 404)).andReturn();

        assertThat(byDefault.getResponse().getStatus()).isEqualTo(404);
        assertThat(mapper.readTree(byDefault.getResponse().getContentAsString(StandardCharsets.UTF_8))
                .get("message").asString()).isEqualTo(bengali);
        assertThat(mapper.readTree(asked.getResponse().getContentAsString(StandardCharsets.UTF_8))
                .get("message").asString()).isEqualTo(english);
    }

    // U-B6
    @Test
    void theBengaliEnvelopeStaysBoundedForEveryCodeWithAMaximumLengthRequestId() throws Exception {
        String longestId = "r".repeat(64);
        int largest = 0;
        for (ApiError error : ApiError.values()) {
            for (String language : new String[] {"bn", "en"}) {
                var request = requestWith(language);
                request.setAttribute("requestId", longestId);
                var response = new MockHttpServletResponse();
                localized("bn").write(error, request, response);

                byte[] bytes = response.getContentAsByteArray();
                String message = JsonMapper.builder().build().readTree(bytes).get("message").asString();
                assertThat(message.length()).as(error + " " + language + " message length").isLessThanOrEqualTo(200);
                assertThat(bytes.length).as(error + " " + language + " envelope bytes").isLessThan(512);
                largest = Math.max(largest, bytes.length);
            }
        }
        assertThat(largest).isPositive().isLessThan(512);
    }

    @Test
    void theEnglishAndBengaliBundlesCoverTheSameCodes() throws Exception {
        Set<String> codes = new java.util.TreeSet<>();
        for (ApiError error : ApiError.values()) codes.add(error.messageKey);
        for (String resource : new String[] {"/messages.properties", "/messages_bn.properties"}) {
            Set<String> errorKeys = new java.util.TreeSet<>();
            properties(resource).stringPropertyNames().stream().filter(k -> k.startsWith("error."))
                    .forEach(errorKeys::add);
            assertThat(errorKeys).as(resource).isEqualTo(codes);
        }
    }
}
