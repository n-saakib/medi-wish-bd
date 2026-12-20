package bd.mediwish.catalog;

import org.junit.jupiter.api.AfterAll;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Tag;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.TestInstance;
import org.junit.jupiter.api.extension.ExtendWith;
import org.springframework.boot.test.system.CapturedOutput;
import org.springframework.boot.test.system.OutputCaptureExtension;

import java.math.BigDecimal;
import java.net.http.HttpResponse;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.UUID;

import static bd.mediwish.catalog.DiscountTestApi.TODAY;
import static bd.mediwish.catalog.DiscountTestApi.id;
import static bd.mediwish.catalog.GuestOrderTrackingIT.mobile;
import static bd.mediwish.catalog.GuestOrderTrackingIT.open;
import static bd.mediwish.catalog.GuestOrderTrackingIT.placeGuest;
import static bd.mediwish.catalog.PublicCartQuoteIT.line;
import static bd.mediwish.testsupport.ApiAssertions.assertOmits;
import static bd.mediwish.testsupport.ApiAssertions.json;
import static org.assertj.core.api.Assertions.assertThat;

/**
 * Ticket 65 IT-65-05 (AC6, AC7; security): Bengali digits (U+09E6 to U+09EF) are accepted only in typed numeric fields
 * and are stored as Latin digits. Mobile (registration, sign-in), Tracking Number (guest lookup, one limiter bucket
 * with the Latin form), a price and a percent Discount value are normalised before the existing validation; passwords,
 * search text and every other text are never changed: a password with Bengali digits opens only with the exact string,
 * and a search for {@code Napa ৫০০} finds no Product named {@code Napa 500} (recorded limitation). Refund and
 * collection amounts are out of this case. Nothing logs a mobile, a password or a Tracking Number. The application
 * runs with {@code app.i18n.default-locale=bn}.
 */
@Tag("integration")
@Tag("security")
@ExtendWith(OutputCaptureExtension.class)
@DisplayName("IT-65-05 Bengali digits are normalised in numeric fields only (@cross-02-65, @cross-17-65, @cross-23-65)")
@TestInstance(TestInstance.Lifecycle.PER_CLASS)
class BengaliDigitsIT {
    private static final String PER_CLIENT = "app.guest-orders.lookup-limits.per-client";
    private static final String PER_PAIR = "app.guest-orders.lookup-limits.per-tracking-number-and-client";
    private static final String BANGLA = "bn";

    private DiscountTestApi api;
    private CheckoutApi checkout;
    private CatalogTestApi.Actor admin;

    @BeforeAll
    void seed() throws Exception {
        api = DiscountTestApi.start();
        // Two lookups of one Tracking Number are allowed from one address; the harness default of 1000 is lowered.
        api.application().restart(Map.of("app.i18n.default-locale", BANGLA, PER_CLIENT, "1000", PER_PAIR, "2"));
        api.today(TODAY);
        checkout = new CheckoutApi(api);
        admin = api.actor("ADMIN");
    }

    @AfterAll
    void close() throws Exception {
        if (api != null) api.close();
    }

    @Test
    @DisplayName("IT-65-05 a mobile typed in Bengali digits registers as Latin, collides with the Latin form and signs in")
    void mobileRegistersAndSignsInInEitherScript(CapturedOutput output) throws Exception {
        String latin = mobile();
        String bengali = bengali(latin);
        String password = "Synthetic-" + token() + "-1";
        String username = "bd_" + token();

        var registered = register(username, bengali, password);
        assertThat(registered.statusCode()).as("registration with Bengali digits").isEqualTo(201);
        assertThat(json(registered)).containsEntry("mobile", latin);
        assertThat(api.database().single("SELECT mobile FROM users WHERE username = ?", String.class, username))
                .as("stored mobile").isEqualTo(latin);

        var duplicate = register("bd_" + token(), latin, "Synthetic-" + token() + "-2");
        assertThat(duplicate.statusCode()).as("Latin registration of the same number").isEqualTo(409);
        assertThat(json(duplicate)).containsEntry("code", "DUPLICATE_USER");
        var duplicateBengali = register("bd_" + token(), bengali, "Synthetic-" + token() + "-3");
        assertThat(duplicateBengali.statusCode()).isEqualTo(409);
        assertThat(json(duplicateBengali)).containsEntry("code", "DUPLICATE_USER");

        assertThat(login(bengali, password).statusCode()).as("sign-in by Bengali-digit mobile").isEqualTo(200);
        assertThat(login(latin, password).statusCode()).as("sign-in by Latin mobile").isEqualTo(200);
        var wrongLatin = login(latin, password + "x");
        var wrongBengali = login(bengali, password + "x");
        assertThat(wrongLatin.statusCode()).isEqualTo(401);
        assertThat(wrongBengali.statusCode()).as("wrong password parity").isEqualTo(wrongLatin.statusCode());
        assertThat(json(wrongBengali)).containsEntry("code", json(wrongLatin).get("code"));
        assertThat(json(wrongLatin)).containsEntry("code", "AUTHENTICATION_FAILED");

        assertOmits("captured output", output.getAll(), List.of(latin, bengali, password));
    }

    @Test
    @DisplayName("IT-65-05 a password with Bengali digits opens only with the exact string")
    void passwordsAreNeverNormalised(CapturedOutput output) throws Exception {
        String suffix = token();
        String exact = "Pw-" + bengali("123456") + "-" + suffix.substring(0, 4);
        String latinVariant = "Pw-123456-" + suffix.substring(0, 4);
        String username = "bd_" + token();
        String mobile = mobile();

        assertThat(register(username, mobile, exact).statusCode()).as("registration").isEqualTo(201);

        assertThat(login(username, exact).statusCode()).as("exact password").isEqualTo(200);
        var variant = login(username, latinVariant);
        assertThat(variant.statusCode()).as("Latin-digit variant of the password").isEqualTo(401);
        assertThat(json(variant)).containsEntry("code", "AUTHENTICATION_FAILED");
        assertOmits("captured output", output.getAll(), List.of(exact, latinVariant, mobile));
    }

