package bd.mediwish.order;

import org.springframework.beans.factory.annotation.Value;
import org.springframework.boot.autoconfigure.condition.ConditionalOnWebApplication;
import org.springframework.stereotype.Component;

import java.math.BigDecimal;
import java.util.regex.Pattern;

/**
 * The fixed Delivery Fee (Q7, E11): an operational input from {@code app.checkout.delivery-fee}
 * ({@code APP_CHECKOUT_DELIVERY_FEE}) with no default. A web start refuses a missing or invalid value; the non-web
 * first-Admin command never creates this bean. {@link #current()} is the extension point for a future fee rule.
 */
@Component
@ConditionalOnWebApplication(type = ConditionalOnWebApplication.Type.SERVLET)
public class DeliveryFee {
    static final String RULE = "app.checkout.delivery-fee must be an amount from 0.00 to 9999999.99";
    private static final Pattern AMOUNT = Pattern.compile("[0-9]{1,7}(\\.[0-9]{1,2})?");

    private final BigDecimal fee;

    DeliveryFee(@Value("${app.checkout.delivery-fee:}") String configured) {
        if (configured == null || !AMOUNT.matcher(configured).matches()) throw new IllegalStateException(RULE);
        this.fee = new BigDecimal(configured).setScale(2);
    }

    /** The fee at scale 2. */
    public BigDecimal current() {
        return fee;
    }
}
