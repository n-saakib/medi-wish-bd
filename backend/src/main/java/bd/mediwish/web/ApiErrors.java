package bd.mediwish.web;

import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import org.springframework.boot.context.properties.EnableConfigurationProperties;
import org.springframework.context.MessageSource;
import org.springframework.http.MediaType;
import org.springframework.stereotype.Component;
import tools.jackson.core.StreamWriteFeature;
import tools.jackson.databind.ObjectMapper;

import java.io.IOException;
import java.util.List;
import java.util.Locale;

/**
 * Builds the bounded error envelope for controllers, filters and the error page. The {@code message} is Bangla or
 * English: the best {@code Accept-Language} match over {@code bn} and {@code en}, else the configured default
 * ({@code app.i18n.default-locale}, Ticket 65). The code and request id are the same in every language.
 */
@Component
@EnableConfigurationProperties(I18nProperties.class)
class ApiErrors {
    private static final Locale BANGLA = Locale.forLanguageTag("bn");
    private static final List<Locale> SUPPORTED = List.of(BANGLA, Locale.ENGLISH);
    /** A longer header is not parsed: it answers in the default language. */
    private static final int MAX_HEADER = 256;

    private final MessageSource messages;
    private final ObjectMapper json;
    private final Locale defaultLocale;

    ApiErrors(MessageSource messages, ObjectMapper json, I18nProperties i18n) {
        this.messages = messages;
        this.json = json;
        this.defaultLocale = "bn".equals(i18n.defaultLocale()) ? BANGLA : Locale.ENGLISH;
    }

    /** The language of this request's error text; never throws, whatever the header holds. */
    Locale locale(HttpServletRequest request) {
        String header = request.getHeader("Accept-Language");
        if (header == null || header.isBlank() || header.length() > MAX_HEADER) return defaultLocale;
        try {
            Locale match = Locale.lookup(Locale.LanguageRange.parse(header), SUPPORTED);
            return match == null ? defaultLocale : match;
        } catch (IllegalArgumentException malformed) {
            return defaultLocale;
        }
    }

    record Body(ApiError code, String message, String requestId) {}

    Body body(ApiError error, HttpServletRequest request) {
        return new Body(error, messages.getMessage(error.messageKey, null, locale(request)),
                (String) request.getAttribute("requestId"));
    }

    void write(ApiError error, HttpServletRequest request, HttpServletResponse response) throws IOException {
        response.setStatus(error.status);
        response.setContentType(MediaType.APPLICATION_JSON_VALUE);
        // Closing the stream would complete the response before the filters around this one finish, so the
        // container completes it only after the whole chain, including the request's status log, has run.
        json.writer().without(StreamWriteFeature.AUTO_CLOSE_TARGET)
                .writeValue(response.getOutputStream(), body(error, request));
    }
}
