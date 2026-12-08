package bd.mediwish.payment;

import bd.mediwish.auth.InvalidRequestException;
import bd.mediwish.order.GuestCheckoutCookie;
import jakarta.servlet.http.HttpServletRequest;
import org.springframework.boot.autoconfigure.condition.ConditionalOnWebApplication;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RestController;
import tools.jackson.core.JacksonException;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.ObjectMapper;

import java.math.BigDecimal;
import java.math.RoundingMode;
import java.util.LinkedHashMap;
import java.util.Map;
import java.util.UUID;

/**
 * Ticket 27 initiation routes (D5, impl 4.1–4.5): guest under the binding cookie and CSRF, account under the Bearer
 * (the principal is the only owner input). The Order is named only by its Tracking Number inside the caller's scope. A
 * new attempt answers {@code 201}, a replay {@code 200}; {@code gatewayUrl} appears only for {@code OPEN}.
 */
@RestController
@ConditionalOnWebApplication(type = ConditionalOnWebApplication.Type.SERVLET)
class PaymentController {
    private final PaymentService payments;
    private final GuestCheckoutCookie guestCookie;
    private final ObjectMapper json;

    PaymentController(PaymentService payments, GuestCheckoutCookie guestCookie, ObjectMapper json) {
        this.payments = payments;
        this.guestCookie = guestCookie;
        this.json = json;
    }

    /** The body arrives as bytes and is read only after the binding check, so a missing binding answers {@code 403}. */
    @PostMapping(value = "/api/checkout/guest-orders/payment-attempts", consumes = MediaType.APPLICATION_JSON_VALUE)
    ResponseEntity<Map<String, Object>> startGuest(HttpServletRequest request,
                                                   @RequestBody(required = false) byte[] body) {
        String scope = guestCookie.requireScope(request);
        return answer(payments.startForGuest(scope, PaymentRequests.parse(json(body))));
    }

    @PostMapping(value = "/api/user/me/orders/payment-attempts", consumes = MediaType.APPLICATION_JSON_VALUE)
    ResponseEntity<Map<String, Object>> startAccount(@AuthenticationPrincipal(expression = "userId") UUID userId,
                                                     @RequestBody JsonNode body) {
        return answer(payments.startForAccount(userId, PaymentRequests.parse(body)));
    }

    private JsonNode json(byte[] body) {
        if (body == null || body.length == 0) throw new InvalidRequestException();
        try {
            return json.readTree(body);
        } catch (JacksonException malformed) {
            throw new InvalidRequestException();
        }
    }

    private static ResponseEntity<Map<String, Object>> answer(PaymentOutcome outcome) {
        var attempt = new LinkedHashMap<String, Object>();
        attempt.put("state", outcome.state());
        attempt.put("amount", money(outcome.amount()));
        attempt.put("currency", PaymentRules.CURRENCY);
        if (outcome.gatewayUrl() != null) attempt.put("gatewayUrl", outcome.gatewayUrl());
        var body = new LinkedHashMap<String, Object>();
        body.put("attempt", attempt);
        body.put("replayed", outcome.replayed());
        return ResponseEntity.status(outcome.replayed() ? HttpStatus.OK : HttpStatus.CREATED).body(body);
    }

    private static String money(BigDecimal value) {
        return value.setScale(2, RoundingMode.UNNECESSARY).toPlainString();
    }
}
