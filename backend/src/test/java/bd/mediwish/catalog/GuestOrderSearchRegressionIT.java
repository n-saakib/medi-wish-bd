package bd.mediwish.catalog;

import org.junit.jupiter.api.AfterAll;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.Tag;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.TestInstance;
import org.springframework.web.servlet.handler.HandlerMappingIntrospector;
import org.springframework.web.servlet.mvc.method.annotation.RequestMappingHandlerMapping;

import java.time.OffsetDateTime;
import java.time.ZoneOffset;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.stream.Collectors;

import static bd.mediwish.catalog.DiscountTestApi.items;
import static bd.mediwish.catalog.NotificationTestApi.mobile;
import static bd.mediwish.testsupport.ApiAssertions.assertError;
import static bd.mediwish.testsupport.ApiAssertions.assertOmits;
import static bd.mediwish.testsupport.ApiAssertions.json;
import static org.assertj.core.api.Assertions.assertThat;

/**
 * Ticket 44 R1 (C11): no anonymous or Customer route returns Orders by mobile. Guest tracking still needs the
 * Tracking Number and password, My orders lists only the customer's own Orders, the staff search is the one new
 * route, and a Customer or anonymous caller is refused it.
 */
@Tag("integration")
@Tag("regression")
@Tag("security")
@TestInstance(TestInstance.Lifecycle.PER_CLASS)
class GuestOrderSearchRegressionIT {
    private DiscountTestApi api;
    private CheckoutApi checkout;

    @BeforeAll
    void start() throws Exception {
        api = DiscountTestApi.start();
        checkout = new CheckoutApi(api);
    }

    @AfterAll
    void close() throws Exception {
        if (api != null) api.close();
    }

    @Test
    void noAnonymousOrCustomerRouteReturnsOrdersByMobile() throws Exception {
        String mobile = mobile("017");
        var now = OffsetDateTime.now(ZoneOffset.UTC).withNano(0);
        var guest = GuestOrderSearchIT.seedOrder(api, null, mobile, now);
        var carts = new AccountCartApi(api);
        var account = carts.register("CUSTOMER", mobile, "gso." + PublicCatalogIT.token() + "@example.test");
        var customer = carts.signIn(account);
        var own = GuestOrderSearchIT.seedOrder(api, account.userId(), mobile, now.minusMinutes(1));

        // Guest tracking needs the Tracking Number and password: the mobile (or a wrong password) opens nothing.
        for (String[] attempt : new String[][] {{mobile, "ABCD-EFGH-JKMN"}, {guest.tracking(), "ABCD-EFGH-JKMN"}}) {
            var refused = checkout.lookupGuest(attempt[0], attempt[1]);
            assertThat(refused.statusCode()).isIn(400, 401);
            assertThat(refused.headers().allValues("Set-Cookie")).isEmpty();
            assertOmits(refused, List.of(mobile, guest.id(), own.id()));
        }
        assertError(checkout.lookupGuest(guest.tracking(), "ABCD-EFGH-JKMN"), 401, "AUTHENTICATION_FAILED");

        // My orders lists only the customer's own Order, and takes no mobile filter.
        var history = checkout.history(customer, "");
        assertThat(history.statusCode()).isEqualTo(200);
        assertThat(items(json(history), "items")).extracting(item -> item.get("id")).containsExactly(own.id());
        assertOmits(history, List.of(guest.id(), guest.tracking()));
        assertError(checkout.history(customer, "?mobile=" + mobile), 400, "INVALID_REQUEST");

        // The staff search is closed to a Customer and to anonymous callers.
        assertError(checkout.staffGuestSearch(customer, Map.of("mobile", mobile)), 403, "ACCESS_DENIED");
        assertError(checkout.staffGuestSearch(null, Map.of("mobile", mobile)), 401, "AUTHENTICATION_REQUIRED");
    }

    @Test
    void theGuestSearchIsTheOnlyNewStaffGuestRoute() {
        Set<String> routes = api.application().bean(HandlerMappingIntrospector.class).getHandlerMappings().stream()
                .filter(RequestMappingHandlerMapping.class::isInstance).map(RequestMappingHandlerMapping.class::cast)
                .flatMap(mapping -> mapping.getHandlerMethods().keySet().stream())
                .flatMap(info -> info.getPatternValues().stream().filter(path -> path.contains("guest-orders"))
                        .flatMap(path -> info.getMethodsCondition().getMethods().stream()
                                .map(method -> method.name() + " " + path)))
                .collect(Collectors.toSet());
        assertThat(routes).containsExactlyInAnyOrder("POST /api/staff/guest-orders/search",
                "POST /api/checkout/guest-orders", "POST /api/guest-orders/lookup",
                "GET /api/guest-orders/current", "DELETE /api/guest-orders/current",
                // Ticket 32: the guest's own send of a just-shown password, not a staff route.
                "POST /api/checkout/guest-orders/password-email",
                // Ticket 38: the guest's own cancel, not a staff route.
                "POST /api/guest-orders/current/cancel",
                // Ticket 35: the guest's own refund request on the tracked Order, not a staff route.
                "POST /api/guest-orders/current/refund-request");
    }
}