    @Test
    @DisplayName("IT-65-05 a staff price and a percent Discount typed in Bengali digits are stored as Latin and quote the same")
    void pricesAndPercentDiscountsAreNormalised() throws Exception {
        var shelf = PublicCatalogIT.category(api, admin, "Digits shelf " + token());
        var typed = api.activeProduct(admin, id(shelf), "\u09ED\u09E6.\u09EB\u09E6");
        var plain = api.activeProduct(admin, id(shelf), "70.50");
        assertThat(api.get(admin, typed.get("id")).get("sellingPrice")).as("stored price").isEqualTo("70.50");

        var discount = api.discount(admin, "PRODUCT", UUID.fromString((String) typed.get("id")), "PERCENTAGE",
                "\u09E7\u09E6", TODAY, null);
        api.discount(admin, "PRODUCT", UUID.fromString((String) plain.get("id")), "PERCENTAGE", "10", TODAY, null);

        assertThat(new BigDecimal(String.valueOf(discount.get("value")))).as("stored percent")
                .isEqualByComparingTo("10");
        var typedPrice = PublicCatalogIT.priceRoute(api, typed.get("id"));
        assertThat(typedPrice).isEqualTo(PublicCatalogIT.priceRoute(api, plain.get("id")))
                .containsEntry("price", "63.45").containsEntry("saving", "7.05");
    }

    @Test
    @DisplayName("IT-65-05 a Tracking Number typed in Bengali digits is the same Order and the same limiter bucket")
    void guestLookupSharesOneLimiterBucket(CapturedOutput output) throws Exception {
        String product = checkout.product("12.00");
        var placed = placeGuest(checkout, List.of(line(product, 1)), mobile());
        for (int tries = 0; tries < 5 && !hasDigit(placed.trackingNumber()); tries++) {
            placed = placeGuest(checkout, List.of(line(product, 1)), mobile());
        }
        String latin = placed.trackingNumber();
        String bengali = bengali(latin);
        assertThat(bengali).as("a Tracking Number with a digit to type in Bengali").isNotEqualTo(latin);

        open(checkout, latin, placed.password());
        assertThat(checkout.lookupGuest(bengali, placed.password()).statusCode()).as("Bengali-digit lookup")
                .isEqualTo(204);
        for (String third : List.of(latin, bengali)) {
            var refused = checkout.lookupGuest(third, placed.password());
            assertThat(refused.statusCode()).as("third lookup in either script").isEqualTo(429);
            assertThat(json(refused)).containsEntry("code", "TOO_MANY_ATTEMPTS");
            assertThat(refused.headers().allValues("Set-Cookie")).isEmpty();
        }
        assertOmits("captured output", output.getAll(), List.of(latin, bengali, placed.password()));
    }

    @Test
    @DisplayName("IT-65-05 search text is not normalised: a digits-only Bengali query finds nothing the Latin one finds")
    void searchTextKeepsItsDigits() throws Exception {
        String token = token().toLowerCase(Locale.ROOT);
        var shelf = PublicCatalogIT.category(api, admin, "Search digits " + token);
        var product = PublicCatalogIT.listed(api, admin, "MEDICINE", id(shelf),
                Map.of("name", token + " Napa 500"), "70.00");
        String category = id(shelf).toString();

        // Digits-only queries keep the fuzzy tier out (under four characters), so a hit can only come from the
        // digits themselves; the category scope keeps every other Product out of the comparison.
        var control = SearchCatalogFixture.search(api, Map.of("q", "500", "categoryId", category));
        assertThat(SearchCatalogFixture.ids(control)).as("control: Latin digits").contains(product.get("id"));

        var typed = SearchCatalogFixture.post(api, Map.of("q", bengali("500"), "categoryId", category));
        assertThat(typed.statusCode()).as("Bengali-digit search").isEqualTo(200);
        var page = SearchCatalogFixture.assertSearchPage(json(typed), Map.of("categoryId", category));
        assertThat(SearchCatalogFixture.ids(page)).as("recorded limitation: the digits are not mapped")
                .doesNotContain(product.get("id"));

        // A mixed query is accepted as typed; whether it still matches by the shared word is the fuzzy tier's
        // business (word_similarity), so only the status is asserted here.
        var mixed = SearchCatalogFixture.post(api, Map.of("q", token + " Napa " + bengali("500")));
        assertThat(mixed.statusCode()).as("mixed-script search is accepted").isEqualTo(200);
    }

    private HttpResponse<String> register(String username, String mobile, String password) throws Exception {
        return api.send("POST", "/api/auth/register", null, Map.of("username", username, "mobile", mobile,
                "email", username + "@example.test", "password", password));
    }

    private HttpResponse<String> login(String identifier, String password) throws Exception {
        return api.send("POST", "/api/auth/login", null, Map.of("identifier", identifier, "password", password));
    }

    private static String token() {
        return PublicCatalogIT.token();
    }

    private static boolean hasDigit(String text) {
        return text.chars().anyMatch(c -> c >= '0' && c <= '9');
    }

    /** Each Latin digit replaced by the Bengali digit of the same value (U+09E6 + n). */
    private static String bengali(String text) {
        var typed = new StringBuilder();
        for (char c : text.toCharArray()) typed.append(c >= '0' && c <= '9' ? (char) ('\u09E6' + (c - '0')) : c);
        return typed.toString();
    }
}
