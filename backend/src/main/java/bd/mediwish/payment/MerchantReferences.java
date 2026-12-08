package bd.mediwish.payment;

import bd.mediwish.order.TrackingNumbers;

import java.util.random.RandomGenerator;

/**
 * Merchant references, the gateway's {@code tran_id} (D11): {@code MWP} and 20 random Crockford Base32 symbols (100
 * bits), 23 characters, within SSLCommerz's 30-character limit (V2). Never derived from an Order, placement or key.
 */
final class MerchantReferences {
    static final String PREFIX = "MWP";
    static final int SYMBOLS = 20;

    private MerchantReferences() {}

    static String next(RandomGenerator random) {
        return PREFIX + TrackingNumbers.symbols(random, SYMBOLS);
    }
}
