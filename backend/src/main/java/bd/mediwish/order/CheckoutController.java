package bd.mediwish.order;

import bd.mediwish.auth.InvalidRequestException;
import bd.mediwish.settings.StoreSettingsService;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import org.springframework.boot.autoconfigure.condition.ConditionalOnWebApplication;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.web.bind.annotation.GetMapping;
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
 * Ticket 25 checkout routes: the public Delivery Fee, the guest binding, guest placement (binding cookie + CSRF) and
 * account placement (Bearer; the principal is the only owner input). A new Order answers {@code 201}, a replay
 * {@code 200}; only a new guest Order's answer holds the guest password, and beside it whether that password can be
 * emailed ({@code passwordEmail}). Ticket 32 adds the public checkout options read and the guest password email
 * command (binding cookie + CSRF), whose recipient is only ever the Order's stored checkout email. Ticket 38 (D18): the
 * answer shows the stored status and payment method, so a replay after a cancellation shows {@code CANCELLED}.
 */
@RestController
@ConditionalOnWebApplication(type = ConditionalOnWebApplication.Type.SERVLET)
class CheckoutController {
    private final CheckoutService checkout;
    private final DeliveryFee deliveryFee;
    private final GuestCheckoutCookie guestCookie;
    private final StoreSettingsService settings;
    private final GuestPasswordEmailService passwordEmail;
    private final ObjectMapper json;

    /** {@code json} is the application's mapper, the one Spring uses for {@code @RequestBody} on the account route. */
    CheckoutController(CheckoutService checkout, DeliveryFee deliveryFee, GuestCheckoutCookie guestCookie,
                       StoreSettingsService settings, GuestPasswordEmailService passwordEmail, ObjectMapper json) {
        this.checkout = checkout;
        this.deliveryFee = deliveryFee;
        this.guestCookie = guestCookie;
        this.settings = settings;
        this.passwordEmail = passwordEmail;
        this.json = json;
    }

    @GetMapping("/api/checkout/delivery-fee")
    Map<String, String> deliveryFee() {
        return Map.of("deliveryFee", money(deliveryFee.current()));
    }

    /** Ticket 32 D5a: whether guest checkout offers the optional email field (the current Admin option). */
    @GetMapping("/api/checkout/options")
    Map<String, Boolean> options() {
        return Map.of("passwordEmail", settings.guestPasswordEmailEnabled());
    }

    @PostMapping("/api/checkout/guest-binding")
    ResponseEntity<Void> bindGuest(HttpServletRequest request, HttpServletResponse response) {
        guestCookie.bind(request, response);
        return ResponseEntity.noContent().build();
    }

    /** The body arrives as bytes and is read only after the binding check, so a missing binding answers {@code 403}. */
    @PostMapping(value = "/api/checkout/guest-orders", consumes = MediaType.APPLICATION_JSON_VALUE)
    ResponseEntity<Map<String, Object>> placeGuest(HttpServletRequest request,
                                                   @RequestBody(required = false) byte[] body) {
        String scope = guestCookie.requireScope(request);
        var placement = CheckoutRequests.parse(CheckoutRequest.Mode.GUEST, json(body));
        return answer(checkout.placeForGuest(scope, placement, request.getRemoteAddr()));
    }

    /**
     * Ticket 32 D6: emails the newly displayed password of the caller's own guest Order. As for placement, the binding
     * is checked before the body is read, so a missing binding answers {@code 403}.
     */
    @PostMapping(value = "/api/checkout/guest-orders/password-email", consumes = MediaType.APPLICATION_JSON_VALUE)
    GuestPasswordEmailService.Result sendPasswordEmail(HttpServletRequest request,
                                                       @RequestBody(required = false) byte[] body) {
        String scope = guestCookie.requireScope(request);
        var command = GuestPasswordEmailRequests.parse(body, json);
        return passwordEmail.send(scope, command, request.getRemoteAddr());
    }

    @PostMapping(value = "/api/user/me/orders", consumes = MediaType.APPLICATION_JSON_VALUE)
    ResponseEntity<Map<String, Object>> placeAccount(@AuthenticationPrincipal(expression = "userId") UUID userId,
                                                     @RequestBody JsonNode body) {
        var placement = CheckoutRequests.parse(CheckoutRequest.Mode.ACCOUNT, body);
        return answer(checkout.placeForAccount(userId, placement));
    }

    private JsonNode json(byte[] body) {
        if (body == null || body.length == 0) throw new InvalidRequestException();
        try {
            return json.readTree(body);
        } catch (JacksonException malformed) {
            throw new InvalidRequestException();
        }
    }

    private static ResponseEntity<Map<String, Object>> answer(PlacementOutcome outcome) {
        var order = outcome.order();
        var summary = new LinkedHashMap<String, Object>();
        summary.put("items", money(order.items()));
        summary.put("saving", money(order.saving()));
        summary.put("deliveryFee", money(order.deliveryFee()));
        summary.put("total", money(order.total()));
        var view = new LinkedHashMap<String, Object>();
        view.put("trackingNumber", order.trackingNumber());
        view.put("status", order.status());
        view.put("paymentMethod", order.paymentMethod());
        view.put("placedAt", order.placedAt().toString());
        view.put("summary", summary);
        var body = new LinkedHashMap<String, Object>();
        body.put("order", view);
        body.put("replayed", outcome.replayed());
        if (outcome.guestPassword() != null) {
            body.put("guestPassword", outcome.guestPassword());
            body.put("passwordEmail", outcome.passwordEmail());
        }
        return ResponseEntity.status(outcome.replayed() ? HttpStatus.OK : HttpStatus.CREATED).body(body);
    }

    private static String money(BigDecimal value) {
        return value.setScale(2, RoundingMode.UNNECESSARY).toPlainString();
    }
}
