package bd.mediwish.payment;

import org.springframework.boot.context.properties.ConfigurationProperties;

import java.time.Duration;
import java.util.List;

/**
 * {@code app.payments.*} (impl 6.2). {@code callbackBaseUrl} is this API's public origin; the gateway's browser return
 * URLs are built from it. The SSLCommerz values have no default; the start rules are {@link PaymentConfiguration}'s.
 */
@ConfigurationProperties("app.payments")
public record PaymentProperties(Duration connectTimeout, Duration providerTimeout, String callbackBaseUrl,
                                Sslcommerz sslcommerz) {

    /**
     * {@code app.payments.sslcommerz.*}; {@code gatewayPageOrigins} are the origins a {@code GatewayPageURL} may have.
     * {@code toString} leaves out the store values.
     */
    public record Sslcommerz(String baseUrl, String storeId, String storePassword, List<String> gatewayPageOrigins) {
        @Override
        public String toString() {
            return "Sslcommerz[]";
        }
    }
}
