package bd.mediwish.web;

import org.springframework.boot.context.properties.ConfigurationProperties;

/**
 * The {@code app.i18n} settings (Ticket 65). {@code defaultLocale} is the language of the API {@code message} when the
 * request has no usable {@code Accept-Language}: exactly {@code bn} (the packaged default) or {@code en}; any other
 * value, blank included, refuses the start.
 */
@ConfigurationProperties(prefix = "app.i18n")
public record I18nProperties(String defaultLocale) {
    public I18nProperties {
        if (!"bn".equals(defaultLocale) && !"en".equals(defaultLocale)) {
            throw new IllegalArgumentException("app.i18n.default-locale must be bn or en");
        }
    }
}
